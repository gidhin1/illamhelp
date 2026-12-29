package com.illamhelp.api;

import static org.assertj.core.api.Assertions.assertThat;

import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.stream.IntStream;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.annotation.Import;
import org.springframework.test.context.TestPropertySource;

@EnabledIfEnvironmentVariable(named = "PEOPLE_TEST_DB_PORT", matches = "[0-9]+")
@TestPropertySource(properties = "illamhelp.discover.recommended-enabled=true")
@Import(CardQueryTrace.class)
class CardQueryBudgetHttpTest extends MemberHttpContract {
  private static final String WEB = "illamhelp-member-web";
  private final UUID viewer = UUID.randomUUID();
  private final String cohort = viewer.toString().replace("-", "").substring(0, 20);
  private final String workerPattern = "cardworker" + cohort + "%";
  @Autowired CardQueryTrace.Recorder recorder;

  // The fixtures include the eligibility read before the controller. A ranked continuation
  // reuses its saved order but must still check every selected ID in a single batch.
  private record Listing(String path, String label, int firstReads, int nextReads) {}
  private static final List<Listing> LISTS = List.of(
      new Listing("/jobs/discover?sort=newest&category=", "Repair ", 6, 6),
      new Listing("/jobs/discover?sort=recommended&category=", "Repair ", 8, 3),
      new Listing("/people/workers?q=", "Worker ", 3, 2));

  @AfterEach void cleanup() {
    database.update("DELETE FROM jobs WHERE seeker_user_id IN (SELECT id FROM users WHERE username LIKE ?)", workerPattern);
    database.update("DELETE FROM users WHERE username LIKE ? OR id=?", workerPattern, viewer);
  }

  @Test
  @DisplayName("TC-NFR-007-A Discover and People query counts stay flat across card counts and market growth")
  void countEveryPageIncludingPermissionChecks() throws Exception {
    member(viewer, "viewer" + cohort, "Viewer");
    identity(viewer, WEB);
    String seed;
    try (var stream = getClass().getResourceAsStream("/card-growth.sql")) {
      seed = new String(stream.readAllBytes(), StandardCharsets.UTF_8);
    }
    // Keep fixture writes within the normal socket deadline even on a busy runner.
    // The seed commits each range before gathering statistics for the complete cohort.
    int next = 1;
    for (int size : List.of(100, 1000)) {
      while (next <= size) {
        int end = Math.min(size, next + 99);
        database.execute(seed.replace(":'cohort'", "'" + cohort + "'")
            .replace(":start_at", Integer.toString(next)).replace(":total", Integer.toString(end)));
        next = end + 1;
      }
      assertThat(database.queryForObject("""
          SELECT count(DISTINCT p.user_id)=? AND count(j.id)=?
            AND count(DISTINCT p.user_id) FILTER (WHERE p.city='Pune')=36
            AND count(j.id) FILTER (WHERE j.location_label='Pune')=36
          FROM users u JOIN profiles p ON p.user_id=u.id
          JOIN jobs j ON j.seeker_user_id=u.id WHERE u.username LIKE ?
          """, Boolean.class, size, size, workerPattern)).as("Cohort at %s rows", size).isTrue();
      for (Listing listing : LISTS) {
        for (int pass = 1; pass <= 2; pass++) {
          verify(size, pass, listing, "Plumbing", 1, 1);
          verify(size, pass, listing, "Painting", 2, 10);
          verify(size, pass, listing, "Electrical", 12, 25);
        }
      }
    }

    // A refused member still incurs the permission lookup. This also detects a trace
    // filter placed after Spring Security or a counter that observes only JdbcClient.
    database.update("DELETE FROM policy_acceptances WHERE user_id=?", viewer);
    for (var listing : LISTS) {
      var denied = trace(listing.path() + "Electrical&area=Pune");
      assertThat(denied.response().statusCode()).isEqualTo(403);
      assertThat(denied.reads()).isOne();
      assertThat(denied.setup() + denied.other()).isZero();
    }
  }

  private CardQueryTrace.Sample trace(String path) throws Exception {
    return recorder.capture(id -> get(WEB, path, CardQueryTrace.HEADER, id));
  }

  private void verify(int inventory, int pass, Listing listing, String trade, int first, int count) throws Exception {
    String path = listing.path() + trade + "&area=Pune&limit=20";
    boolean workers = listing.path().startsWith("/people/");
    var names = new ArrayList<String>();
    String cursor = null;
    for (int offset = 0; offset < count; offset += 20) {
      String context = "inventory=" + inventory + " pass=" + pass + " " + path + " offset=" + offset;
      long started = System.nanoTime();
      var sample = trace(cursor == null ? path : path + "&cursor=" + cursor);
      long elapsedMicros = (System.nanoTime() - started) / 1000;
      assertThat(sample.response().statusCode()).as(context).isEqualTo(200);
      var page = json.readTree(sample.response().body());
      assertThat(page.path("partial").asBoolean(true)).as(context).isFalse();
      var items = page.path("items");
      assertThat(items.size()).as(context).isEqualTo(Math.min(count - offset, 20));
      for (var row : items) {
        assertThat(row.path("locationLabel").asText()).as(context).isEqualTo("Pune");
        names.add(row.path(workers ? "displayName" : "title").asText());
      }
      cursor = page.path("nextCursor").textValue();
      if (offset + 20 < count) assertThat(cursor).as(context).isNotBlank();
      else assertThat(cursor).as(context).isNull();

      int reads = offset == 0 ? listing.firstReads() : listing.nextReads();
      assertThat(sample.other()).as(context + " unexpected JDBC calls").isZero();
      assertThat(sample.reads()).as(context + " reads").isEqualTo(reads);
      assertThat(sample.setup()).as(context + " read timeouts").isEqualTo(workers ? 0 : reads - 1);
      // Only fixed synthetic filters and aggregates. Do not print SQL, credentials or cursors.
      if (Boolean.getBoolean("illamhelp.test.cardTrace")) {
        System.out.printf("Card trace %s visible=%d reads=%d setup=%d bytes=%d micros=%d%n",
            context, items.size(), sample.reads(), sample.setup(),
            sample.response().body().getBytes(StandardCharsets.UTF_8).length, elapsedMicros);
      }
    }
    assertThat(names).containsExactlyInAnyOrderElementsOf(IntStream.range(first, first + count)
        .mapToObj(i -> listing.label() + "%04d".formatted(i)).toList());
  }
}
