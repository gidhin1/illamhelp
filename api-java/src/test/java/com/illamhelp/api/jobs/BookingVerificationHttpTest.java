package com.illamhelp.api.jobs;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.when;

import com.fasterxml.jackson.databind.JsonNode;
import com.illamhelp.api.MemberHttpContract;
import com.illamhelp.api.auth.MemberOnboarding;
import com.illamhelp.api.profiles.ProfilesService;
import com.illamhelp.api.profiles.VerificationRequestRepository;
import com.illamhelp.api.storage.StorageService;
import java.net.http.HttpResponse;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.transaction.support.TransactionTemplate;

@EnabledIfEnvironmentVariable(named = "PEOPLE_TEST_DB_PORT", matches = "[0-9]+")
class BookingVerificationHttpTest extends MemberHttpContract {
  private static final String OWNER = "illamhelp-member-web", WORKER = "illamhelp-member-android";
  private static final String OTHER = "illamhelp-member-ios";
  private final UUID owner = UUID.randomUUID(), worker = UUID.randomUUID(), other = UUID.randomUUID();
  private final UUID reviewer = UUID.randomUUID();
  @Autowired private JwtDecoder decoder;
  @MockitoBean private StorageService storage;
  private String job, application, accept, booking;
  @Autowired private ProfilesService profiles;
  @Autowired private TransactionTemplate tx;
  @Autowired private JobsService jobs;
  @Autowired private VerificationRequestRepository verification;

  private String workerAction() throws Exception {
    return read(WORKER, "/jobs/mine/assigned").at("/items/0/action").asText();
  }

  @BeforeEach void prepare() throws Exception {
    member(owner, "booking_owner", "Owner");
    member(worker, "booking_worker", "Applicant");
    member(other, "booking_peer", "Peer");
    identity(owner, OWNER);
    identity(worker, WORKER);
    identity(other, OTHER);
    job = created(OWNER, "/jobs", """
        {"category":"cooking","title":"Prepare a meal","description":"Lunch for three people",
         "visibility":"public","locationText":"Pune"}
        """).path("id").asText();
    booking = "/jobs/" + job + "/booking/";
    application = created(WORKER, "/jobs/" + job + "/apply", "{}").path("id").asText();
    created(OTHER, "/jobs/" + job + "/apply", "{}");
    accept = "/jobs/applications/" + application + "/accept";
  }

  @AfterEach void cleanup() {
    database.update("DELETE FROM internal_event_outbox WHERE aggregate_key=?", job);
    database.update("DELETE FROM audit_events WHERE actor_user_id IN (?,?,?,?)", owner, worker, other, reviewer);
    database.update("DELETE FROM notifications WHERE user_id IN (?,?,?)", owner, worker, other);
    database.update("DELETE FROM jobs WHERE seeker_user_id=?", owner);
    clearWorkerApproval(worker, other);
    database.update("DELETE FROM users WHERE id IN (?,?,?,?)", owner, worker, other, reviewer);
  }

  private JsonNode created(String actor, String path, String body) throws Exception {
    var response = send(actor, path, body);
    assertThat(response.statusCode()).as("%s %s", path, response.body()).isEqualTo(201);
    return json.readTree(response.body());
  }

  private JsonNode read(String actor, String path) throws Exception {
    var response = get(actor, path);
    assertThat(response.statusCode()).as(path).isEqualTo(200);
    return json.readTree(response.body());
  }

  private void denied(HttpResponse<String> result, String code, String key) throws Exception {
    assertThat(result.statusCode()).as(result.body()).isEqualTo(409);
    assertThat(json.readTree(result.body()).path("code").asText()).isEqualTo(code);
    assertThat(result.body()).doesNotContain("government_id", "review/", "screened", "documentMediaIds");
    assertThat(database.queryForObject("SELECT count(*) FROM command_receipts WHERE command_key=?", Integer.class, key)).isZero();
  }

  private List<Integer> counts() {
    return List.of(
        database.queryForObject("SELECT count(*) FROM audit_events WHERE metadata->>'jobId'=?", Integer.class, job),
        database.queryForObject("SELECT count(*) FROM notifications WHERE data->>'jobId'=?", Integer.class, job),
        database.queryForObject("SELECT count(*) FROM internal_event_outbox WHERE aggregate_key=?", Integer.class, job));
  }

  @DisplayName("TC-APP-008-A Missing or invalid evidence blocks both boundaries without rejecting other applicants")
  @ParameterizedTest
  @ValueSource(strings = {"missing", "badge", "pending", "under_review", "rejected", "wrong_type", "no_reviewer",
      "withdrawn", "unbound", "empty", "replaced", "unsafe", "other_account", "missing_file"})
  void verificationMatrix(String scenario) throws Exception {
    var media = approveWorker(worker);
    for (boolean start : List.of(false, true)) {
      if (start) created(OWNER, accept, "{}");
      var snapshot = counts();
      switch (scenario) {
        case "missing" -> database.update("DELETE FROM verification_requests WHERE user_id=?", worker);
        case "badge" -> database.update("UPDATE users SET verified=false WHERE id=?", worker);
        case "wrong_type" -> database.update("UPDATE verification_requests SET document_type='utility_bill' WHERE user_id=?", worker);
        case "no_reviewer" -> database.update("UPDATE verification_requests SET reviewer_user_id=NULL WHERE user_id=?", worker);
        case "withdrawn" -> {
          profiles.setVerified(worker.toString(), false);
          profiles.setVerified(worker.toString(), true);
          snapshot = counts();
        }
        case "unbound" -> database.update("UPDATE verification_requests SET approved_evidence_sha256=NULL WHERE user_id=?", worker);
        case "empty" -> database.update("UPDATE verification_requests SET document_media_ids='{}' WHERE user_id=?", worker);
        case "replaced" -> database.update("UPDATE media_assets SET review_version='replacement' WHERE id=?", media);
        case "unsafe" -> database.update("UPDATE media_assets SET state='rejected' WHERE id=?", media);
        case "other_account" -> database.update("UPDATE media_assets SET owner_user_id=?,profile_user_id=? WHERE id=?", other, other, media);
        case "missing_file" -> database.update("DELETE FROM media_assets WHERE id=?", media);
        default -> database.update("UPDATE verification_requests SET status=?::verification_status WHERE user_id=?", scenario, worker);
      }
      String key = newCommandKey();
      denied(send(start ? WORKER : OWNER, start ? booking + "start" : accept, "{}", key),
          start ? "WORKER_VERIFICATION_REQUIRED" : "APPLICANT_NOT_ELIGIBLE", key);
      assertThat(counts()).isEqualTo(snapshot);
      var detail = read(OWNER, "/jobs/" + job);
      assertThat(detail.path("status").asText()).isEqualTo(start ? "accepted" : "posted");
      assertThat(detail.path("bookingPaused").asBoolean()).isEqualTo(start);
      assertThat(detail.toString()).doesNotContain(media.toString(), "review/", "bookingEligible", "government_id");
      assertThat(read(OTHER, "/jobs/mine/applications").at("/items/0/status").asText())
          .isEqualTo(start ? "rejected" : "applied");
      if (!start) {
        database.update("DELETE FROM verification_requests WHERE user_id=?", worker);
        media = approveWorker(worker);
      }
    }
  }

  @Test
  @DisplayName("TC-APP-008-B Withdrawal pauses work, manual restoration does not resume, reporting and cancellation remain available")
  void pauseDuringWork() throws Exception {
    UUID media = approveWorker(worker);
    String replacement = newCommandKey();
    String request = "{\"documentType\":\"government_id\",\"documentMediaIds\":[\"" + media + "\"]}";
    denied(send(WORKER, "/profiles/me/verification", request, replacement), "VERIFICATION_CURRENT", replacement);
    assertThat(database.queryForObject("SELECT count(*) FROM verification_requests WHERE user_id=?", Integer.class, worker)).isOne();
    assertThat(read(WORKER, "/profiles/me/verification").path("bookingEligible").asBoolean()).isTrue();
    created(OWNER, accept, "{}");
    String key = newCommandKey();
    assertThat(send(WORKER, booking + "start", "{}", key).statusCode()).isEqualTo(201);
    assertThat(profiles.setVerified(worker.toString(), false)).isTrue();
    assertThat(profiles.setVerified(worker.toString(), false)).isFalse();
    assertThat(profiles.setVerified(worker.toString(), true)).isTrue();
    assertThat(read(WORKER, "/profiles/me/verification").path("bookingEligible").asBoolean(true)).isFalse();
    assertThat(read(OWNER, "/jobs/" + job).path("bookingPaused").asBoolean()).isTrue();
    var replay = send(WORKER, booking + "start", "{}", key);
    assertThat(replay.statusCode()).isEqualTo(201);
    assertThat(json.readTree(replay.body()).path("bookingPaused").asBoolean()).isTrue();
    var snapshot = counts();
    String complete = newCommandKey();
    denied(send(OWNER, booking + "complete", "{}", complete), "BOOKING_REVIEW_REQUIRED", complete);
    assertThat(counts()).isEqualTo(snapshot);
    assertThat(database.queryForObject("SELECT count(*) FROM notifications WHERE user_id=? AND type='job_booking_paused'",
        Integer.class, owner)).isOne();
    assertThat(database.queryForObject("SELECT count(*) FROM notifications WHERE user_id=? AND type='verification_withdrawn'",
        Integer.class, worker)).isOne();
    created(WORKER, "/profiles/me/verification", request);
    created(OWNER, "/safety/reports", "{\"subjectType\":\"job\",\"subjectId\":\"" + job + "\",\"reason\":\"other\"}");
    created(WORKER, booking + "cancel", "{\"applicationId\":\"" + application + "\"}");
    assertThat(read(OWNER, "/jobs/" + job).path("status").asText()).isEqualTo("cancelled");
  }

  // Observe a real PostgreSQL wait on this transaction before allowing it to commit.
  private void awaitBlocked() {
    long until = System.nanoTime() + TimeUnit.SECONDS.toNanos(8);
    while (System.nanoTime() < until) {
      if (Boolean.TRUE.equals(database.queryForObject("""
          SELECT EXISTS (SELECT 1 FROM pg_stat_activity
            WHERE pg_backend_pid() = ANY(pg_blocking_pids(pid)))
          """, Boolean.class))) return;
      java.util.concurrent.locks.LockSupport.parkNanos(TimeUnit.MILLISECONDS.toNanos(15));
    }
    throw new AssertionError("Expected a competing transaction to wait for the worker");
  }

  @Test
  @DisplayName("TC-APP-008-B A waiting Start receipt cannot deadlock approval of the same worker")
  void approvalWinsRaceWithWorkerReceipt() throws Exception {
    approveWorker(worker);
    created(OWNER, accept, "{}");
    assertThat(workerAction()).isEqualTo("start");
    database.update("UPDATE users SET verified=false WHERE id=?", worker);
    assertThat(workerAction()).isEqualTo("view_booking");
    String key = newCommandKey();
    try (var pool = Executors.newVirtualThreadPerTaskExecutor()) {
      var waiting = tx.execute(status -> {
        verification.lockSubject(worker.toString());
        var pending = pool.submit(() -> send(WORKER, booking + "start", "{}", key));
        awaitBlocked();
        assertThat(profiles.setVerified(worker.toString(), true)).isTrue();
        return pending;
      });
      assertThat(waiting.get(10, TimeUnit.SECONDS).statusCode()).isEqualTo(201);
    }
    assertThat(send(WORKER, booking + "start", "{}", key).statusCode()).isEqualTo(201);
    assertThat(database.queryForObject("SELECT count(*) FROM command_receipts WHERE command_key=?", Integer.class, key)).isOne();
    assertThat(read(OWNER, "/jobs/" + job).path("status").asText()).isEqualTo("in_progress");
  }

  @DisplayName("TC-APP-008-B Withdrawal waits for an in-flight assignment or Start and pauses the committed booking")
  @ParameterizedTest
  @ValueSource(booleans = {false, true})
  void bookingWinsRace(boolean start) throws Exception {
    approveWorker(worker);
    if (start) created(OWNER, accept, "{}");
    try (var pool = Executors.newVirtualThreadPerTaskExecutor()) {
      var waiting = tx.execute(status -> {
        if (start) jobs.startBooking(job, worker.toString());
        else jobs.acceptApplication(application, owner.toString());
        var pending = pool.submit(() -> profiles.setVerified(worker.toString(), false));
        awaitBlocked();
        return pending;
      });
      assertThat(waiting.get(10, TimeUnit.SECONDS)).isTrue();
    }
    var detail = read(OWNER, "/jobs/" + job);
    assertThat(detail.path("status").asText()).isEqualTo(start ? "in_progress" : "accepted");
    assertThat(detail.path("bookingPaused").asBoolean()).isTrue();
    assertThat(workerAction()).isEqualTo("view_booking");
    assertThat(database.queryForList("""
        SELECT type::text FROM notifications WHERE user_id=? AND data->>'jobId'=?
        AND type IN ('job_booking_paused','job_booking_started','job_application_accepted') ORDER BY created_at
        """, String.class, owner, job)).containsExactlyElementsOf(start
            ? List.of("job_application_accepted", "job_booking_started", "job_booking_paused")
            : List.of("job_application_accepted", "job_booking_paused"));
  }

  @DisplayName("TC-APP-008-B A waiting assignment or start observes the committed withdrawal and can retry after approval")
  @ParameterizedTest
  @ValueSource(booleans = {false, true})
  void revokeWinsRace(boolean start) throws Exception {
    approveWorker(worker);
    if (start) created(OWNER, accept, "{}");
    String operation = start ? booking + "start" : accept;
    String actor = start ? WORKER : OWNER;
    String key = newCommandKey();
    try (var pool = Executors.newVirtualThreadPerTaskExecutor()) {
      var waiting = tx.execute(status -> {
        profiles.setVerified(worker.toString(), false);
        var pending = pool.submit(() -> send(actor, operation, "{}", key));
        awaitBlocked();
        return pending;
      });
      denied(waiting.get(10, TimeUnit.SECONDS), start ? "WORKER_VERIFICATION_REQUIRED" : "APPLICANT_NOT_ELIGIBLE", key);
    }
    approveWorker(worker);
    assertThat(send(actor, operation, "{}", key).statusCode()).isEqualTo(201);
    assertThat(send(actor, operation, "{}", key).statusCode()).isEqualTo(201);
    assertThat(database.queryForObject("SELECT count(*) FROM audit_events WHERE metadata->>'jobId'=? AND event_type=?",
        Integer.class, job, start ? "booking_started" : "job_application_accepted")).isOne();
  }

  @Test
  @DisplayName("TC-APP-008-B TC-VER-008-A Only a fresh staff review can release a booking after withdrawal")
  void staffCanReleaseHoldWithoutAdvancingOrDuplicatingWork() throws Exception {
    member(reviewer, "booking_review", "Staff");
    database.update("UPDATE users SET role='support' WHERE id=?", reviewer);
    when(decoder.decode("staff")).thenReturn(Jwt.withTokenValue("staff").header("alg", "test")
        .subject(reviewer.toString()).claim("typ", "Bearer").claim("email_verified", true)
        .claim("email", "verified@example.test").claim("azp", MemberOnboarding.STAFF_CLIENT)
        .audience(List.of("illamhelp-api"))
        .claim("resource_access", Map.of("illamhelp-api", Map.of("roles", List.of("support")))).build());
    var media = approveWorker(worker);
    created(OWNER, accept, "{}");
    created(WORKER, booking + "start", "{}");
    String revoke = newCommandKey();
    String badge = "/admin/oversight/members/booking_worker/verify";
    for (int attempt = 0; attempt < 2; attempt++) {
      assertThat(patch("staff", badge, "{\"verified\":false}", revoke).statusCode()).isEqualTo(200);
    }
    assertThat(patch("staff", badge, "{\"verified\":true}", newCommandKey()).statusCode()).isEqualTo(200);
    assertThat(read(WORKER, "/jobs/" + job).path("bookingPaused").asBoolean()).isTrue();
    var request = created(WORKER, "/profiles/me/verification",
        "{\"documentType\":\"government_id\",\"documentMediaIds\":[\"" + media + "\"]}");
    String review = "/admin/oversight/verifications/" + request.path("id").asText() + "/review";
    when(storage.headObject("source", media.toString()))
        .thenReturn(new StorageService.UploadedObject("image/png", 64L, "a".repeat(64), "tag"));
    when(storage.matchesReviewCopy(eq(true), any())).thenReturn(true);
    created("staff", review, "{\"decision\":\"approved\"}");
    assertThat(send("staff", review, "{\"decision\":\"approved\"}").statusCode()).isEqualTo(409);
    var detail = read(OWNER, "/jobs/" + job);
    assertThat(detail.path("status").asText()).isEqualTo("in_progress");
    assertThat(detail.path("bookingPaused").asBoolean(true)).isFalse();
    assertThat(read(WORKER, "/profiles/me/verification").path("bookingEligible").asBoolean()).isTrue();
    assertThat(database.queryForList("""
        SELECT type::text FROM notifications WHERE user_id=? AND type IN ('job_booking_paused','job_booking_resumed')
        """, String.class, owner)).containsExactlyInAnyOrder("job_booking_paused", "job_booking_resumed");
    created(OWNER, booking + "complete", "{}");
    for (String step : List.of("payment-done", "payment-received", "close")) {
      String actor = step.equals("payment-received") ? WORKER : OWNER;
      String key = newCommandKey();
      profiles.setVerified(worker.toString(), false);
      var before = counts();
      assertThat(workerAction()).isEqualTo("view_booking");
      denied(send(actor, booking + step, "{}", key), "BOOKING_REVIEW_REQUIRED", key);
      assertThat(counts()).isEqualTo(before);
      approveWorker(worker);
      if (step.equals("payment-received")) assertThat(workerAction()).isEqualTo("payment-received");
      assertThat(send(actor, booking + step, "{}", key).statusCode()).isEqualTo(201);
    }
  }
}
