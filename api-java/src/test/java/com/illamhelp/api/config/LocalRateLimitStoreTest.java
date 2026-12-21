package com.illamhelp.api.config;

import static com.illamhelp.api.config.LocalRateLimitStore.Result.ALLOWED;
import static com.illamhelp.api.config.LocalRateLimitStore.Result.CAPACITY;
import static com.illamhelp.api.config.LocalRateLimitStore.Result.LIMITED;
import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import java.util.ArrayList;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicLong;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;

@DisplayName("TC-REL-011-B Local quota isolation and recovery")
class LocalRateLimitStoreTest {
  @Test void aFullStoreKeepsExistingWindowsAndReleasesTheFirstExpiredKeyImmediately() {
    var clock = new AtomicLong();
    var store = new LocalRateLimitStore(clock::get);
    for (int i = 0; i < 9_999; i++) {
      assertThat(store.consume("ordinary:" + i, 60_000, 2)).isEqualTo(ALLOWED);
    }
    clock.set(30);
    assertThat(store.consume("short", 1234, 1)).isEqualTo(ALLOWED);
    clock.set(1263);
    assertThat(store.consume("new", 60_000, 1)).isEqualTo(CAPACITY);
    assertThat(store.consume("ordinary:0", 60_000, 2)).isEqualTo(ALLOWED);
    assertThat(store.consume("ordinary:0", 60_000, 2)).isEqualTo(LIMITED);
    assertThat(store.consume("short", 1234, 1)).isEqualTo(LIMITED);
    clock.incrementAndGet();
    assertThat(store.consume("new", 60_000, 1)).isEqualTo(ALLOWED);
    assertThat(store.consume("another", 60_000, 1)).isEqualTo(CAPACITY);
    clock.set(60_000);
    assertThat(store.consume("ordinary:0", 60_000, 2)).isEqualTo(ALLOWED);
    assertThat(store.consume("another", 60_000, 1)).isEqualTo(ALLOWED);
    assertThat(store.consume("new", 60_000, 1)).isEqualTo(LIMITED);
  }

  @Test void eachProcessAllowsAtMostOneLocalWindowEvenUnderContention() throws Exception {
    var first = new LocalRateLimitStore(() -> 0);
    var second = new LocalRateLimitStore(() -> 0);
    var start = new CountDownLatch(1);
    try (var pool = Executors.newVirtualThreadPerTaskExecutor()) {
      var attempts = new ArrayList<Future<Boolean>>();
      for (int i = 0; i < 100; i++) {
        var store = i % 2 == 0 ? first : second;
        attempts.add(pool.submit(() -> {
          start.await();
          return store.consume("same", 60_000, 10) == ALLOWED;
        }));
      }
      start.countDown();
      int accepted = 0;
      for (var result : attempts) if (result.get(5, TimeUnit.SECONDS)) accepted++;
      assertThat(accepted).isEqualTo(20);
    }
    for (var store : new LocalRateLimitStore[]{first, second}) {
      assertThat(store.consume("same", 60_000, 10)).isEqualTo(LIMITED);
      assertThat(store.consume("different", 60_000, 10)).isEqualTo(ALLOWED);
      assertThat(store.consume("disabled", 60_000, 0)).isEqualTo(LIMITED);
    }
  }

  @Test void quotaMetricsDistinguishAnOutageFromAnIntentionalLocalStoreAndRecovery() throws Exception {
    var settings = mock(AppProperties.class);
    when(settings.corsOrigins()).thenReturn("");
    when(settings.trustedProxyCidrs()).thenReturn("");
    when(settings.redisRateLimitEnabled()).thenReturn(true);
    when(settings.authRateLimitMax()).thenReturn(1);
    when(settings.authRateLimitWindowMs()).thenReturn(60_000L);
    var redis = mock(RedisRateLimitStore.class);
    when(redis.consume("auth-login:192.0.2.17", 60_000, 1))
        .thenThrow(new IllegalStateException(), new IllegalStateException()).thenReturn(true, false);
    var metrics = new SimpleMeterRegistry();
    try {
      var guard = new RequestGuardFilter(settings, redis, metrics);
      assertThat(status(guard)).isEqualTo(200);
      assertThat(status(guard)).isEqualTo(429);
      assertThat(status(guard)).isEqualTo(200);
      assertThat(status(guard)).isEqualTo(429);
      when(settings.redisRateLimitEnabled()).thenReturn(false);
      assertThat(status(new RequestGuardFilter(settings, redis, metrics))).isEqualTo(200);
      for (String store : new String[]{"fallback", "redis", "local"}) {
        var counters = metrics.get("illamhelp.quota.decisions").tags("group", "auth-login", "store", store);
        assertThat(counters.tag("outcome", "allowed").counter().count()).isEqualTo(1);
      }
      assertThat(metrics.getMeters()).hasSize(5).allSatisfy(meter -> {
        assertThat(meter.getId().getTags()).hasSize(3);
        assertThat(meter.getId().toString()).doesNotContain("192.0.2.17");
      });
    } finally {
      metrics.close();
    }
  }

  private static int status(RequestGuardFilter filter) throws Exception {
    var request = new MockHttpServletRequest("POST", "/api/auth/login");
    request.setRemoteAddr("192.0.2.17");
    var response = new MockHttpServletResponse();
    filter.doFilterInternal(request, response, (req, res) -> {});
    return response.getStatus();
  }
}
