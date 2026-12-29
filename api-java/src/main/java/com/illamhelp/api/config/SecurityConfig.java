package com.illamhelp.api.config;

import com.illamhelp.api.auth.MemberOnboarding;
import java.util.Collection;
import java.util.List;
import java.util.Map;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.security.config.Customizer;
import org.springframework.core.convert.converter.Converter;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;
import org.springframework.security.authentication.AbstractAuthenticationToken;
import org.springframework.security.authorization.AuthorizationDecision;
import org.springframework.security.config.annotation.method.configuration.EnableMethodSecurity;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.core.GrantedAuthority;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.csrf.CookieCsrfTokenRepository;
import org.springframework.security.web.servlet.util.matcher.PathPatternRequestMatcher;
import org.springframework.security.web.util.matcher.RequestMatcher;
import org.springframework.security.web.util.matcher.RequestMatchers;

@Configuration
@EnableMethodSecurity
public class SecurityConfig {
  private final AppProperties properties;

  public SecurityConfig(AppProperties properties) {
    this.properties = properties;
  }

  @Bean
  SecurityFilterChain securityFilterChain(HttpSecurity http, MemberOnboarding onboarding) throws Exception {
    var auth = PathPatternRequestMatcher.withDefaults().basePath(properties.apiPrefix() + "/auth");
    RequestMatcher publicAuth = RequestMatchers.anyOf(
        auth.matcher(HttpMethod.POST, "/register"), auth.matcher(HttpMethod.POST, "/login"),
        auth.matcher(HttpMethod.POST, "/refresh"), auth.matcher(HttpMethod.POST, "/logout"));
    // These exchanges take credentials in JSON. Cross-origin browser JSON must pass CORS preflight.
    RequestMatcher publicJsonAuth = RequestMatchers.allOf(publicAuth, request -> {
      String type = request.getContentType();
      return type != null && MediaType.APPLICATION_JSON_VALUE.equalsIgnoreCase(type.split(";", 2)[0].trim());
    });
    http
        .sessionManagement(session -> session.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
        .csrf(csrf -> csrf.csrfTokenRepository(new CookieCsrfTokenRepository())
            .ignoringRequestMatchers(publicJsonAuth))
        .cors(Customizer.withDefaults())
        .authorizeHttpRequests(rules -> rules
            .requestMatchers(HttpMethod.GET, "/api/health", "/api/health/live", "/api/health/startup").permitAll()
            .requestMatchers(publicJsonAuth).permitAll()
            .requestMatchers(HttpMethod.GET, "/api/media/public/**").permitAll()
            .requestMatchers(HttpMethod.GET, properties.apiPrefix() + "/auth/me").authenticated()
            .requestMatchers(HttpMethod.POST, properties.apiPrefix() + "/auth/member-email-verification").authenticated()
            .requestMatchers(HttpMethod.POST, properties.apiPrefix() + "/auth/account-deletion").authenticated()
            .requestMatchers(HttpMethod.GET, properties.apiPrefix() + "/auth/member-onboarding").authenticated()
            .requestMatchers(HttpMethod.POST, properties.apiPrefix() + "/auth/member-onboarding").authenticated()
            .requestMatchers(properties.apiPrefix() + "/safety/**", properties.apiPrefix() + "/people/block")
            .access((authentication, context) -> new AuthorizationDecision(
                authentication.get() instanceof JwtAuthenticationToken token
                    && !MemberOnboarding.STAFF_CLIENT.equals(token.getToken().getClaimAsString("azp"))
                    && onboarding.allowsApiAccess(token.getToken())))
            .requestMatchers("/actuator/**").access((authentication, context) -> new AuthorizationDecision(
                authentication.get() instanceof JwtAuthenticationToken token
                    && MemberOnboarding.STAFF_CLIENT.equals(token.getToken().getClaimAsString("azp"))
                    && onboarding.allowsApiAccess(token.getToken())))
            .anyRequest().access((authentication, context) -> new AuthorizationDecision(
                authentication.get() instanceof JwtAuthenticationToken token
                    && onboarding.allowsApiAccess(token.getToken()))))
        .oauth2ResourceServer(oauth2 -> oauth2.jwt(jwt ->
            jwt.jwtAuthenticationConverter(jwtAuthenticationConverter())));
    return http.build();
  }

  private Converter<Jwt, AbstractAuthenticationToken> jwtAuthenticationConverter() {
    return jwt -> new JwtAuthenticationToken(jwt, authorities(jwt), jwt.getSubject());
  }

  private Collection<GrantedAuthority> authorities(Jwt jwt) {
    return extractResourceRoles(jwt).stream()
        .distinct()
        .map(role -> role.startsWith("ROLE_") ? role : "ROLE_" + role)
        .map(SimpleGrantedAuthority::new)
        .map(GrantedAuthority.class::cast)
        .toList();
  }

  @SuppressWarnings("unchecked")
  private List<String> extractResourceRoles(Jwt jwt) {
    Object resourceAccess = jwt.getClaim("resource_access");
    if (!(resourceAccess instanceof Map<?, ?> resources)) {
      return List.of();
    }
    Object appResource = resources.get(properties.keycloakClientId());
    if (!(appResource instanceof Map<?, ?> resource) || !(resource.get("roles") instanceof List<?> roles)) {
      return List.of();
    }
    return roles.stream().map(String::valueOf).toList();
  }
}
