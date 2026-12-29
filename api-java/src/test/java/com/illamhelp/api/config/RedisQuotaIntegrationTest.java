package com.illamhelp.api.config;

import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;

import java.net.URI;
import java.time.Duration;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.boot.context.properties.bind.Binder;
import org.springframework.boot.env.YamlPropertySourceLoader;
import org.springframework.core.io.ClassPathResource;
import org.springframework.data.redis.RedisConnectionFailureException;
import org.springframework.data.redis.connection.lettuce.LettuceConnectionFactory;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.mock.env.MockEnvironment;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;

@EnabledIfEnvironmentVariable(named = "REDIS_URL", matches = "redis://127[.]0[.]0[.]1:[0-9]{1,5}")
class RedisQuotaIntegrationTest {
  private static final String PROXY = "192.0.2.10";
  private static final String CLIENT = "198.51.100.7";
  private static final String OTHER = "203.0.113.8";
  private static final String LOGIN = "/api/auth/login";
  private final String prefix = "quota-test:" + UUID.randomUUID() + ":";
  private final Set<String> keys = new HashSet<>();
  private final List<LettuceConnectionFactory> clients = new ArrayList<>();
  private StringRedisTemplate redis;
  private RequestGuardFilter first, second;
  private boolean disconnected;

  @BeforeEach void setup() throws Exception {
    // Bind actual defaults without inheriting a developer's or test runner's quota overrides.
    var environment = new MockEnvironment().withProperty("TRUSTED_PROXY_CIDRS", PROXY + "/32");
    new YamlPropertySourceLoader().load("defaults", new ClassPathResource("application.yml"))
        .forEach(environment.getPropertySources()::addLast);
    var properties = Binder.get(environment).bind("illamhelp", AppProperties.class).get();
    redis = client();
    first = guard(properties, redis);
    second = guard(properties, client());
  }

  private StringRedisTemplate client() {
    int port = URI.create(System.getenv("REDIS_URL")).getPort();
    var connection = new LettuceConnectionFactory("127.0.0.1", port);
    clients.add(connection);
    connection.afterPropertiesSet();
    return new StringRedisTemplate(connection);
  }

  private RequestGuardFilter guard(AppProperties properties, StringRedisTemplate template) {
    return new RequestGuardFilter(properties, new RedisRateLimitStore(template) {
      @Override public boolean consume(String key, long windowMs, int maximum) {
        if (disconnected) throw new RedisConnectionFailureException("Simulated interruption");
        keys.add(redisKey(key));
        return super.consume(prefix + key, windowMs, maximum);
      }
    });
  }

  private String redisKey(String key) {
    return "illamhelp:rate:" + prefix + key;
  }

  @AfterEach void cleanup() {
    try {
      if (!keys.isEmpty()) redis.delete(keys);
    } finally {
      clients.forEach(LettuceConnectionFactory::destroy);
    }
  }

  @Test
  @DisplayName("TC-REL-011-A Login and registration each allow ten requests per address across both guards")
  void authenticationWindowsAreIndependent() throws Exception {
    for (String action : List.of("login", "register")) {
      String path = "/api/auth/" + action;
      for (int i = 0; i < 10; i++) {
        send(replica(i), "POST", path, null, PROXY, CLIENT, 204);
      }
      send(first, "POST", path, null, PROXY, CLIENT, 429);
      // The direct peer is outside the trusted range. Its header cannot change its budget.
      send(second, "POST", path, null, CLIENT, OTHER, 429);
      send(second, "POST", path, null, PROXY, OTHER, 204);
      checkWindow("auth-" + action + ":" + CLIENT);
    }
  }

  @Test
  @DisplayName("TC-REL-011-A Jobs, relationships, consent and searches follow each member across guards and clients")
  void accountBudgetsAreSeparateBehindOneProxy() throws Exception {
    for (String member : List.of(UUID.randomUUID().toString(), UUID.randomUUID().toString())) {
      checkGroup(member, "jobs-write", "POST", 30, "/api/jobs", "/api/jobs/one/apply", "/api/jobs/one/address");
      checkGroup(member, "address-read", "GET", 120, "/api/jobs/one/address", "/api/jobs/two/address");
      send(second, "HEAD", "/api/jobs/one/address", member, PROXY, OTHER, 429);
      checkGroup(member, "connections-write", "POST", 30, "/api/connections/request", "/api/connections/one/accept");
      checkGroup(member, "consent-write", "POST", 30, "/api/consent/request-access", "/api/consent/one/grant");
      checkGroup(member, "search-read", "GET", 120, "/api/jobs/discover", "/api/jobs/search",
          "/api/people/members", "/api/people/workers");
    }
  }

  private void checkGroup(String member, String group, String method, int limit, String... paths) throws Exception {
    for (int i = 0; i < limit; i++) {
      send(replica(i), method, paths[i % paths.length], member, PROXY, CLIENT, 204);
    }
    send(first, method, paths[0], member, PROXY, CLIENT, 429);
    send(second, method, paths[1], member, PROXY, OTHER, 429);
    checkWindow(group + ":member:" + member);
  }

  private void checkWindow(String bucket) {
    assertThat(redis.getExpire(redisKey(bucket), TimeUnit.MILLISECONDS)).as(bucket).isBetween(30_001L, 60_000L);
  }

  @Test
  @DisplayName("TC-REL-011-A TC-REL-011-B Reconnecting restores the shared window until Redis expires it")
  void reconnectRespectsOriginalWindow() throws Exception {
    String key = redisKey("auth-login:" + CLIENT);
    send(first, "POST", LOGIN, null, PROXY, CLIENT, 204);
    // Shorten only this test's window. Neither successes nor refusals can slide its deadline.
    assertThat(redis.expire(key, 30, TimeUnit.SECONDS)).isTrue();
    for (int i = 1; i < 10; i++) send(replica(i), "POST", LOGIN, null, PROXY, CLIENT, 204);
    assertThat(redis.getExpire(key, TimeUnit.MILLISECONDS)).isBetween(1L, 30_000L);
    assertThat(redis.opsForValue().get(key)).isEqualTo("10");
    disconnected = true;
    for (int i = 0; i < 20; i++) send(replica(i), "POST", LOGIN, null, PROXY, CLIENT, 204);
    send(first, "POST", LOGIN, null, PROXY, CLIENT, 429);
    send(second, "POST", LOGIN, null, PROXY, CLIENT, 429);
    assertThat(redis.opsForValue().get(key)).isEqualTo("10");

    disconnected = false;
    send(first, "POST", LOGIN, null, PROXY, CLIENT, 429);
    send(second, "POST", LOGIN, null, PROXY, CLIENT, 429);
    assertThat(redis.opsForValue().get(key)).isEqualTo("12");
    assertThat(redis.getExpire(key, TimeUnit.MILLISECONDS)).isBetween(1L, 30_000L);
    assertThat(redis.expire(key, 20, TimeUnit.MILLISECONDS)).isTrue();
    await().pollInSameThread().pollInterval(Duration.ofMillis(10)).atMost(Duration.ofSeconds(3))
        .until(() -> !redis.hasKey(key));
    for (int i = 0; i < 10; i++) send(replica(i), "POST", LOGIN, null, PROXY, CLIENT, 204);
    send(second, "POST", LOGIN, null, PROXY, CLIENT, 429);
    assertThat(redis.getExpire(key, TimeUnit.MILLISECONDS)).isBetween(30_001L, 60_000L);
  }

  private RequestGuardFilter replica(int index) {
    return index % 2 == 0 ? first : second;
  }

  private void send(RequestGuardFilter guard, String method, String path, String member,
      String remote, String forwarded, int expected) throws Exception {
    var request = new MockHttpServletRequest(method, path);
    request.setRemoteAddr(remote);
    request.addHeader("X-Forwarded-For", forwarded);
    if (member != null) {
      String client = guard == first ? "illamhelp-member-web" : "illamhelp-member-android";
      var token = Jwt.withTokenValue(client).header("alg", "test").subject(member).claim("azp", client).build();
      request.setUserPrincipal(new JwtAuthenticationToken(token));
    }
    var response = new MockHttpServletResponse();
    guard.doFilter(request, response, (req, res) -> response.setStatus(204));
    assertThat(response.getStatus()).as("%s %s", method, path).isEqualTo(expected);
    if (expected == 429) {
      assertThat(response.getHeader("Retry-After")).isEqualTo("60");
      assertThat(response.getHeader("Cache-Control")).isEqualTo("no-store");
      assertThat(response.getContentAsString()).contains("RATE_LIMITED");
    } else {
      assertThat(response.getHeader("Retry-After")).isNull();
    }
  }
}
