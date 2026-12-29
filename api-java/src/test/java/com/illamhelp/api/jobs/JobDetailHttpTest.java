package com.illamhelp.api.jobs;

import static org.assertj.core.api.Assertions.assertThat;

import com.illamhelp.api.MemberHttpContract;
import com.illamhelp.api.media.MediaAssetRepository;
import java.time.Duration;
import java.util.UUID;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import javax.sql.DataSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.test.context.TestPropertySource;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

@TestPropertySource(properties = "illamhelp.job-search-provider=postgresql")
@EnabledIfEnvironmentVariable(named = "PEOPLE_TEST_DB_PORT", matches = "[0-9]+")
class JobDetailHttpTest extends MemberHttpContract {
  @Autowired private MediaAssetRepository media;
  @Autowired private DataSource dataSource;

  @Test
  void oldLinksFollowCurrentVisibilityAndAssignment() throws Exception {
    UUID poster = UUID.randomUUID();
    UUID applicant = UUID.randomUUID();
    UUID stranger = UUID.randomUUID();
    UUID job = UUID.randomUUID();
    String path = "/jobs/" + job;
    String web = "illamhelp-member-web";
    String ios = "illamhelp-member-ios";
    String android = "illamhelp-member-android";
    try {
      member(poster, "detail_poster", "Asha");
      member(applicant, "detail_worker", "Amir");
      member(stranger, "detail_viewer", "Isha");
      identity(poster, web);
      identity(applicant, ios);
      identity(stranger, android);
      database.update("""
          INSERT INTO jobs(id, seeker_user_id, category, title, description, location_text, created_at)
          VALUES (?, ?, 'Plumbing', 'Repair a pipe', 'Repair the leak', 'Pune', '2020-01-01')
          """, job, poster);
      database.update("""
          INSERT INTO jobs(seeker_user_id, category, title, description, location_text)
          SELECT ?, 'Gardening', 'Garden ' || n, 'Trim hedge', 'Jaipur' FROM generate_series(1,101) n
          """, poster);
      var list = get(android, "/jobs/discover?limit=50");
      assertThat(list.statusCode()).isEqualTo(200);
      assertThat(json.readTree(list.body()).path("items").size()).isEqualTo(50);
      assertThat(list.body()).doesNotContain(job.toString());

      assertThat(get(ios, "/jobs/search?q=Garden").body()).contains("Garden ");
      var visible = get(android, path);
      assertThat(visible.statusCode()).isEqualTo(200);
      assertThat(json.readTree(visible.body()).path("id").asText()).isEqualTo(job.toString());
      assertThat(json.readTree(visible.body()).path("seekerUserId").asText()).isEqualTo("detail_poster");
      assertThat(visible.body()).doesNotContain(poster.toString());

      var missing = get(android, "/jobs/" + UUID.randomUUID());
      assertThat(missing.statusCode()).isEqualTo(404);
      database.update("UPDATE jobs SET visibility='connections_only' WHERE id=?", job);
      assertUnavailable(android, path, missing.body());
      assertUnavailable(android, "/jobs/broken-link", missing.body());
      assertThat(get(web, path).statusCode()).isEqualTo(200);

      database.update("""
          INSERT INTO connections(user_a_id,user_b_id,requested_by_user_id,status,decided_at)
          VALUES (least(?::uuid,?::uuid),greatest(?::uuid,?::uuid),?,'accepted',now())
          """, poster, applicant, poster, applicant, poster);
      assertThat(get(ios, path).statusCode()).isEqualTo(200);
      database.update("UPDATE connections SET status='blocked' WHERE requested_by_user_id=?", poster);
      assertUnavailable(ios, path, missing.body());

      database.update("UPDATE jobs SET visibility='public' WHERE id=?", job);
      assertUnavailable(ios, path, missing.body());
      assertThat(post(ios, path + "/apply").statusCode()).isEqualTo(404);
      assertThat(media.canViewJob(applicant.toString(), job.toString())).isFalse();
      assertThat(get(ios, "/jobs/discover?limit=50").body()).doesNotContain("Garden ");
      assertThat(get(ios, "/jobs/search?q=Garden").body()).doesNotContain("Garden ");
      database.update("UPDATE connections SET user_a_id=user_b_id, user_b_id=user_a_id WHERE requested_by_user_id=?", poster);
      assertUnavailable(ios, path, missing.body());

      UUID application = UUID.randomUUID();
      database.update("""
          INSERT INTO job_applications(id, job_id, provider_user_id, status) VALUES (?, ?, ?, 'accepted')
          """, application, job, applicant);
      database.update("""
          UPDATE jobs SET status='accepted', visibility='public', assigned_provider_user_id=?, accepted_application_id=?
          WHERE id=?
          """, applicant, application, job);
      assertThat(media.canViewJob(applicant.toString(), job.toString())).isTrue();
      var assigned = get(ios, path);
      assertThat(assigned.statusCode()).isEqualTo(200);
      assertThat(json.readTree(assigned.body()).path("assignedProviderUserId").asText()).isEqualTo("detail_worker");
      assertThat(get(web, path).statusCode()).isEqualTo(200);
      assertUnavailable(android, path, missing.body());
    } finally {
      database.update("DELETE FROM jobs WHERE seeker_user_id=?", poster);
      database.update("DELETE FROM users WHERE id IN (?,?,?)", poster, applicant, stranger);
    }
  }

  @Test
  void withdrawalAndRejectionCloseAnApplicationPermanently() throws Exception {
    UUID poster = UUID.randomUUID();
    UUID worker = UUID.randomUUID();
    String actor = "illamhelp-member-android";
    String owner = "illamhelp-member-web";
    try {
      member(poster, "final_poster", "Asha");
      member(worker, "final_worker", "Amir");
      identity(worker, actor);
      identity(poster, owner);
      for (var terminal : new String[]{"withdrawn", "rejected"}) {
        UUID job = UUID.randomUUID();
        String path = "/jobs/" + job;
        database.update("""
            INSERT INTO jobs(id, seeker_user_id, category, title, description, location_text)
            VALUES (?, ?, 'Plumbing', 'Pipe replacement', 'Replace pipe', 'Pune')
            """, job, poster);
        var first = post(actor, path + "/apply");
        assertThat(first.statusCode()).isEqualTo(201);
        String id = json.readTree(first.body()).path("id").asText();
        var replay = post(actor, path + "/apply");
        assertThat(replay.statusCode()).isEqualTo(201);
        assertThat(json.readTree(replay.body()).path("id").asText()).isEqualTo(id);
        boolean withdraw = terminal.equals("withdrawn");
        var decision = post(withdraw ? actor : owner, "/jobs/applications/" + id + (withdraw ? "/withdraw" : "/reject"));
        assertThat(decision.statusCode()).isEqualTo(201);
        assertThat(post(actor, path + "/apply").statusCode()).isEqualTo(409);
        assertThat(get(actor, "/jobs/search?q=Pipe").body()).doesNotContain(job.toString());
        assertThat(get(actor, "/jobs/discover").body()).doesNotContain(job.toString());
        assertThat(get(owner, "/jobs/mine/posted").body()).contains(job.toString());
        assertThat(get(actor, path).statusCode()).isEqualTo(200);
        assertThat(json.readTree(get(actor, path + "/applications").body()).at("/items/0/status").asText()).isEqualTo(terminal);
        assertThat(database.queryForObject("""
            SELECT count(*) FROM notifications WHERE type='job_application_received' AND data->>'jobId'=?
            """, Integer.class, job.toString())).isEqualTo(1);
      }
    } finally {
      database.update("DELETE FROM jobs WHERE seeker_user_id=?", poster);
      database.update("DELETE FROM notifications WHERE user_id IN (?,?)", poster, worker);
      database.update("DELETE FROM users WHERE id IN (?,?)", poster, worker);
    }
  }

  @ParameterizedTest
  @ValueSource(strings = {"accept", "shortlist"})
  void anOwnerDecisionCannotReopenAConcurrentWithdrawal(String action) throws Exception {
    UUID poster = UUID.randomUUID();
    UUID worker = UUID.randomUUID();
    UUID job = UUID.randomUUID();
    UUID application = UUID.randomUUID();
    String ownerToken = "illamhelp-member-web";
    try {
      member(poster, "racing_poster", "Asha");
      member(worker, "racing_worker", "Amir");
      if (action.equals("accept")) approveWorker(worker);
      identity(poster, ownerToken);
      database.update("""
          INSERT INTO jobs(id, seeker_user_id, category, title, description, location_text)
          VALUES (?, ?, 'Plumbing', 'Pipe replacement', 'Replace pipe', 'Pune')
          """, job, poster);
      database.update("INSERT INTO job_applications(id,job_id,provider_user_id) VALUES (?,?,?)", application, job, worker);
      try (var executor = Executors.newSingleThreadExecutor(); var writer = dataSource.getConnection()) {
        writer.setAutoCommit(false);
        try (var withdraw = writer.prepareStatement("""
            UPDATE job_applications SET status='withdrawn' WHERE id=? RETURNING pg_backend_pid()
            """)) {
          withdraw.setObject(1, application);
          int blocker;
          try (var result = withdraw.executeQuery()) {
            result.next();
            blocker = result.getInt(1);
          }
          var decision = executor.submit(() -> post(ownerToken, "/jobs/applications/" + application + "/" + action));
          long deadline = System.nanoTime() + Duration.ofSeconds(5).toNanos();
          boolean overlapping = false;
          while (System.nanoTime() < deadline && !overlapping) {
            overlapping = Boolean.TRUE.equals(database.queryForObject("""
                SELECT EXISTS (SELECT FROM pg_stat_activity WHERE ? = ANY(pg_blocking_pids(pid)))
                """, Boolean.class, blocker));
            if (!overlapping) Thread.sleep(20);
          }
          writer.commit();
          assertThat(overlapping).as("%s waited for the uncommitted withdrawal", action).isTrue();
          assertThat(decision.get(5, TimeUnit.SECONDS).statusCode()).isEqualTo(409);
        }
      }
      assertThat(database.queryForObject("SELECT status::text FROM jobs WHERE id=?", String.class, job)).isEqualTo("posted");
      assertThat(database.queryForObject("SELECT status::text FROM job_applications WHERE id=?", String.class, application))
          .isEqualTo("withdrawn");
    } finally {
      clearWorkerApproval(worker);
      database.update("DELETE FROM jobs WHERE seeker_user_id=?", poster);
      database.update("DELETE FROM notifications WHERE user_id IN (?,?)", poster, worker);
      database.update("DELETE FROM users WHERE id IN (?,?)", poster, worker);
    }
  }

  private void assertUnavailable(String token, String path, String expected) throws Exception {
    var result = get(token, path);
    assertThat(result.statusCode()).isEqualTo(404);
    assertThat(result.body()).isEqualTo(expected);
  }
}
