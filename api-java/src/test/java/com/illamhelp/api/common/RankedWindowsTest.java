package com.illamhelp.api.common;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.function.Function;
import java.util.stream.IntStream;
import org.junit.jupiter.api.Test;
import org.springframework.data.redis.RedisConnectionFailureException;
import org.springframework.data.redis.connection.RedisConnection;
import org.springframework.data.redis.connection.RedisStringCommands;
import org.springframework.data.redis.core.RedisCallback;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.http.HttpStatus;

class RankedWindowsTest {
  private final Instant now = Instant.parse("2026-11-29T00:00:00Z");
  private final ScopedListCursor codec = new ScopedListCursor("paging-test", Clock.fixed(now, ZoneOffset.UTC));
  private final List<UUID> ids = IntStream.range(0, 205).mapToObj(i -> new UUID(17, i)).toList();
  private final Function<List<UUID>,List<RankedWindows.Entry<UUID>>> visible =
      batch -> batch.stream().map(id -> new RankedWindows.Entry<>(id, id)).toList();

  @Test void capsDistinctSlotsAndNeverRerunsTheRankerOnContinuation() {
    var windows = new TestRankedWindows(codec);
    var withDuplicate = new ArrayList<>(ids);
    withDuplicate.addFirst(ids.getFirst());
    var page = windows.page("worker", 50, null, () -> new RankedWindows.Selection(withDuplicate, true), visible);
    var all = new ArrayList<>(page.items());
    while (page.nextCursor() != null) {
      assertThat(page.partial()).isTrue();
      page = windows.page("worker", 50, page.nextCursor(), () -> { throw new AssertionError("reranked"); }, visible);
      all.addAll(page.items());
    }
    assertThat(all).containsExactlyElementsOf(ids.subList(0, 200));
  }

  @Test void repeatedCursorsRecheckPermissionsAndBoundTheWorkAcrossEmptyPages() {
    var windows = new TestRankedWindows(codec);
    var first = windows.page("viewer/workers", 2, null, () -> new RankedWindows.Selection(ids, false), visible);
    String cursor = first.nextCursor();
    var hole = windows.page("viewer/workers", 2, cursor, null, batch -> {
      assertThat(batch).containsExactlyElementsOf(ids.subList(2, 8));
      return List.of();
    });
    assertThat(hole.items()).isEmpty();
    assertThat(hole.nextCursor()).isNotNull().isNotEqualTo(cursor);
    assertThat(windows.page("viewer/workers", 2, hole.nextCursor(), null, visible).items())
        .containsExactly(ids.get(8), ids.get(9));
    assertThat(windows.page("viewer/workers", 2, cursor, null, visible).items())
        .containsExactly(ids.get(2), ids.get(3));
    assertThatThrownBy(() -> windows.page("viewer/new-config", 2, cursor, null, visible))
        .isInstanceOfSatisfying(ApiException.class, e -> assertThat(e.code()).isEqualTo("PAGE_RESTART_REQUIRED"));
  }

  @Test void storesOnlyPackedIdsWithTheRemainingLifetimeAndChecksCacheFailures() {
    var redis = mock(StringRedisTemplate.class);
    var connection = mock(RedisConnection.class);
    var commands = mock(RedisStringCommands.class);
    when(connection.stringCommands()).thenReturn(commands);
    when(redis.execute(any(RedisCallback.class))).thenAnswer(invocation ->
        ((RedisCallback<?>) invocation.getArgument(0)).doInRedis(connection));
    var windows = new RankedWindows(codec, redis);
    var key = UUID.randomUUID();
    var two = ids.subList(0, 2);
    when(commands.pSetEx(any(), eq(1500L), any())).thenAnswer(invocation -> {
      byte[] packed = invocation.getArgument(2);
      assertThat(packed).hasSize(32);
      when(commands.get((byte[]) invocation.getArgument(0))).thenReturn(packed, new byte[1]);
      return true;
    });
    windows.save(key, two, now.plusMillis(1500));
    assertThat(windows.load(key)).isEqualTo(two);
    assertThatThrownBy(() -> windows.load(key)).isInstanceOfSatisfying(ApiException.class,
        error -> assertThat(error.code()).isEqualTo("PAGE_RESTART_REQUIRED"));
    assertThatThrownBy(() -> windows.save(key, two, now)).isInstanceOf(ApiException.class);
    assertThatThrownBy(() -> windows.save(key, two, now.plusSeconds(9))).isInstanceOfSatisfying(ApiException.class,
        error -> assertThat(error.status()).isEqualTo(HttpStatus.SERVICE_UNAVAILABLE));
    when(commands.get(any())).thenThrow(new RedisConnectionFailureException("offline"));
    assertThatThrownBy(() -> windows.load(key)).isInstanceOfSatisfying(ApiException.class,
        error -> assertThat(error.status()).isEqualTo(HttpStatus.SERVICE_UNAVAILABLE));
  }
}
