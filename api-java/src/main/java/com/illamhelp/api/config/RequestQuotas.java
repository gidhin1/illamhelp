package com.illamhelp.api.config;

import com.illamhelp.api.common.ApiException;
import com.illamhelp.api.config.LocalRateLimitStore.Result;
import io.micrometer.core.instrument.MeterRegistry;
import java.util.Locale;
import java.util.concurrent.atomic.AtomicLong;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;

/** One fixed-window policy and one bounded fallback store per API process. */
@Component
public final class RequestQuotas {
  public enum MediaWrite {
    TICKET("media-ticket"), COMPLETE("media-complete"), REVIEW("media-review");

    private final String group;

    MediaWrite(String group) {
      this.group = group;
    }
  }

  private static final Logger LOGGER = LoggerFactory.getLogger(RequestQuotas.class);
  private final AtomicLong nextRedisWarning = new AtomicLong();
  private final LocalRateLimitStore local = new LocalRateLimitStore();
  private final AppProperties properties;
  private final RedisRateLimitStore redis;
  private final MeterRegistry metrics;

  RequestQuotas(AppProperties properties, RedisRateLimitStore redis, MeterRegistry metrics) {
    this.properties = properties;
    this.redis = redis;
    this.metrics = metrics;
  }

  public void requireVerificationMail(String subject) {
    if (!consume("verify-email", "member:" + subject, 15 * 60_000L, 3)) {
      throw new ApiException(HttpStatus.TOO_MANY_REQUESTS, "Check your inbox or try again later.", "RATE_LIMITED");
    }
  }

  public void requireMediaWrite(MediaWrite action, String member) {
    // A burst of ticket requests must not prevent completing an upload already
    // in progress, or requesting a review of a previous decision.
    if (!consume(action.group, "member:" + member,
        properties.mediaWriteRateLimitWindowMs(), properties.mediaWriteRateLimitMax())) {
      throw new ApiException(HttpStatus.TOO_MANY_REQUESTS, "Too many media requests. Try again shortly.");
    }
  }

  boolean consume(String group, String actor, long windowMs, int maximum) {
    String key = group + ":" + actor;
    if (!properties.redisRateLimitEnabled()) {
      return record(group, "local", local.consume(key, windowMs, maximum));
    }
    boolean allowed;
    try {
      allowed = redis.consume(key, windowMs, maximum);
    } catch (RuntimeException exception) {
      long now = System.currentTimeMillis();
      long next = nextRedisWarning.get();
      if (now >= next && nextRedisWarning.compareAndSet(next, now + 60_000)) {
        LOGGER.warn("Rate limits are local while Redis is unavailable ({})", exception.getClass().getSimpleName());
      }
      return record(group, "fallback", local.consume(key, windowMs, maximum));
    }
    return record(group, "redis", allowed ? Result.ALLOWED : Result.LIMITED);
  }

  private boolean record(String group, String store, Result result) {
    // Only fixed dimensions. The bucket key contains a member or network address.
    metrics.counter("illamhelp.quota.decisions", "group", group, "store", store,
        "outcome", result.name().toLowerCase(Locale.ROOT)).increment();
    return result == Result.ALLOWED;
  }
}
