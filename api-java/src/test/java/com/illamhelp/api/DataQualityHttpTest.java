package com.illamhelp.api;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.net.http.HttpResponse;
import java.time.Instant;
import java.time.ZoneId;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.transaction.support.TransactionTemplate;

@EnabledIfEnvironmentVariable(named = "PEOPLE_TEST_DB_PORT", matches = "[0-9]+")
class DataQualityHttpTest extends MemberHttpContract {
  private static final String OWNER = "illamhelp-member-web";
  private static final String WORKER = "illamhelp-member-android";
  private static final String JOB = """
      {"category":"plumbing","title":"Repair a tap","description":"Replace a tap washer",
       "locationText":"Pune","visibility":"public"}
      """;
  private final UUID owner = UUID.randomUUID();
  private final UUID worker = UUID.randomUUID();
  @Autowired TransactionTemplate transaction;

  @BeforeEach void signIn() {
    member(owner, "quality_owner", "Owner");
    member(worker, "quality_worker", "Worker");
    identity(owner, OWNER);
    identity(worker, WORKER);
  }

  @AfterEach void clean() {
    clearWorkerApproval(worker);
    database.update("DELETE FROM notifications WHERE user_id IN (?,?)", owner, worker);
    database.update("DELETE FROM jobs WHERE seeker_user_id IN (?,?)", owner, worker);
    database.update("DELETE FROM users WHERE id IN (?,?)", owner, worker);
  }

  private String created(HttpResponse<String> response) throws Exception {
    assertThat(response.statusCode()).as(response.body()).isEqualTo(201);
    return json.readTree(response.body()).get("id").asText();
  }

  // Count only the two synthetic members, excluding unrelated fixtures and background work.
  private Map<String, Object> effects() {
    return database.queryForMap("""
        WITH actors AS (SELECT id FROM users WHERE id IN (?,?))
        SELECT (SELECT count(*) FROM jobs WHERE seeker_user_id IN (SELECT id FROM actors)) AS jobs,
               (SELECT count(*) FROM job_applications WHERE provider_user_id IN (SELECT id FROM actors)) AS applications,
               (SELECT count(*) FROM audit_events WHERE actor_user_id IN (SELECT id FROM actors)) AS audits,
               (SELECT count(*) FROM notifications WHERE user_id IN (SELECT id FROM actors)) AS notices,
               (SELECT count(*) FROM internal_event_outbox WHERE aggregate_key IN
                 (SELECT id::text FROM jobs WHERE seeker_user_id IN (SELECT id FROM actors))) AS events,
               (SELECT count(*) FROM command_receipts WHERE actor_id IN (SELECT id FROM actors)) AS receipts
        """, owner, worker);
  }

  @DisplayName("TC-DAT-009-B Invalid coordinates leave no durable effects")
  @Test void invalidCoordinatesNeverCreateJobsOrReceipts() throws Exception {
    var initial = effects();
    for (String fields : List.of("\"locationLatitude\":91,\"locationLongitude\":73",
        "\"locationLatitude\":18", "\"locationLongitude\":73")) {
      var reply = send(OWNER, "/jobs", JOB.replace("}", "," + fields + "}"));
      assertThat(reply.statusCode()).as(reply.body()).isEqualTo(400);
      assertThat(reply.body()).contains("locationLatitude");
      assertThat(effects()).isEqualTo(initial);
    }
  }

  @DisplayName("TC-DAT-009-P01 TC-DAT-009-A Preserve identity and relational invariants")
  @Test void canonicalIdentityAndRelationalInvariantsSurviveRollback() throws Exception {
    for (String spelling : List.of("quality_worker", "QuALiTy_WoRkEr")) {
      var result = get(OWNER, "/people/members?q=" + spelling);
      assertThat(result.statusCode()).isEqualTo(200);
      assertThat(json.readTree(result.body()).at("/items/0/userId").asText()).isEqualTo("quality_worker");
    }
    assertThatThrownBy(() -> database.update("INSERT INTO users(username,role) VALUES ('QUALITY_WORKER','both')"))
        .isInstanceOf(DuplicateKeyException.class);
    UUID job = UUID.fromString(created(send(OWNER, "/jobs", JOB)));
    UUID application = UUID.fromString(created(post(WORKER, "/jobs/" + job + "/apply")));
    var initial = effects();
    String apply = "INSERT INTO job_applications(job_id,provider_user_id) VALUES (?,?)";
    assertThatThrownBy(() -> database.update(apply, job, worker)).isInstanceOf(DuplicateKeyException.class);
    assertThatThrownBy(() -> database.update(apply, UUID.randomUUID(), worker))
        .isInstanceOf(DataIntegrityViolationException.class);
    assertThatThrownBy(() -> database.update("""
        UPDATE jobs SET status='accepted',assigned_provider_user_id=?,accepted_application_id=? WHERE id=?
        """, owner, application, job)).isInstanceOf(DataIntegrityViolationException.class);
    for (String[] values : new String[][]{{"12","5"}, {"-1",null}, {null,"-1"}, {"NaN",null}, {"0","NaN"}}) {
      assertThatThrownBy(() -> database.update(
          "UPDATE jobs SET budget_min=?::numeric,budget_max=?::numeric WHERE id=?", values[0], values[1], job))
          .isInstanceOf(DataIntegrityViolationException.class);
    }
    transaction.executeWithoutResult(tx -> {
      database.update("UPDATE jobs SET budget_min=0,budget_max=0 WHERE id=?", job);
      database.update("""
          INSERT INTO jobs(seeker_user_id,category,title,description,location_text)
          VALUES (?,'plumbing','Another tap','Replace a washer','Pune')
          """, worker);
      assertThat(effects()).containsEntry("jobs", 2L);
      tx.setRollbackOnly();
    });
    assertThat(effects()).isEqualTo(initial);
    assertThat(database.queryForObject("""
        SELECT status='posted' AND budget_min IS NULL AND budget_max IS NULL
          AND assigned_provider_user_id IS NULL FROM jobs WHERE id=?
        """, Boolean.class, job)).isTrue();
  }

  @DisplayName("TC-DAT-009-A TC-DAT-009-B TC-INT-002-H26 TC-INT-002-H27 Reject amounts and preserve chronology on replay")
  @Test void acknowledgementsRejectAmountsAndLateRetriesCannotRollBackPayment() throws Exception {
    String job = created(send(OWNER, "/jobs", JOB));
    String path = "/jobs/" + job;
    database.update("UPDATE jobs SET created_at='2026-05-01 18:31:00+00' WHERE id=?::uuid", job);
    String application = created(post(WORKER, path + "/apply"));
    approveWorker(worker);
    created(post(OWNER, "/jobs/applications/" + application + "/accept"));
    created(post(WORKER, path + "/booking/start"));
    created(post(OWNER, path + "/booking/complete"));
    String done = path + "/booking/payment-done", received = path + "/booking/payment-received";
    String doneKey = newCommandKey(), receivedKey = newCommandKey();
    rejectExtraFields(done, OWNER, WORKER, "completed");
    created(send(OWNER, done, "", doneKey));
    rejectExtraFields(received, WORKER, OWNER, "payment_done");
    created(send(WORKER, received, "{ }", receivedKey));
    var committed = effects();
    assertThat(send(OWNER, done, "{\"amount\":999}", doneKey).statusCode()).isEqualTo(400);
    created(send(OWNER, done, "{}", doneKey));
    created(send(WORKER, received, "{}", receivedKey));
    assertThat(post(OWNER, done).statusCode()).isEqualTo(409);
    assertThat(effects()).isEqualTo(committed);
    Instant instant = Instant.parse(json.readTree(get(OWNER, path).body()).get("createdAt").asText());
    assertThat(instant).isEqualTo(Instant.parse("2026-05-01T18:31:00Z"));
    assertThat(instant.atZone(ZoneId.of("Asia/Kolkata")).toLocalDateTime().toString()).isEqualTo("2026-05-02T00:01");
    assertThat(database.queryForObject("""
        SELECT status='payment_received' AND budget_min IS NULL AND budget_max IS NULL FROM jobs WHERE id=?::uuid
        """, Boolean.class, job)).isTrue();
    assertThat(database.queryForObject("""
        SELECT count(*) FROM audit_events WHERE metadata->>'jobId'=? AND event_type IN
          ('booking_payment_marked_done','booking_payment_received')
        """, Integer.class, job)).isEqualTo(2);
  }

  private void rejectExtraFields(String path, String actor, String other, String expectedStatus) throws Exception {
    var before = effects();
    for (String body : List.of("{\"amount\":\"1,000.00\"}", "{\"currency\":\"INR\"}", "[]", "{}{}", "null")) {
      var response = send(actor, path, body);
      assertThat(response.statusCode()).as(response.body()).isEqualTo(400);
      assertThat(response.body()).contains("PAYMENT_ACKNOWLEDGEMENT_ONLY").doesNotContain("1,000.00");
    }
    assertThat(post(actor, path + "?amount=300").statusCode()).isEqualTo(400);
    assertThat(post(other, path).statusCode()).isEqualTo(400);
    assertThat(effects()).isEqualTo(before);
    assertThat(database.queryForObject("SELECT status::text FROM jobs WHERE seeker_user_id=?", String.class, owner))
        .isEqualTo(expectedStatus);
  }
}
