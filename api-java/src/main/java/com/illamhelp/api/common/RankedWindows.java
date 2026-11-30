package com.illamhelp.api.common;

import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Duration;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HexFormat;
import java.util.Objects;
import java.util.List;
import java.util.UUID;
import java.util.function.Function;
import java.util.function.Supplier;
import org.springframework.dao.DataAccessException;
import org.springframework.data.redis.core.RedisCallback;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;

/** Redis holds only the initial order. PostgreSQL remains authoritative for each card. */
@Service
public class RankedWindows {
  public static final int CAP = 200;
  private static final String PREFIX = "illamhelp:ranked:";
  private final ScopedListCursor cursors;
  private final StringRedisTemplate redis;

  public RankedWindows(ScopedListCursor cursors, StringRedisTemplate redis) {
    this.cursors = cursors;
    this.redis = redis;
  }

  public record Entry<T>(UUID id, T card) {}
  public record Selection(List<UUID> ids, boolean partial) {}
  public record Page<T>(List<T> items, String nextCursor, Instant asOf, boolean partial) {}

  public <T> Page<T> page(String scope, int limit, String cursor, Supplier<Selection> first,
      Function<List<UUID>,List<Entry<T>>> hydrate) {
    var token = cursors.decodeToken(scope, cursor);
    List<UUID> order;
    Instant expiry;
    UUID id;
    int start;
    boolean partial;
    if (token == null) {
      expiry = cursors.now().truncatedTo(ChronoUnit.SECONDS).plusSeconds(ScopedListCursor.TTL_SECONDS);
      var selection = first.get();
      order = selection.ids().stream().distinct().limit(CAP).toList();
      partial = selection.partial();
      id = UUID.randomUUID();
      start = 0;
    } else {
      var position = token.position();
      id = position.id();
      order = load(id);
      if (position.sortKey() < 1 || position.sortKey() >= order.size()) throw ScopedListCursor.invalid();
      start = (int) position.sortKey();
      partial = position.nanos() == 1;
      expiry = token.expiresAt();
    }
    // One authority batch per continuation. If many slots vanish, advance even on an empty page.
    int end = Math.min(order.size(), start + 2 * (limit + 1));
    var visible = new HashMap<UUID,T>();
    if (end > start) {
      for (var entry : hydrate.apply(order.subList(start, end))) visible.put(entry.id(), entry.card());
    }
    var items = new ArrayList<T>();
    int index = start;
    for (; index < end; index++) {
      T card = visible.get(order.get(index));
      if (card == null) continue;
      if (items.size() == limit) break;
      items.add(card);
    }
    if (token == null && index < order.size()) save(id, order, expiry);
    String next = index == order.size() ? null : continuation(scope, id, index, partial, expiry);
    return new Page<>(items, next, expiry.minusSeconds(ScopedListCursor.TTL_SECONDS), partial);
  }

  private String continuation(String scope, UUID id, int offset, boolean partial, Instant expiry) {
    return cursors.encodeUntil(scope, new ScopedListCursor.Position(offset, partial ? 1 : 0, id), expiry);
  }

  void save(UUID id, List<UUID> order, Instant expiry) {
    long ttl = Duration.between(cursors.now(), expiry).toMillis();
    if (ttl <= 0) throw ScopedListCursor.invalid();
    var bytes = ByteBuffer.allocate(order.size() * 16);
    for (UUID member : order) bytes.putLong(member.getMostSignificantBits()).putLong(member.getLeastSignificantBits());
    try {
      Boolean stored = redis.execute((RedisCallback<Boolean>) c -> c.stringCommands().pSetEx(key(id), ttl, bytes.array()));
      if (!Boolean.TRUE.equals(stored)) throw cacheUnavailable();
    } catch (DataAccessException unavailable) {
      throw cacheUnavailable();
    }
  }

  List<UUID> load(UUID id) {
    byte[] bytes;
    try {
      bytes = redis.execute((RedisCallback<byte[]>) c -> c.stringCommands().get(key(id)));
    } catch (DataAccessException unavailable) {
      throw cacheUnavailable();
    }
    if (bytes == null || bytes.length == 0 || bytes.length % 16 != 0 || bytes.length > CAP * 16)
      throw ScopedListCursor.invalid();
    var order = new ArrayList<UUID>(bytes.length / 16);
    var buffer = ByteBuffer.wrap(bytes);
    while (buffer.hasRemaining()) order.add(new UUID(buffer.getLong(), buffer.getLong()));
    return order;
  }

  private static byte[] key(UUID id) { return (PREFIX + id).getBytes(StandardCharsets.US_ASCII); }

  private static ApiException cacheUnavailable() {
    return new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "Paging is temporarily unavailable. Try again.");
  }

  /** Include the deployed scoring implementation and the SQL policy embedded in this build. */
  public static String policy(Class<?>... classes) {
    try {
      var digest = MessageDigest.getInstance("SHA-256");
      for (var type : classes) {
        try (var source = type.getResourceAsStream("/" + type.getName().replace('.', '/') + ".class")) {
          digest.update(Objects.requireNonNull(source).readAllBytes());
        }
      }
      try (var schema = RankedWindows.class.getResourceAsStream("/db/migration/V0001__baseline.sql")) {
        digest.update(Objects.requireNonNull(schema).readAllBytes());
      }
      return HexFormat.of().formatHex(digest.digest());
    } catch (IOException | NoSuchAlgorithmException e) {
      throw new IllegalStateException("Cannot identify the ranking policy", e);
    }
  }
}
