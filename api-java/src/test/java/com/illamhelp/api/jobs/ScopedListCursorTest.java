package com.illamhelp.api.jobs;

import com.illamhelp.api.common.ScopedListCursor;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.illamhelp.api.common.ApiException;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.UUID;
import org.junit.jupiter.api.Test;

class ScopedListCursorTest {
  @Test void cursorExpiresAtTheDeadlineAndRejectsEditedBytes() {
    Instant now = Instant.parse("2026-11-29T00:00:00Z");
    var cursors = new ScopedListCursor("synthetic-key", Clock.fixed(now, ZoneOffset.UTC));
    var last = new ScopedListCursor.Position(now.minusNanos(543_210), UUID.randomUUID());
    String token = cursors.encode("worker/discover", last);
    assertThat(cursors.decode("worker/discover", token)).isEqualTo(last);
    assertThatThrownBy(() -> cursors.decode("worker/posted", token)).isInstanceOf(ApiException.class);
    String altered = (token.startsWith("A") ? "B" : "A") + token.substring(1);
    assertThatThrownBy(() -> cursors.decode("worker/discover", altered)).isInstanceOf(ApiException.class);
    var expired = new ScopedListCursor("synthetic-key", Clock.fixed(now.plusSeconds(600), ZoneOffset.UTC));
    assertThatThrownBy(() -> expired.decode("worker/discover", token)).isInstanceOf(ApiException.class);
  }
}
