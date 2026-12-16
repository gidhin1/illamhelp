package com.illamhelp.api.common;

import java.time.Instant;
import java.util.List;
import java.util.UUID;
import java.util.function.Function;

/** Timestamp and UUID keyset, signed for a single reviewer, list and filter combination. */
public final class StaffWindow {
  private final ScopedListCursor cursors;
  private final String scope;
  private final ScopedListCursor.Token token;
  private final Instant expiry;

  public StaffWindow(ScopedListCursor cursors, String scope, String cursor) {
    this.cursors = cursors;
    this.scope = scope;
    this.token = cursors.decodeToken(scope, cursor);
    this.expiry = token == null ? cursors.now().plusSeconds(ScopedListCursor.TTL_SECONDS) : token.expiresAt();
  }

  public String afterTime() {
    return token == null ? null : token.position().createdAt().toString();
  }

  public String afterId() {
    return token == null ? null : token.position().id().toString();
  }

  public record Slice<T>(List<T> items, String nextCursor) {}

  /** Queries always fetch one extra record so a full final page has no continuation. */
  public <T> Slice<T> slice(List<T> rows, int limit, Function<T, String> timestamp, Function<T, String> id) {
    if (rows.size() <= limit) return new Slice<>(rows, null);
    var last = rows.get(limit - 1);
    var position = new ScopedListCursor.Position(Instant.parse(timestamp.apply(last)), UUID.fromString(id.apply(last)));
    return new Slice<>(rows.subList(0, limit), cursors.encodeUntil(scope, position, expiry));
  }
}
