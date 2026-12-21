package com.illamhelp.api.config;

import java.util.Comparator;
import java.util.HashMap;
import java.util.Map;
import java.util.PriorityQueue;
import java.util.concurrent.TimeUnit;
import java.util.function.LongSupplier;

/** Per-process fixed windows for local operation and Redis interruptions. */
final class LocalRateLimitStore {
  enum Result { ALLOWED, LIMITED, CAPACITY }

  private static final int MAX_BUCKETS = 10_000;
  private final Map<String, Bucket> buckets = new HashMap<>();
  private final PriorityQueue<Bucket> expiries =
      new PriorityQueue<>(Comparator.comparingLong(bucket -> bucket.expiresAt));
  private final LongSupplier elapsedMillis;

  LocalRateLimitStore() {
    this(() -> TimeUnit.NANOSECONDS.toMillis(System.nanoTime()));
  }

  LocalRateLimitStore(LongSupplier elapsedMillis) {
    this.elapsedMillis = elapsedMillis;
  }

  synchronized Result consume(String key, long windowMs, int maximum) {
    long now = elapsedMillis.getAsLong();
    // One expiry per live key, regardless of how often it is retried. Different
    // groups can have different windows. Never evict a live key to make room.
    while (!expiries.isEmpty() && expiries.peek().expiresAt <= now) {
      buckets.remove(expiries.remove().key);
    }
    if (maximum <= 0) return Result.LIMITED;
    Bucket bucket = buckets.get(key);
    if (bucket == null) {
      if (buckets.size() >= MAX_BUCKETS) return Result.CAPACITY;
      bucket = new Bucket(key, now + windowMs);
      buckets.put(key, bucket);
      expiries.add(bucket);
    }
    if (bucket.used >= maximum) return Result.LIMITED;
    bucket.used++;
    return Result.ALLOWED;
  }

  private static final class Bucket {
    final String key;
    final long expiresAt;
    int used;

    Bucket(String key, long expiresAt) {
      this.key = key;
      this.expiresAt = expiresAt;
    }
  }
}
