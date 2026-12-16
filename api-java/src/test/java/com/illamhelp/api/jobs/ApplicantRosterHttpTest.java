package com.illamhelp.api.jobs;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.fasterxml.jackson.databind.JsonNode;
import com.illamhelp.api.MemberHttpContract;
import com.illamhelp.api.common.ApiException;
import com.illamhelp.api.common.ScopedListCursor;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.UUID;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import javax.sql.DataSource;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.transaction.PlatformTransactionManager;

@EnabledIfEnvironmentVariable(named = "PEOPLE_TEST_DB_PORT", matches = "[0-9]+")
class ApplicantRosterHttpTest extends MemberHttpContract {
  @Autowired private PlatformTransactionManager transactions;
  private static final String OWNER = "illamhelp-member-web";
  private static final String APPLICANT = "illamhelp-member-ios";
  private static final String OTHER = "illamhelp-member-android";
  private final UUID poster = UUID.randomUUID();
  private final UUID worker = UUID.randomUUID();
  private final UUID other = UUID.randomUUID();
  private final UUID job = UUID.randomUUID();
  private final UUID second = UUID.randomUUID();
  private final String path = "/jobs/" + job + "/applications";

  @BeforeEach void setup() {
    member(poster, "roster_owner", "Owner");
    member(worker, "roster_first", "Worker");
    member(other, "roster_other", "Other");
    identity(poster, OWNER);
    identity(worker, APPLICANT);
    identity(other, OTHER);
    for (UUID id : new UUID[]{job, second}) {
      database.update("""
          INSERT INTO jobs(id, seeker_user_id, category, title, description, location_text)
          VALUES (?, ?, 'Plumbing', 'Fix a pipe', 'An outdoor tap is leaking', 'Pune')
          """, id, poster);
    }
  }

  @AfterEach void cleanup() {
    database.update("""
        DELETE FROM users WHERE id IN (SELECT provider_user_id FROM job_applications
        WHERE job_id=? AND provider_user_id NOT IN (?,?))
        """, job, worker, other);
    database.update("DELETE FROM jobs WHERE seeker_user_id=?", poster);
    database.update("DELETE FROM notifications WHERE user_id IN (?,?,?)", poster, worker, other);
    database.update("DELETE FROM users WHERE id IN (?,?,?)", poster, worker, other);
  }

  private void seed(int count) {
    database.update("""
        INSERT INTO job_applications(id, job_id, provider_user_id, message, created_at)
        VALUES (?, ?, ?, 'First applicant', '2026-01-01 00:00:00.123456+00')
        """, new UUID(0, 1), job, worker);
    database.update("""
        WITH providers AS (
          INSERT INTO users(username,role)
          SELECT 'roster_worker_' || n, 'both' FROM generate_series(2, ?) n
          RETURNING id, username
        )
        INSERT INTO job_applications(id,job_id,provider_user_id,message,created_at)
        SELECT lpad(to_hex(split_part(username,'_',3)::int),32,'0')::uuid, ?, id, 'Another applicant',
               '2026-01-01 00:00:00.123456+00'
        FROM providers
        """, count, job);
  }

  private JsonNode read(String actor, String uri) throws Exception {
    var result = get(actor, uri);
    assertThat(result.statusCode()).as(result.body()).isEqualTo(200);
    return json.readTree(result.body());
  }

  private void assertRestart(String actor, String uri) throws Exception {
    var result = get(actor, uri);
    assertThat(result.statusCode()).isEqualTo(400);
    assertThat(json.readTree(result.body()).path("code").asText()).isEqualTo("PAGE_RESTART_REQUIRED");
    assertThat(result.body()).doesNotContain("roster_", "applicant", "total");
  }

  @Test void oldestOf101TiedApplicationsCanBeAssignedWhileNewWorkArrives() throws Exception {
    seed(101);
    var page = read(OWNER, path);
    assertThat(page.path("limit").asInt()).isEqualTo(20);
    assertThat(page.path("items").size()).isEqualTo(20);
    assertThat(page.at("/items/0/providerUserId").asText()).isEqualTo("roster_worker_101");
    // The arrival even sorts *after* the initial page, despite being inserted later.
    database.update("""
        INSERT INTO job_applications(job_id,provider_user_id,created_at) VALUES (?, ?, '2025-12-31')
        """, job, other);
    int remaining = 101;
    while (true) {
      assertThat(page.path("total").asInt()).isEqualTo(101);
      assertThat(page.path("items").size()).isEqualTo(Math.min(20, remaining));
      for (var row : page.path("items")) {
        assertThat(row.path("id").asText()).isEqualTo(new UUID(0, remaining--).toString());
        assertThat(row.path("createdAt").asText()).isEqualTo("2026-01-01T00:00:00.123456Z");
      }
      if (page.path("nextCursor").isNull()) break;
      page = read(OWNER, path + "?cursor=" + page.path("nextCursor").asText());
    }
    assertThat(remaining).isZero();
    assertThat(page.at("/items/0/providerUserId").asText()).isEqualTo("roster_first");
    assertThat(page.at("/items/0/message").asText()).isEqualTo("First applicant");
    var fresh = read(OWNER, path + "?limit=100");
    assertThat(fresh.path("total").asInt()).isEqualTo(102);
    assertThat(fresh.path("items").size()).isEqualTo(100);
    var assignment = post(OWNER, "/jobs/applications/" + page.at("/items/0/id").asText() + "/accept");
    assertThat(assignment.statusCode()).as(assignment.body()).isEqualTo(201);
    assertThat(json.readTree(assignment.body()).path("status").asText()).isEqualTo("accepted");
    assertThat(database.queryForObject("SELECT assigned_provider_user_id FROM jobs WHERE id=?", UUID.class, job))
        .isEqualTo(worker);
    var last = read(OWNER, path + "?cursor=" + fresh.path("nextCursor").asText());
    assertThat(last.at("/items/0/status").asText()).isEqualTo("accepted");
    assertThat(last.at("/items/1/status").asText()).isEqualTo("rejected");
  }

  @Test void identitiesAndCountsAreScopedAndTamperingFailsClosed() throws Exception {
    seed(3);
    var own = read(APPLICANT, path);
    assertThat(own.path("total").asInt()).isOne();
    assertThat(own.path("items").size()).isOne();
    assertThat(own.at("/items/0/providerUserId").asText()).isEqualTo("roster_first");
    assertThat(own.toString()).doesNotContain(worker.toString(), "Another applicant", "roster_worker_");
    assertThat(own.path("nextCursor").isNull()).isTrue();
    var empty = read(OTHER, path);
    assertThat(empty).isEqualTo(read(OTHER, "/jobs/" + UUID.randomUUID() + "/applications"));
    assertThat(empty.path("total").intValue()).isZero();
    assertThat(empty.path("items").isEmpty()).isTrue();
    var owner = read(OWNER, path + "?limit=1");
    String cursor = owner.path("nextCursor").asText();
    String next = path + "?cursor=" + cursor;
    assertThat(read(OWNER, next)).isEqualTo(read(OWNER, next));
    assertRestart(APPLICANT, next);
    assertRestart(OTHER, next);
    assertRestart(OWNER, "/jobs/" + second + "/applications?cursor=" + cursor);
    assertRestart(OWNER, path + "?cursor=9" + cursor.substring(1));
    assertRestart(OWNER, path + "?cursor=invalid");
    for (String invalid : new String[]{"-1", "0", "101", "oops"}) {
      assertThat(get(OWNER, path + "?limit=" + invalid).statusCode()).isEqualTo(400);
    }
    assertThat(get(OWNER, "/jobs/not-a-uuid/applications").statusCode()).isEqualTo(404);
    database.update("UPDATE jobs SET seeker_user_id=? WHERE id=?", other, job);
    assertRestart(OWNER, next);
    assertThat(read(OWNER, path)).isEqualTo(empty);
  }

  @Test void removedApplicantsDoNotLeaveAnUnattainableCount() throws Exception {
    seed(3);
    String cursor = read(OWNER, path + "?limit=1").path("nextCursor").asText();
    database.update("DELETE FROM users WHERE id=?", worker);
    assertRestart(OWNER, path + "?cursor=" + cursor);
    assertThat(read(OWNER, path).path("total").asInt()).isEqualTo(2);
  }

  @Test void fetchingAnotherPageDoesNotExtendTheOriginalDeadline(
      @Autowired JdbcClient db, @Autowired JobRepository jobs) {
    seed(3);
    var start = Instant.parse("2026-12-15T10:00:00Z");
    var first = at(db, jobs, start).page(poster, job, 1, null);
    var secondPage = at(db, jobs, start.plusSeconds(599)).page(poster, job, 1, first.nextCursor());
    assertThat(secondPage.nextCursor()).isNotBlank();
    var expired = at(db, jobs, start.plusSeconds(600));
    assertThatThrownBy(() -> expired.page(poster, job, 1, secondPage.nextCursor()))
        .isInstanceOfSatisfying(ApiException.class, error -> assertThat(error.code()).isEqualTo("PAGE_RESTART_REQUIRED"));
  }

  @Test void firstReadWaitsForOutOfOrderCommitsButContinuationDoesNotLock(@Autowired DataSource source)
      throws Exception {
    seed(1);
    try (var pool = Executors.newSingleThreadExecutor(); var writer = source.getConnection()) {
      writer.setAutoCommit(false);
      int blocker;
      try (var lock = writer.prepareStatement("SELECT pg_backend_pid() FROM jobs WHERE id=? FOR SHARE")) {
        lock.setObject(1, job);
        try (var rs = lock.executeQuery()) {
          assertThat(rs.next()).isTrue();
          blocker = rs.getInt(1);
        }
        try (var early = writer.prepareStatement("INSERT INTO job_applications(job_id, provider_user_id) VALUES (?,?)")) {
          early.setObject(1, job);
          early.setObject(2, other);
          early.executeUpdate();
        }
        // The higher intake_order commits first while another Apply still holds its shared lock.
        database.update("""
            WITH late AS (INSERT INTO users(username, role) VALUES ('roster_worker_3','both') RETURNING id)
            INSERT INTO job_applications(job_id, provider_user_id) SELECT ?, id FROM late
            """, job);
        var response = pool.submit(() -> read(OWNER, path + "?limit=1"));
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(5);
        boolean waiting = false;
        while (!response.isDone() && System.nanoTime() < deadline) {
          waiting = Boolean.TRUE.equals(database.queryForObject(
              "SELECT EXISTS (SELECT FROM pg_stat_activity WHERE ? = ANY(pg_blocking_pids(pid)))", Boolean.class, blocker));
          if (waiting) break;
          Thread.sleep(20);
        }
        writer.commit();
        var first = response.get(5, TimeUnit.SECONDS);
        assertThat(waiting).isTrue();
        assertThat(first.path("total").asLong()).isEqualTo(3);
        try (var held = lock.executeQuery()) {
          assertThat(held.next()).isTrue();
          var page = read(OWNER, path + "?cursor=" + first.path("nextCursor").asText());
          assertThat(page.path("items").size()).isEqualTo(2);
          assertThat(page.path("nextCursor").isNull()).isTrue();
        }
        writer.rollback();
      }
    }
  }

  private ApplicantRoster at(JdbcClient db, JobRepository jobs, Instant now) {
    return new ApplicantRoster(db, jobs, new ScopedListCursor("roster-test-key", Clock.fixed(now, ZoneOffset.UTC)), transactions);
  }
}
