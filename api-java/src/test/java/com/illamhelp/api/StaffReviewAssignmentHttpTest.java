package com.illamhelp.api;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.fasterxml.jackson.databind.JsonNode;
import com.illamhelp.api.auth.MemberOnboarding;
import com.illamhelp.api.media.GrpcAdminMediaService;
import com.illamhelp.api.proto.media.GetModerationDetailsRequest;
import com.illamhelp.api.proto.media.ModerationDetails;
import com.illamhelp.api.storage.StorageService;
import io.grpc.stub.StreamObserver;
import java.net.http.HttpResponse;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.transaction.support.TransactionSynchronizationManager;

@EnabledIfEnvironmentVariable(named = "PEOPLE_TEST_DB_PORT", matches = "[0-9]+")
class StaffReviewAssignmentHttpTest extends MemberHttpContract {
  private static final String ACCESS = "/admin/oversight/review-access";
  private static final String ASSIGN = "/admin/oversight/assignments";
  private static final String QUEUE = "/admin/oversight/verifications";
  private final String prefix = "duty" + UUID.randomUUID().toString().substring(0, 8);
  private final UUID supervisor = UUID.randomUUID(), first = UUID.randomUUID(), second = UUID.randomUUID();
  private final UUID applicant = UUID.randomUUID(), request = UUID.randomUUID(), document = UUID.randomUUID();
  @Autowired JwtDecoder decoder;
  @Autowired GrpcAdminMediaService media;
  @MockitoBean StorageService storage;

  @BeforeEach void setup() {
    staff(supervisor, "lead", "admin");
    staff(first, "first", "support");
    staff(second, "second", "admin");
    member(applicant, prefix + "applicant", "Confidential");
    identity(applicant, "illamhelp-member-web");
    database.update("""
        INSERT INTO media_assets(id,owner_user_id,profile_user_id,purpose,kind,bucket_name,object_key,content_type,
          file_size_bytes,checksum_sha256,state,completion_etag,screened_etag,screened_sha256,review_bucket,review_key,
          review_version,review_sha256,review_content_type,review_size_bytes)
        VALUES (?,?,?,'verification_document','image','source',?,'image/png',3,repeat('a',64),
          'approved','etag','etag',repeat('a',64),'private','review/document','first',repeat('b',64),'image/jpeg',3)
        """, document, applicant, applicant, document.toString());
    database.update("""
        INSERT INTO verification_requests(id,user_id,document_media_ids,document_type,notes,created_at)
        VALUES (?,?,ARRAY[?]::uuid[],'government_id','private-marker','1970-01-01')
        """, request, applicant, document);
  }

  private void staff(UUID id, String token, String role) {
    database.update("INSERT INTO users(id,username,role) VALUES (?,?,cast(? AS user_role))", id, prefix + token, role);
    var jwt = Jwt.withTokenValue(token).header("alg", "test").subject(id.toString())
        .claim("email", "verified@example.test").claim("email_verified", true)
        .claim("typ", "Bearer").claim("azp", MemberOnboarding.STAFF_CLIENT).audience(List.of("illamhelp-api"))
        .claim("resource_access", Map.of("illamhelp-api", Map.of("roles", List.of(role)))).build();
    when(decoder.decode(token)).thenReturn(jwt);
  }

  @AfterEach void cleanup() {
    database.update("DELETE FROM verification_requests WHERE user_id IN (?,?,?,?)", applicant, supervisor, first, second);
    database.update("DELETE FROM notifications WHERE user_id=?", applicant);
    database.update("DELETE FROM audit_events WHERE actor_user_id IN (?,?,?,?) OR target_user_id=?",
        supervisor, first, second, applicant, applicant);
    database.update("DELETE FROM users WHERE id IN (?,?,?,?)", supervisor, first, second, applicant);
  }

  private void grant(UUID id, String duty) {
    database.update("INSERT INTO staff_review_grants(user_id,duty) VALUES (?,?)", id, duty);
  }

  private JsonNode read(String token, String path) throws Exception {
    var result = get(token, path);
    assertThat(result.statusCode()).as(result.body()).isEqualTo(200);
    return json.readTree(result.body());
  }

  private String revision() {
    return database.queryForObject("SELECT assignment_id::text FROM verification_requests WHERE id=?", String.class, request);
  }

  private HttpResponse<String> assign(String verifier, String expected) throws Exception {
    return send("lead", ASSIGN + "/" + request, json.writeValueAsString(Map.of("verifier", prefix + verifier,
        "revision", expected)));
  }

  private String assign(String verifier) throws Exception {
    var result = assign(verifier, revision());
    assertThat(result.statusCode()).as(result.body()).isEqualTo(200);
    var item = json.readTree(result.body());
    assertThat(item.path("assignedVerifier").asText()).isEqualTo(prefix + verifier);
    assertThat(item.path("revision").asText()).isEqualTo(revision());
    assertThat(item.size()).isEqualTo(4);
    return item.path("revision").asText();
  }

  private ModerationDetails preview(String token) {
    SecurityContextHolder.getContext().setAuthentication(new JwtAuthenticationToken(decoder.decode(token)));
    try {
      var response = new CompletableFuture<ModerationDetails>();
      var input = GetModerationDetailsRequest.newBuilder().setMediaId(document.toString())
          .setVerificationRequestId(request.toString()).build();
      media.getModerationDetails(input, new StreamObserver<>() {
        public void onNext(ModerationDetails value) { response.complete(value); }
        public void onCompleted() {}
        public void onError(Throwable error) { response.completeExceptionally(error); }
      });
      return response.join();
    } finally {
      SecurityContextHolder.clearContext();
    }
  }

  @Test void staffRolesAloneGrantNoDutiesAndSupervisorReceivesOnlyRoutingFields() throws Exception {
    for (String token : List.of("lead", "first")) {
      assertThat(read(token, ACCESS)).isEqualTo(json.readTree("""
          {"moderation":false,"verification":false,"assignment":false,"badge":false,"safetyLead":false,"safety":false}
          """));
      assertThat(get(token, ASSIGN).statusCode()).isEqualTo(403);
      assertThat(get(token, QUEUE).statusCode()).isEqualTo(403);
    }
    assertThat(get("illamhelp-member-web", ACCESS).statusCode()).isEqualTo(403);
    assertThat(assign("first", revision()).statusCode()).isEqualTo(403);
    grant(supervisor, "assignment");
    grant(first, "moderation");
    assertThat(get("lead", QUEUE).statusCode()).isEqualTo(403);
    assertThat(get("first", QUEUE).statusCode()).isEqualTo(403);
    assertThatThrownBy(() -> preview("first")).hasMessageContaining("PERMISSION_DENIED");
    assertThatThrownBy(() -> preview("lead")).hasMessageContaining("PERMISSION_DENIED");
    assertThat(assign("first", revision()).statusCode()).isEqualTo(409);
    assertThat(assign("absent", revision()).statusCode()).isEqualTo(409);
    grant(supervisor, "verification");
    assertThat(assign("lead", revision()).statusCode()).isEqualTo(409);
    grant(first, "verification");
    assertThat(read("first", ACCESS)).isEqualTo(json.readTree("""
        {"moderation":true,"verification":true,"assignment":false,"badge":false,"safetyLead":false,"safety":false}
        """));
    assertThat(get("lead", ASSIGN + "?limit=101").statusCode()).isEqualTo(400);
    assertThat(send("lead", ASSIGN + "/" + request, "{\"verifier\":\"name\",\"revision\":\"bad\"}").statusCode())
        .isEqualTo(400);
    database.update("""
        INSERT INTO verification_requests(user_id,document_type,status,created_at)
        VALUES (?,'identity','under_review','1970-01-02'), (?,'identity','pending','1969-01-01')
        """, second, supervisor);
    var page = read("lead", ASSIGN + "?limit=1");
    var item = page.at("/items/0");
    assertThat(item.size()).isEqualTo(4);
    assertThat(item.path("id").asText()).isEqualTo(request.toString());
    assertThat(item.path("revision").asText()).isEqualTo(revision());
    assertThat(item.path("assignedVerifier").isNull()).isTrue();
    assertThat(page.toString()).doesNotContain(applicant.toString(), document.toString(), "government_id", "private-marker");
    String next = ASSIGN + "?limit=1&cursor=" + page.path("nextCursor").asText();
    assertThat(read("lead", next).at("/items/0/id").asText()).isNotEqualTo(request.toString());
    grant(second, "assignment");
    assertThat(get("second", next).statusCode()).isEqualTo(400);
    assertThat(database.queryForObject("SELECT count(*) FROM audit_events WHERE actor_user_id=? AND event_type='staff_review_denied'",
        Integer.class, first)).isGreaterThan(0);
    verify(storage, never()).headObject(any(), any());
  }

  @Test void assignmentIsRequiredForSearchPreviewAndDecisionAndOldRevisionsNeverRevive() throws Exception {
    grant(supervisor, "assignment");
    grant(first, "verification");
    grant(second, "verification");
    var search = QUEUE + "?query=" + document;
    var review = QUEUE + "/" + request + "/review";
    assertThat(read("first", search).path("total").asInt()).isZero();
    assertThatThrownBy(() -> preview("first")).hasMessageContaining("NOT_FOUND");
    String old = assign("first");
    assertThat(read("first", search).at("/items/0/assignmentId").asText()).isEqualTo(old);
    assertThat(read("second", search).path("total").asInt()).isZero();
    assertThat(read("illamhelp-member-web", "/profiles/me/verification").has("assignmentId")).isFalse();
    assertThatThrownBy(() -> preview("second")).hasMessageContaining("NOT_FOUND");
    String stale = json.writeValueAsString(Map.of("assignmentId", old, "decision", "rejected", "notes", "Try again please."));
    assertThat(send("second", review, stale).statusCode()).isEqualTo(404);
    assertThat(send("first", review, "{\"decision\":\"approved\"}").statusCode()).isEqualTo(400);
    assign("second");
    String current = assign("first");
    assertThat(current).isNotEqualTo(old);
    assertThat(send("first", review, stale).statusCode()).isEqualTo(404);
    assertThat(assign("second", old).statusCode()).isEqualTo(409);
    assertThat(send("first", review, stale.replace(old, current)).statusCode()).isEqualTo(201);
    assertThat(send("first", review, stale.replace(old, current)).statusCode()).isEqualTo(409);
    assertThat(assign("second", current).statusCode()).isEqualTo(409);
    assertThat(read("lead", ASSIGN).toString()).doesNotContain(request.toString());
    assertThat(read("lead", "/admin/oversight/timeline?memberId=" + prefix + "first").toString())
        .doesNotContain(request.toString(), document.toString(), current, "private-marker");
    assertThat(database.queryForObject("SELECT count(*) FROM notifications WHERE user_id=?", Integer.class, applicant))
        .isOne();
    verify(storage, never()).headObject(any(), any());
  }

  @Test void concurrentSupervisoryChangesHaveOneWinnerAndWithdrawalRemovesAssignments() throws Exception {
    grant(supervisor, "assignment");
    grant(first, "verification");
    grant(second, "verification");
    String old = revision();
    var start = new CyclicBarrier(2);
    try (var workers = Executors.newVirtualThreadPerTaskExecutor()) {
      var calls = List.of("first", "second").stream().map(name -> workers.submit(() -> {
        start.await(5, TimeUnit.SECONDS);
        return assign(name, old).statusCode();
      })).toList();
      assertThat(List.of(calls.get(0).get(10, TimeUnit.SECONDS), calls.get(1).get(10, TimeUnit.SECONDS)))
          .containsExactlyInAnyOrder(200, 409);
    }
    assertThat(database.queryForObject("SELECT count(*) FROM audit_events WHERE actor_user_id=? AND event_type='verification_assigned'",
        Integer.class, supervisor)).isOne();
    UUID assignee = database.queryForObject("SELECT assigned_verifier_user_id FROM verification_requests WHERE id=?", UUID.class, request);
    String name = first.equals(assignee) ? "first" : "second";
    String assigned = revision();
    database.update("DELETE FROM staff_review_grants WHERE user_id=? AND duty='verification'", assignee);
    assertThat(get(name, QUEUE).statusCode()).isEqualTo(403);
    assertThat(revision()).isNotEqualTo(assigned);
    grant(assignee, "verification");
    assertThat(read(name, QUEUE).path("total").asInt()).isZero();
    assign(name);
    grant(assignee, "moderation");
    database.update("UPDATE users SET role='both' WHERE id=?", assignee);
    database.update("UPDATE users SET role=cast(? AS user_role) WHERE id=?", first.equals(assignee) ? "support" : "admin", assignee);
    assertThat(get(name, QUEUE).statusCode()).isEqualTo(403);
    assertThat(read(name, ACCESS).path("moderation").asBoolean()).isFalse();
    assertThat(read("lead", ASSIGN).at("/items/0/assignedVerifier").isNull()).isTrue();
  }

  @org.junit.jupiter.params.ParameterizedTest
  @org.junit.jupiter.params.provider.ValueSource(strings = {"approved", "rejected"})
  @org.junit.jupiter.api.DisplayName("TC-VER-007-B Require confirmation of the assigned video and the current copy")
  void requireConfirmedVideo(String decision) throws Exception {
    grant(supervisor, "assignment");
    grant(first, "verification");
    String current = assign("first");
    database.update("UPDATE media_assets SET kind='video',content_type='video/mp4',review_content_type='video/mp4' WHERE id=?", document);
    when(storage.headObject("source", document.toString())).thenReturn(
        new StorageService.UploadedObject("video/mp4", 3L, "a".repeat(64), "etag"));
    when(storage.matchesReviewCopy(eq(true), any())).thenReturn(true);
    String path = QUEUE + "/" + request + "/review";
    var body = json.createObjectNode().put("assignmentId", current).put("decision", decision)
        .put("notes", "Private feedback");
    assertThat(send("first", path, body.toString()).statusCode()).isEqualTo(409);
    var videos = body.putArray("reviewedVideos");
    var video = videos.addObject().put("mediaId", document.toString()).put("reviewedSha256", "c".repeat(64));
    assertThat(send("first", path, body.toString()).statusCode()).isEqualTo(409);
    video.put("reviewedSha256", "b".repeat(64));
    videos.add(video.deepCopy());
    assertThat(send("first", path, body.toString()).statusCode()).isEqualTo(409);
    assertThat(database.queryForObject("SELECT count(*) FROM notifications WHERE user_id=?", Integer.class, applicant)).isZero();
    videos.remove(1);
    when(storage.matchesReviewCopy(eq(true), any())).thenReturn(false, true);
    assertThat(send("first", path, body.toString()).statusCode()).isEqualTo(409);
    assertThat(send("first", path, body.toString()).statusCode()).isEqualTo(201);
    assertThat(database.queryForObject("SELECT count(*) FROM notifications WHERE user_id=?", Integer.class, applicant)).isOne();
  }

  @Test void screenedFailureCanBeRejectedWithoutOpeningAVideo() throws Exception {
    grant(supervisor, "assignment");
    grant(first, "verification");
    var current = assign("first");
    database.update("UPDATE media_assets SET state='rejected',kind='video',content_type='video/mp4',review_content_type='video/mp4' WHERE id=?", document);
    var body = Map.of("assignmentId", current, "decision", "rejected", "notes", "Upload a new copy");
    assertThat(send("first", QUEUE + "/" + request + "/review", json.writeValueAsString(body)).statusCode()).isEqualTo(201);
    verify(storage, never()).headObject(any(), any());
  }

  @Test void badgeChangesRequireTheirOwnGrantEvenWhenReplaying() throws Exception {
    grant(first, "verification");
    grant(first, "moderation");
    var path = "/admin/oversight/members/" + prefix + "applicant/verify";
    var key = newCommandKey();
    String change = "{\"verified\":true}";
    assertThat(patch("first", path, change, key).statusCode()).isEqualTo(403);
    assertThat(database.queryForObject("SELECT verified FROM users WHERE id=?", Boolean.class, applicant)).isFalse();
    grant(first, "badge");
    assertThat(read("first", ACCESS).path("badge").asBoolean()).isTrue();
    assertThat(patch("first", path, change, key).statusCode()).isEqualTo(200);
    database.update("DELETE FROM staff_review_grants WHERE user_id=? AND duty='badge'", first);
    assertThat(patch("first", path, change, key).statusCode()).isEqualTo(403);
    assertThat(read("first", ACCESS).path("badge").asBoolean()).isFalse();
    assertThat(read("first", ACCESS).path("verification").asBoolean()).isTrue();
  }

  @Test void applicantTimelineDoesNotRevealUploadOrScreeningReferences() throws Exception {
    for (var event : List.of("media_upload_ticket_created", "media_upload_completed", "media_technical_rejected",
        "media_review_preview_issued", "verification_request_created")) {
      database.update("""
          INSERT INTO audit_events(actor_user_id, target_user_id, event_type, metadata)
          VALUES (?,?,?,jsonb_build_object('mediaId',cast(? as text),'verificationRequestId',cast(? as text),
            'purpose','verification_document','private','secret-marker'))
          """, applicant, applicant, event, document, request);
    }
    var timeline = read("lead", "/admin/oversight/timeline?memberId=" + prefix + "applicant").toString();
    assertThat(timeline).contains("media_upload_ticket_created", "media_technical_rejected")
        .doesNotContain(document.toString(), request.toString(), "verification_document", "secret-marker");
  }

  @Test void reassignmentDuringStorageReadBlocksBothTheSignedLinkAndAnApproval() throws Exception {
    grant(supervisor, "assignment");
    grant(first, "verification");
    grant(second, "verification");
    assign("first");
    when(storage.headObject("source", document.toString())).thenReturn(
        new StorageService.UploadedObject("image/png", 3L, "a".repeat(64), "etag"));
    when(storage.matchesReviewCopy(eq(true), any())).thenAnswer(call -> {
      assertThat(TransactionSynchronizationManager.isActualTransactionActive()).isFalse();
      assign("second");
      return true;
    }).thenAnswer(call -> {
      assign("first");
      return true;
    }).thenReturn(true);
    assertThatThrownBy(() -> preview("first")).hasMessageContaining("NOT_FOUND");
    verify(storage, never()).presignedGet(any(), any(), any());
    String decision = json.writeValueAsString(Map.of("assignmentId", revision(), "decision", "approved"));
    assertThat(send("second", QUEUE + "/" + request + "/review", decision).statusCode()).isEqualTo(409);
    assertThat(database.queryForObject("SELECT status::text FROM verification_requests WHERE id=?", String.class, request))
        .isEqualTo("pending");
    assertThat(database.queryForObject("SELECT verified FROM users WHERE id=?", Boolean.class, applicant)).isFalse();
    assertThat(database.queryForObject("SELECT count(*) FROM notifications WHERE user_id=?", Integer.class, applicant))
        .isZero();
    when(storage.presignedGet("private", "review/document", "first"))
        .thenReturn(new StorageService.PresignedGetTicket("signed", "2099-01-01T00:00:00Z"));
    assertThat(preview("first").getMedia().getPreviewUrl()).isEqualTo("signed");
  }
}
