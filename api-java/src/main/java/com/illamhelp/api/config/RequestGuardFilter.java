package com.illamhelp.api.config;

import io.micrometer.core.instrument.MeterRegistry;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.util.Arrays;
import java.util.List;
import java.util.regex.Pattern;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpMethod;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

@Component
public class RequestGuardFilter extends OncePerRequestFilter {
  private final AppProperties properties;
  private final RequestQuotas quotas;
  private final List<String> allowedOrigins;
  private final TrustedClientAddress clientAddress;
  private final List<Rule> rules;

  RequestGuardFilter(AppProperties properties) {
    this(properties, (RedisRateLimitStore) null);
  }

  RequestGuardFilter(AppProperties properties, RedisRateLimitStore redisRateLimitStore) {
    this(properties, redisRateLimitStore, new SimpleMeterRegistry());
  }

  RequestGuardFilter(AppProperties properties, RedisRateLimitStore redisRateLimitStore, MeterRegistry metrics) {
    this(properties, new RequestQuotas(properties, redisRateLimitStore, metrics));
  }

  @Autowired
  public RequestGuardFilter(AppProperties properties, RequestQuotas quotas) {
    this.properties = properties;
    this.quotas = quotas;
    this.allowedOrigins = Arrays.stream(properties.corsOrigins().split(","))
        .map(String::trim)
        .filter(value -> !value.isBlank())
        .toList();
    this.clientAddress = new TrustedClientAddress(properties.trustedProxyCidrs());
    this.rules = List.of(
        new Rule("auth-login", "POST", Pattern.compile("^/api/auth/login$"),
            properties.authRateLimitWindowMs(), properties.authRateLimitMax(),
            "Too many authentication attempts. Try again shortly."),
        new Rule("auth-register", "POST", Pattern.compile("^/api/auth/register$"),
            properties.authRateLimitWindowMs(), properties.authRateLimitMax(),
            "Too many authentication attempts. Try again shortly."),
        new Rule("jobs-write", "POST", Pattern.compile("^/api/jobs(?:$|/[^/]+/apply$|/[^/]+/address$|/[^/]+/booking/(?:start|complete|payment-done|payment-received|close|revoke-assignment|cancel)$|/applications/[^/]+/(?:accept|reject|withdraw|shortlist|unshortlist)$)"),
            properties.jobsWriteRateLimitWindowMs(), properties.jobsWriteRateLimitMax(),
            "Too many job write operations. Please slow down and try again."),
        new Rule("connections-write", "POST", Pattern.compile("^/api/connections/(?:request|[^/]+/(?:accept|decline|block))$"),
            properties.connectionsWriteRateLimitWindowMs(), properties.connectionsWriteRateLimitMax(),
            "Too many connection actions. Please try again shortly."),
        // Reporting and blocking must remain available when invitations hit their limit.
        new Rule("member-block", "POST", Pattern.compile("^/api/people/block$"),
            properties.connectionsWriteRateLimitWindowMs(), properties.connectionsWriteRateLimitMax(),
            "Too many block attempts. Try again shortly."),
        new Rule("safety-reports", "POST", Pattern.compile("^/api/safety/reports$"),
            properties.connectionsWriteRateLimitWindowMs(), properties.connectionsWriteRateLimitMax(),
            "Too many report attempts. Try again shortly."),
        new Rule("safety-receipts", "GET", Pattern.compile("^/api/safety/reports(?:/[^/]+)?$"),
            properties.searchRateLimitWindowMs(), properties.searchRateLimitMax(),
            "Too many receipt requests. Try again shortly."),
        new Rule("consent-write", "POST", RequestCapacity.CONTACT,
            properties.consentWriteRateLimitWindowMs(), properties.consentWriteRateLimitMax(),
            "Too many consent actions. Please try again shortly."),
        new Rule("media-write", "POST", Pattern.compile("^/api/media/(?:upload-ticket|[^/]+/complete)$"),
            properties.mediaWriteRateLimitWindowMs(), properties.mediaWriteRateLimitMax(),
            "Too many media upload actions. Please try again shortly."),
        new Rule("address-read", "GET", Pattern.compile("^/api/jobs/[^/]+/address$"),
            properties.searchRateLimitWindowMs(), properties.searchRateLimitMax(),
            "Too many address requests. Please try again shortly."),
        new Rule("search-read", "GET", Pattern.compile("^/api/(?:jobs/search|jobs/discover|people/members|people/workers)$"),
            properties.searchRateLimitWindowMs(), properties.searchRateLimitMax(),
            "Too many search requests. Please try again shortly."),
        new Rule("media-public-read", "GET", Pattern.compile("^/api/media/public/[^/]+$"),
            properties.searchRateLimitWindowMs(), properties.searchRateLimitMax(),
            "Too many media requests. Please try again shortly."));
  }

  @Override
  protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain filterChain)
      throws ServletException, IOException {
    if (!originAllowed(request)) {
      HttpAdmissionFilter.error(response, 403, "ACCESS_DENIED", "Origin is not allowed");
      return;
    }
    Rule rule = matchingRule(request);
    if (rule != null && !quotas.consume(rule.id(), clientKey(request, rule), rule.windowMs(), rule.max())) {
      response.setHeader("Retry-After", Long.toString(Math.max(1,(rule.windowMs()+999)/1000)));
      HttpAdmissionFilter.error(response, 429, "RATE_LIMITED", rule.message());
      return;
    }
    filterChain.doFilter(request, response);
  }

  private boolean originAllowed(HttpServletRequest request) {
    if (!properties.strictOriginCheck()) {
      return true;
    }
    String method = request.getMethod();
    if (HttpMethod.GET.matches(method) || HttpMethod.HEAD.matches(method) || HttpMethod.OPTIONS.matches(method)) {
      return true;
    }
    String origin = request.getHeader("Origin");
    if (origin == null || origin.isBlank()) {
      return true;
    }
    return allowedOrigins.contains(origin);
  }

  private Rule matchingRule(HttpServletRequest request) {
    String method = HttpMethod.HEAD.matches(request.getMethod()) ? "GET" : request.getMethod();
    String path = request.getRequestURI();
    return rules.stream()
        .filter(rule -> rule.method().equals(method) && rule.pathPattern().matcher(path).matches())
        .findFirst()
        .orElse(null);
  }

  private String clientKey(HttpServletRequest request, Rule rule) {
    // Spring Security authenticates the bearer before this servlet filter.
    if (!rule.id().startsWith("auth-") && request.getUserPrincipal() instanceof
        org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken principal) {
      return "member:" + principal.getToken().getSubject();
    }
    return clientIp(request);
  }

  String clientIp(HttpServletRequest request) {
    return clientAddress.resolve(request);
  }

  private record Rule(String id, String method, Pattern pathPattern, long windowMs, int max, String message) {}
}
