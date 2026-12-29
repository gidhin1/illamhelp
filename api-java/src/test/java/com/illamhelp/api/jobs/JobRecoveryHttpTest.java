package com.illamhelp.api.jobs;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import com.illamhelp.api.MemberHttpContract;
import com.illamhelp.api.auth.LegalPolicyVersions;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

/** Loopback HTTP and PostgreSQL with test JWTs. No device, external payment or network outage simulation. */
@EnabledIfEnvironmentVariable(named = "PEOPLE_TEST_DB_PORT", matches = "[0-9]+")
class JobRecoveryHttpTest extends MemberHttpContract {
  private record Actor(UUID id, String token) {}
  private record Result(String id, String key) {}
  private final Actor owner = new Actor(UUID.randomUUID(), "illamhelp-member-web");
  private final Actor worker = new Actor(UUID.randomUUID(), "illamhelp-member-android");
  private final Actor replacement = new Actor(UUID.randomUUID(), "illamhelp-member-ios");
  private static final String JOB = """
      {"category":"plumbing","title":"Fix a pipe","description":"Repair a kitchen pipe","locationText":"Pune","visibility":"public"}
      """;
  private static final String APPLICATION = "{\"message\":\"Available tomorrow\"}";

  @BeforeEach void signIn() {
    member(owner.id(), "recovery_owner", "Owner");
    member(worker.id(), "recovery_worker", "Worker");
    member(replacement.id(), "recovery_next", "Replacement");
    for (var actor : List.of(owner, worker, replacement)) identity(actor.id(), actor.token());
  }

  @AfterEach void cleanup() {
    clearWorkerApproval(worker.id(), replacement.id());
    database.update("DELETE FROM internal_event_outbox WHERE aggregate_key IN (SELECT id::text FROM jobs WHERE seeker_user_id=?)", owner.id());
    database.update("DELETE FROM audit_events WHERE actor_user_id IN (?,?,?)", owner.id(), worker.id(), replacement.id());
    database.update("DELETE FROM notifications WHERE user_id IN (?,?,?)", owner.id(), worker.id(), replacement.id());
    database.update("DELETE FROM jobs WHERE seeker_user_id=?", owner.id());
    database.update("DELETE FROM users WHERE id IN (?,?,?)", owner.id(), worker.id(), replacement.id());
  }

  private Result recover(Actor actor, String path, String body, String status) throws Exception {
    String key = newCommandKey();
    // Race two callers with one intent. Both lose the reply after the upstream server returns 201.
    var gate = new CyclicBarrier(2);
    Callable<Void> attempt = () -> {
      gate.await(5, TimeUnit.SECONDS);
      loseReply(actor.token(), path, body, key, 201);
      return null;
    };
    try (var pool = Executors.newVirtualThreadPerTaskExecutor()) {
      var first = pool.submit(attempt);
      var second = pool.submit(attempt);
      first.get(25, TimeUnit.SECONDS);
      second.get(25, TimeUnit.SECONDS);
    }
    // The receipt is a test oracle only. Recovery sends just the original request and key.
    String committed = database.queryForObject(
        "SELECT resource_id::text FROM command_receipts WHERE actor_id=? AND command_key=?",
        String.class, actor.id(), key);
    assertThat(committed).as(path).isNotBlank();
    assertThat(database.update("DELETE FROM policy_acceptances WHERE user_id=? AND document_type='terms'", actor.id())).isOne();
    var denied = send(actor.token(), path, body, key);
    assertThat(denied.statusCode()).as(path).isEqualTo(403);
    assertThat(denied.body()).doesNotContain(committed, "Available tomorrow", "Fix a pipe");
    database.update("""
        INSERT INTO policy_acceptances(user_id, document_type, version, accepted_at, source)
        VALUES (?, 'terms', ?, now(), 'web')
        """, actor.id(), LegalPolicyVersions.TERMS);
    var replay = send(actor.token(), path, body, key);
    assertThat(replay.statusCode()).as("%s %s", path, replay.body()).isEqualTo(201);
    JsonNode result = json.readTree(replay.body());
    assertThat(result.path("id").asText()).as(path).isEqualTo(committed);
    assertThat(result.path("status").asText()).as(path).isEqualTo(status);
    return new Result(committed, key);
  }

  private JsonNode read(Actor actor, String path) throws Exception {
    var response = get(actor.token(), path);
    assertThat(response.statusCode()).as("%s %s", path, response.body()).isEqualTo(200);
    return json.readTree(response.body());
  }

  private List<String> alerts(Actor actor, String job) {
    return database.queryForList("SELECT type::text FROM notifications WHERE data->>'jobId'=? AND user_id=?",
        String.class, job, actor.id());
  }

  private List<String> events(String job) {
    return database.queryForList("SELECT event_type FROM audit_events WHERE metadata->>'jobId'=?", String.class, job);
  }

  private String createJob() throws Exception {
    String job = recover(owner, "/jobs", JOB, "posted").id();
    JsonNode posted = read(owner, "/jobs/mine/posted").path("items");
    assertThat(posted.size()).isOne();
    assertThat(posted.at("/0/job/id").asText()).isEqualTo(job);
    assertThat(database.queryForObject("SELECT count(*) FROM internal_event_outbox WHERE aggregate_key=?",
        Integer.class, job)).isOne();
    return job;
  }

  private void booking(Actor actor, String job, String action, String status) throws Exception {
    String path = "/jobs/" + job;
    assertThat(recover(actor, path + "/booking/" + action, "{}", status).id()).isEqualTo(job);
    assertThat(read(actor, path).path("status").asText()).isEqualTo(status);
  }

  @Test
  @DisplayName("TC-REL-004-A TC-REP-001-A Lost replies preserve one job, private shortlist, selection and booking history")
  void shortlistAssignmentAndAllBookingStepsHaveOneEffect() throws Exception {
    approveWorker(worker.id());
    String job = createJob();
    String path = "/jobs/" + job;
    String id = recover(worker, path + "/apply", APPLICATION, "applied").id();
    String actions = "/jobs/applications/" + id + "/";
    String shortlist = path + "/applications?shortlistedOnly=true";
    Result mark = recover(owner, actions + "shortlist", "{}", "shortlisted");
    assertThat(read(owner, shortlist).at("/items/0/id").asText()).isEqualTo(id);
    assertThat(read(worker, "/jobs/mine/applications").at("/items/0/status").asText()).isEqualTo("applied");
    assertThat(alerts(worker, job)).isEmpty();
    recover(owner, actions + "unshortlist", "{}", "applied");
    assertThat(send(owner.token(), actions + "shortlist", "{}", mark.key()).statusCode()).isEqualTo(409);
    assertThat(read(owner, shortlist).path("items").size()).isZero();
    recover(owner, actions + "accept", "{}", "accepted");
    assertThat(read(owner, path).path("acceptedApplicationId").asText()).isEqualTo(id);
    assertThat(read(worker, "/jobs/mine/applications").at("/items/0/status").asText()).isEqualTo("accepted");
    booking(worker, job, "start", "in_progress");
    booking(owner, job, "complete", "completed");
    booking(owner, job, "payment-done", "payment_done");
    booking(worker, job, "payment-received", "payment_received");
    booking(owner, job, "close", "closed");
    // Completed work alone is not a review of either party.
    assertThat(read(worker, path).path("seekerRating").isNull()).isTrue();
    for (Actor actor : List.of(owner, worker)) {
      var profile = read(actor, "/profiles/me");
      assertThat(profile.path("ratingAverage").isNull()).isTrue();
      assertThat(profile.path("ratingCount").asInt(-1)).isZero();
    }
    assertThat(events(job)).containsExactlyInAnyOrder("job_created", "job_application_submitted",
        "job_application_accepted", "booking_started", "booking_completed", "booking_payment_marked_done",
        "booking_payment_received", "booking_closed");
    assertThat(alerts(owner, job)).containsExactlyInAnyOrder("job_application_received", "job_application_accepted",
        "job_booking_started", "job_payment_received");
    assertThat(alerts(worker, job)).containsExactlyInAnyOrder("job_application_accepted", "job_booking_completed",
        "job_payment_done", "job_booking_closed");
  }

  @ParameterizedTest
  @DisplayName("TC-REL-004-A A lost final decision prevents a stale application replay")
  @CsvSource({"withdraw,withdrawn", "reject,rejected"})
  void terminalDecisionPreventsStaleApplicationRecovery(String action, String status) throws Exception {
    String job = createJob();
    String apply = "/jobs/" + job + "/apply";
    Result submission = recover(worker, apply, APPLICATION, "applied");
    String path = "/jobs/applications/" + submission.id() + "/" + action;
    if (action.equals("reject")) {
      recover(owner, path, "{\"reason\":\"Availability changed\"}", status);
      assertThat(alerts(worker, job)).containsExactly("job_application_rejected");
    } else {
      recover(worker, path, "{}", status);
      assertThat(alerts(worker, job)).isEmpty();
    }
    assertThat(send(worker.token(), apply, APPLICATION, submission.key()).statusCode()).isEqualTo(409);
    assertThat(read(worker, "/jobs/mine/applications").at("/items/0/status").asText()).isEqualTo(status);
    assertThat(events(job)).containsExactlyInAnyOrder("job_created", "job_application_submitted", "job_application_" + status);
    assertThat(alerts(owner, job)).containsExactly("job_application_received");
  }

  @Test
  @DisplayName("TC-REL-004-A Lost assignment and cancellation replies cannot undo a replacement or repeat notices")
  void oldSelectionAndRevocationCannotChangeAReplacementOrDuplicateCancellation() throws Exception {
    approveWorker(worker.id());
    approveWorker(replacement.id());
    String job = createJob();
    String path = "/jobs/" + job;
    String id = recover(worker, path + "/apply", APPLICATION, "applied").id();
    String accept = "/jobs/applications/" + id + "/accept";
    Result selection = recover(owner, accept, "{}", "accepted");
    String revoke = path + "/booking/revoke-assignment";
    String body = "{\"applicationId\":\"" + id + "\"}";
    Result removal = recover(owner, revoke, body, "posted");
    assertThat(read(worker, "/jobs/mine/applications").at("/items/0/status").asText()).isEqualTo("rejected");
    String next = recover(replacement, path + "/apply", APPLICATION, "applied").id();
    recover(owner, "/jobs/applications/" + next + "/accept", "{}", "accepted");
    assertThat(send(owner.token(), accept, "{}", selection.key()).statusCode()).isEqualTo(409);
    assertThat(send(owner.token(), revoke, body, removal.key()).statusCode()).isEqualTo(409);
    assertThat(read(owner, path).path("acceptedApplicationId").asText()).isEqualTo(next);
    recover(owner, path + "/booking/cancel", "{\"applicationId\":\"" + next + "\"}", "cancelled");
    assertThat(read(owner, path).path("status").asText()).isEqualTo("cancelled");
    assertThat(read(replacement, "/jobs/mine/applications").at("/items/0/status").asText()).isEqualTo("rejected");
    assertThat(events(job)).containsExactlyInAnyOrder("job_created", "job_application_submitted",
        "job_application_accepted", "job_assignment_revoked", "job_application_submitted",
        "job_application_accepted", "booking_cancelled");
    assertThat(alerts(worker, job)).containsExactlyInAnyOrder("job_application_accepted", "job_assignment_revoked");
    assertThat(alerts(replacement, job)).containsExactlyInAnyOrder("job_application_accepted", "job_booking_cancelled");
  }
}
