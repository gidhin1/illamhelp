package com.illamhelp.api.config;

import io.micrometer.core.instrument.MeterRegistry;
import io.micrometer.core.instrument.Tag;
import java.util.EnumMap;
import java.util.List;
import java.util.concurrent.atomic.AtomicLong;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import java.util.concurrent.Semaphore;
import java.util.regex.Pattern;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

@Component
class RequestCapacity {
  enum Lane { GENERAL, APPLY, BOOKING, CONTACT, REFRESH, LOGOUT, MODERATION }

  private static final Pattern APPLY = Pattern.compile("/api/jobs/[^/]+/apply");
  private static final Pattern BOOKING = Pattern.compile(
      "/api/jobs/(?:[^/]+/address|[^/]+/booking/(?:start|complete|payment-done|payment-received|close|revoke-assignment|cancel)"
          + "|applications/[^/]+/(?:accept|reject|withdraw|shortlist|unshortlist))");
  static final Pattern CONTACT = Pattern.compile("^/api/consent/(?:request-access|[^/]+/(?:grant|revoke|decline|withdraw))$");
  private final EnumMap<Lane, Semaphore> slots = new EnumMap<>(Lane.class);
  private final MeterRegistry metrics;
  private final AtomicLong nextWarning = new AtomicLong();
  private static final Logger LOG = LoggerFactory.getLogger(RequestCapacity.class);

  RequestCapacity(@Value("${spring.datasource.hikari.maximum-pool-size}") int pool, MeterRegistry metrics) {
    this.metrics = metrics;
    // Logout only contacts the issuer. Bound it independently so a slow renewal
    // cannot prevent sign-out or take capacity from database-backed requests.
    int databaseLanes = Lane.values().length - 1;
    if (pool < databaseLanes) throw new IllegalArgumentException("DB_POOL_MAX must be at least six");
    int apply = Math.max(1, pool / 6);
    int booking = Math.max(1, pool / 6);
    int contact = Math.max(1, pool / 10);
    int headroom = Math.min(2, pool - databaseLanes);
    add(Lane.GENERAL, pool - apply - booking - contact - 2 - headroom);
    add(Lane.APPLY, apply);
    add(Lane.BOOKING, booking);
    add(Lane.CONTACT, contact);
    add(Lane.REFRESH, 1);
    add(Lane.LOGOUT, 1);
    add(Lane.MODERATION, 1);
  }

  private void add(Lane lane, int capacity) {
    var permits = new Semaphore(capacity);
    slots.put(lane, permits);
    metrics.gauge("illamhelp.admission.available", List.of(
        Tag.of("lane", lane.name())), permits, Semaphore::availablePermits);
  }

  Lane httpLane(String method, String path) {
    if (!"POST".equals(method)) return Lane.GENERAL;
    if (path.equals("/api/auth/refresh")) return Lane.REFRESH;
    if (path.equals("/api/auth/logout")) return Lane.LOGOUT;
    if (APPLY.matcher(path).matches()) return Lane.APPLY;
    if (BOOKING.matcher(path).matches()) return Lane.BOOKING;
    if (CONTACT.matcher(path).matches()) return Lane.CONTACT;
    return Lane.GENERAL;
  }

  boolean acquire(Lane lane, String transport) {
    if (slots.get(lane).tryAcquire()) return true;
    metrics.counter("illamhelp.admission.rejected", "lane", lane.name(), "transport", transport).increment();
    long now = System.currentTimeMillis();
    long next = nextWarning.get();
    if (now >= next && nextWarning.compareAndSet(next, now + 60_000)) {
      LOG.warn("Interactive capacity exhausted for {} on {}. Inspect illamhelp.admission.rejected.", lane, transport);
    }
    return false;
  }

  void release(Lane lane) { slots.get(lane).release(); }
}
