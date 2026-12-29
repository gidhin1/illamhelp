package com.illamhelp.api;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.when;

import com.fasterxml.jackson.databind.JsonNode;
import com.illamhelp.api.auth.MemberOnboarding;
import com.illamhelp.api.media.GrpcAdminMediaService;
import com.illamhelp.api.proto.media.ListModerationQueueRequest;
import com.illamhelp.api.proto.media.ModerationQueuePage;
import com.illamhelp.api.storage.StorageService;
import io.grpc.StatusRuntimeException;
import io.grpc.stub.StreamObserver;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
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
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.transaction.support.TransactionSynchronizationManager;

@EnabledIfEnvironmentVariable(named = "PEOPLE_TEST_DB_PORT", matches = "[0-9]+")
class StaffPagingHttpTest extends MemberHttpContract {
  private static final String VERIFICATIONS = "/admin/oversight/verifications";
  private static final String TIMELINE = "/admin/oversight/timeline?memberId=";
  private final UUID staff = UUID.randomUUID(), other = UUID.randomUUID(), owner = UUID.randomUUID();
  private final String group = "queue" + UUID.randomUUID().toString().substring(0, 8);
  @Autowired JwtDecoder decoder;
  @Autowired GrpcAdminMediaService moderation;
  @MockitoBean StorageService storage;

  @BeforeEach void setup() {
    staffToken(staff, "first");
    staffToken(other, "second");
    member(owner, group, "Test");
    database.update("UPDATE profiles SET last_name='Member' WHERE user_id=?", owner);
    identity(owner, "illamhelp-member-web");
  }

  private void staffToken(UUID id, String name) {
    member(id, group + name, "Reviewer");
    database.update("UPDATE users SET role='support' WHERE id=?", id);
    grantReview(id, "verification", "moderation");
    var jwt = Jwt.withTokenValue(name).header("alg", "test").subject(id.toString())
        .claim("email", "verified@example.test").claim("email_verified", true)
        .claim("typ", "Bearer").claim("azp", MemberOnboarding.STAFF_CLIENT).audience(List.of("illamhelp-api"))
        .claim("resource_access", Map.of("illamhelp-api", Map.of("roles", List.of("support")))).build();
    when(decoder.decode(name)).thenReturn(jwt);
  }

  @AfterEach void cleanup() {
    database.update("DELETE FROM verification_requests WHERE user_id IN (SELECT id FROM users WHERE username LIKE ?)", group + "%");
    database.update("DELETE FROM notifications WHERE user_id=?", owner);
    database.update("DELETE FROM audit_events WHERE actor_user_id IN (?,?,?) OR target_user_id=?", staff, other, owner, owner);
    database.update("DELETE FROM users WHERE username LIKE ?", group + "%");
  }

  private JsonNode read(String path) throws Exception {
    var reply = get("first", path);
    assertThat(reply.statusCode()).as(reply.body()).isEqualTo(200);
    return json.readTree(reply.body());
  }

  private ModerationQueuePage queue(String token, ListModerationQueueRequest.Builder request) {
    SecurityContextHolder.getContext().setAuthentication(new JwtAuthenticationToken(decoder.decode(token)));
    try {
      var result = new CompletableFuture<ModerationQueuePage>();
      moderation.listModerationQueue(request.build(), new StreamObserver<>() {
        public void onNext(ModerationQueuePage value) { result.complete(value); }
        public void onCompleted() {}
        public void onError(Throwable issue) { result.completeExceptionally(issue); }
      });
      return result.join();
    } finally {
      SecurityContextHolder.clearContext();
    }
  }

  @Test void humanQueueExcludesDocumentsAndPagesAcrossTiesWithExactScopedCounts() {
    database.update("""
        WITH added AS (
          INSERT INTO media_assets(owner_user_id, profile_user_id, purpose, kind, bucket_name, object_key,
                                   content_type, file_size_bytes, checksum_sha256, state)
          SELECT ?, ?, CASE WHEN i=102 THEN 'verification_document' ELSE 'profile' END::media_purpose,
                 'image', 'fixtures', gen_random_uuid()::text, 'image/png', 100, 'fixture', 'human_review_pending'
          FROM generate_series(1, 104) i RETURNING id
        )
        INSERT INTO moderation_jobs(media_asset_id,stage,status)
        SELECT id, 'human_review', 'pending' FROM added
        """, owner, owner);
    database.update("""
        UPDATE moderation_jobs SET status='error', stage='ai_review', reason_code='scanner_unavailable'
        WHERE media_asset_id=(SELECT id FROM media_assets WHERE owner_user_id=? AND purpose='profile' ORDER BY id LIMIT 1)
        """, owner);
    database.update("""
        UPDATE moderation_jobs SET status='approved'
        WHERE media_asset_id=(SELECT id FROM media_assets WHERE owner_user_id=? AND purpose='profile' ORDER BY id DESC LIMIT 1)
        """, owner);
    var request = ListModerationQueueRequest.newBuilder().setLimit(100).setQuery(group).setStatus("pending")
        .setNewestFirst(true);
    var first = queue("first", request);
    assertThat(first.getTotal()).isEqualTo(101);
    assertThat(first.getItemsCount()).isEqualTo(100);
    assertThat(first.getItems(0).getOwnerDisplayName()).isEqualTo("Test Member");
    assertThat(first.getNextCursor()).isNotEmpty();
    var next = queue("first", request.clone().setCursor(first.getNextCursor()));
    assertThat(next.getTotal()).isEqualTo(101);
    assertThat(next.getItemsCount()).isEqualTo(1);
    assertThat(next.getNextCursor()).isEmpty();
    var last = next.getItems(0);
    assertThat(first.getItemsList()).doesNotContain(last);
    assertThat(queue("first", request.clone().setNewestFirst(false)).getItems(0)).isEqualTo(last);
    assertThat(queue("first", request.clone().setQuery(last.getModerationJobId())).getItemsList()).containsExactly(last);
    assertThat(queue("first", request.clone().setStatus("approved")).getTotal()).isEqualTo(1);
    assertThat(queue("first", request.clone().setStatus("error")).getItems(0).getReasonCode()).isEqualTo("scanner_unavailable");
    assertThat(queue("first", request.clone().setPurpose("job")).getTotal()).isZero();
    var continuation = request.clone().setCursor(first.getNextCursor());
    for (var invalid : List.of(continuation.clone().setNewestFirst(false), continuation.clone().setQuery("%"),
        continuation.clone().setStatus("running"), continuation.clone().setPurpose("profile"))) {
      assertThatThrownBy(() -> queue("first", invalid)).hasCauseInstanceOf(StatusRuntimeException.class)
          .hasMessageContaining("INVALID_ARGUMENT");
    }
    assertThatThrownBy(() -> queue("second", continuation)).hasMessageContaining("INVALID_ARGUMENT");
    assertThatThrownBy(() -> queue("illamhelp-member-web", request)).hasMessageContaining("PERMISSION_DENIED");
    database.update("UPDATE users SET role='both' WHERE id=?", staff);
    assertThatThrownBy(() -> queue("first", continuation)).hasMessageContaining("PERMISSION_DENIED");
  }

  @Test void verificationSearchCoversTheEntireQueueAndBindsCursorsToReviewerAndFilters() throws Exception {
    database.update("""
        WITH applicants AS (
          INSERT INTO users(username,role)
          SELECT ? || i, 'both' FROM generate_series(1, 101) i RETURNING id
        )
        INSERT INTO verification_requests(user_id,document_media_ids,document_type,notes,assigned_verifier_user_id)
        SELECT id, ARRAY[gen_random_uuid()], 'utility_bill', 'hiddenNote', ? FROM applicants
        """, group, staff);
    String path = VERIFICATIONS + "?status=pending&limit=100&query=" + group;
    var first = read(path);
    assertThat(first.path("total").asInt()).isEqualTo(101);
    assertThat(first.path("items")).hasSize(100);
    String cursor = first.path("nextCursor").asText();
    var next = read(path + "&cursor=" + cursor);
    assertThat(next.path("nextCursor").isNull()).isTrue();
    assertThat(next.path("items")).hasSize(1);
    assertThat(next.path("total").asInt()).isEqualTo(101);
    var last = next.path("items").get(0);
    assertThat(first.path("items")).doesNotContain(last);
    assertThat(read(path + "&newestFirst=false").path("items").get(0)).isEqualTo(last);
    for (String key : List.of(last.path("documentMediaIds").get(0).asText(), last.path("id").asText(),
        last.path("userId").asText())) {
      var search = read(VERIFICATIONS + "?query=" + key);
      assertThat(search.path("total").asInt()).isEqualTo(1);
      assertThat(search.path("items").get(0)).isEqualTo(last);
    }
    var byType = read(VERIFICATIONS + "?query=utility_bill");
    assertThat(byType.path("total").asInt()).isGreaterThanOrEqualTo(101);
    var byLabel = read(VERIFICATIONS + "?query=Utility%20Bill");
    assertThat(byLabel.path("total")).isEqualTo(byType.path("total"));
    assertThat(byLabel.path("items")).isEqualTo(byType.path("items"));
    assertThat(read(VERIFICATIONS + "?query=pending").path("total").asInt()).isGreaterThanOrEqualTo(101);
    assertThat(read(VERIFICATIONS + "?query=hiddenNote").path("total").asInt()).isZero();
    assertThat(get("first", path + "&newestFirst=false&cursor=" + cursor).statusCode()).isEqualTo(400);
    assertThat(get("first", VERIFICATIONS + "?cursor=" + cursor).statusCode()).isEqualTo(400);
    assertThat(get("first", path + "&cursor=" + cursor + "x").statusCode()).isEqualTo(400);
    assertThat(get("second", path + "&cursor=" + cursor).statusCode()).isEqualTo(400);
    assertThat(get("illamhelp-member-web", path).statusCode()).isEqualTo(403);
    assertThat(get("first", VERIFICATIONS + "?query=" + "x".repeat(101)).statusCode()).isEqualTo(400);
    assertThat(database.queryForList("SELECT metadata::text FROM audit_events WHERE actor_user_id=?", String.class, staff))
        .isNotEmpty().allSatisfy(metadata -> assertThat(metadata).doesNotContain(group, cursor, "hiddenNote"));
  }

  @Test void timelinePagesEachSectionIndependentlyAndAuditsMissingSubjectAndInvalidCursor() throws Exception {
    UUID link = UUID.randomUUID();
    database.update("INSERT INTO connections(id,user_a_id,user_b_id,requested_by_user_id) VALUES (?,?,?,?)",
        link, owner, other, owner);
    database.update("""
        WITH requests AS (
          INSERT INTO pii_access_requests(requester_user_id, owner_user_id, connection_id, requested_fields, purpose,
                                          status, resolved_at)
          SELECT ?, ?, ?, ARRAY['phone'], 'Booking', 'approved', now() FROM generate_series(1,101) RETURNING id
        )
        INSERT INTO pii_consent_grants(access_request_id, owner_user_id, grantee_user_id, connection_id, granted_fields,
                                       status, purpose, revoked_at, revoke_reason)
        SELECT id, ?, ?, ?, ARRAY['phone'], 'revoked', 'Booking', now(), 'Finished' FROM requests
        """, other, owner, link, owner, other, link);
    database.update("""
        INSERT INTO audit_events(actor_user_id, target_user_id, event_type)
        SELECT ?, ?, 'booking_demo' FROM generate_series(1,101)
        """, owner, other);
    String url = TIMELINE + group + "&limit=100";
    var first = read(url);
    assertThat(first.path("member").path("userId").asText()).isEqualTo(owner.toString());
    assertThat(first.path("accessRequests").get(0).path("requestedFields").get(0).asText()).isEqualTo("phone");
    assertThat(first.path("consentGrants").get(0).path("grantedFields").get(0).asText()).isEqualTo("phone");
    assertThat(first.at("/consentGrants/0/status").asText()).isEqualTo("revoked");
    assertThat(first.at("/accessRequests/0").has("purpose")).isFalse();
    assertThat(first.at("/consentGrants/0").has("purpose")).isFalse();
    assertThat(first.at("/consentGrants/0").has("revokeReason")).isFalse();
    assertThat(first.at("/auditEvents/0").has("purpose")).isFalse();
    assertThat(first.at("/auditEvents/0/metadata").isEmpty()).isTrue();
    var sections = List.of("accessRequests", "consentGrants", "auditEvents");
    for (String name : sections) {
      String key = "next" + Character.toUpperCase(name.charAt(0)) + name.substring(1) + "Cursor";
      assertThat(first.path(name)).hasSize(100);
      var next = read(url + "&section=" + name + "&cursor=" + first.path(key).asText());
      assertThat(next.path(name)).hasSize(1);
      assertThat(first.path(name)).doesNotContain(next.path(name).get(0));
      assertThat(next.path(key).isNull()).isTrue();
      for (String otherSection : sections) if (!otherSection.equals(name)) assertThat(next.path(otherSection)).isEmpty();
    }
    String token = first.path("nextAuditEventsCursor").asText();
    assertThat(get("first", url + "&section=accessRequests&cursor=" + token).statusCode()).isEqualTo(400);
    assertThat(get("first", url + "&cursor=" + token).statusCode()).isEqualTo(400);
    assertThat(get("first", TIMELINE + group + "second&section=auditEvents&cursor=" + token).statusCode()).isEqualTo(400);
    assertThat(get("first", TIMELINE + other + "&section=auditEvents&cursor=" + token).statusCode()).isEqualTo(400);
    assertThat(get("second", url + "&section=auditEvents&cursor=" + token).statusCode()).isEqualTo(400);
    database.update("""
        UPDATE pii_consent_grants SET granted_at=now()-interval '2 days', expires_at=now()-interval '1 day'
        WHERE connection_id=?
        """, link);
    assertThat(read(url).at("/consentGrants/0/status").asText()).isEqualTo("expired");
    assertThat(get("first", TIMELINE + "missing" + group).statusCode()).isEqualTo(404);
    assertThat(get("illamhelp-member-web", url).statusCode()).isEqualTo(403);
    assertThat(database.queryForList("SELECT event_type FROM audit_events WHERE actor_user_id=?", String.class, staff))
        .contains("member_timeline_viewed", "member_timeline_denied", "member_timeline_not_found");
  }

  @DisplayName("TC-INT-006-H60 Reject approval after a private review copy changes")
  @Test void approvalChecksEveryPrivateDocumentAndRechecksTheStoredBindingBeforeCommit() throws Exception {
    var request = UUID.randomUUID();
    String endpoint = VERIFICATIONS + "/" + request + "/review";
    database.update("INSERT INTO verification_requests(id,user_id,document_type) VALUES (?,?, 'identity')", request, owner);
    String approve = json.writeValueAsString(java.util.Map.of("decision","approved","assignmentId",assignReview(request,staff)));
    assertThat(send("first", endpoint, approve).statusCode()).isEqualTo(409);
    var first = document(owner, "verification_document");
    for (var wrong : List.of(document(other, "verification_document"), document(owner, "profile"), UUID.randomUUID())) {
      linkDocuments(request, first, wrong);
      assertThat(send("first", endpoint, approve).statusCode()).isEqualTo(409);
    }
    var second = document(owner, "verification_document");
    linkDocuments(request, first, second);
    database.update("UPDATE media_assets SET state='scanning' WHERE id=?", second);
    assertThat(send("first", endpoint, approve).statusCode()).isEqualTo(409);
    database.update("UPDATE media_assets SET state='approved' WHERE id=?", second);
    when(storage.matchesReviewCopy(eq(true), any())).thenReturn(true, false);
    assertThat(send("first", endpoint, approve).statusCode()).isEqualTo(409);
    when(storage.matchesReviewCopy(eq(true), any())).thenAnswer(call -> {
      assertThat(TransactionSynchronizationManager.isActualTransactionActive()).isFalse();
      StorageService.ReviewCopy copy = call.getArgument(1);
      if (copy.key().equals("review/" + second)) {
        database.update("UPDATE media_assets SET review_version='replacement' WHERE id=?", second);
      }
      return true;
    });
    assertThat(send("first", endpoint, approve).statusCode()).isEqualTo(409);
    assertThat(database.queryForObject("SELECT count(*) FROM notifications WHERE user_id=?", Integer.class, owner)).isZero();
    assertThat(database.queryForObject("SELECT status::text FROM verification_requests WHERE id=?", String.class, request))
        .isEqualTo("pending");
    var result = send("first", endpoint, approve);
    assertThat(result.statusCode()).as(result.body()).isEqualTo(201);
    assertThat(send("first", endpoint, approve).statusCode()).isEqualTo(409);
    assertThat(send("second", endpoint, approve).statusCode()).isEqualTo(404);
    assertThat(database.queryForList("SELECT body FROM notifications WHERE user_id=?", String.class, owner))
        .singleElement().asString().contains("documents stay private");
  }

  @DisplayName("TC-INT-006-H60 TC-VER-008-A TC-REL-004-A Concurrent staff decisions and recovery after loss of access")
  @ParameterizedTest @CsvSource({"pending,approved,approved", "under_review,rejected,rejected",
      "pending,approved,rejected", "under_review,rejected,approved"})
  void concurrentReviewersProduceOnePrivateVerificationAlert(String status, String first, String second) throws Exception {
    UUID request = UUID.randomUUID(), document = document(owner, "verification_document");
    boolean previouslyVerified = first.equals("rejected") && first.equals(second);
    if (previouslyVerified) database.update("UPDATE users SET verified=true WHERE id=?", owner);
    database.update("""
        INSERT INTO verification_requests(id,user_id,document_type,document_media_ids,status,notes)
        VALUES (?,?,'identity',ARRAY[?],cast(? AS verification_status),'private submission context')
        """, request, owner, document, status);
    String endpoint = VERIFICATIONS + "/" + request + "/review";
    String body = "{\"assignmentId\":\"" + assignReview(request,staff) + "\",\"decision\":\"%s\",\"notes\":\"private review context\"}";
    assertThat(send("second", endpoint, body.formatted(second)).statusCode()).isEqualTo(404);
    assertThat(json.readTree(get("second", VERIFICATIONS + "?query=" + request).body()).path("total").asInt()).isZero();
    String decision;
    UUID reviewer;
    var gate = new CyclicBarrier(2);
    try (var pool = Executors.newVirtualThreadPerTaskExecutor()) {
      var attempts = List.of("first", "second").stream().map(actor -> pool.submit(() -> {
        gate.await(5, TimeUnit.SECONDS);
        return send("first", endpoint, body.formatted(actor.equals("first") ? first : second)).statusCode();
      })).toList();
      var left = attempts.getFirst().get(10, TimeUnit.SECONDS);
      var right = attempts.getLast().get(10, TimeUnit.SECONDS);
      assertThat(List.of(left, right)).containsExactlyInAnyOrder(201, 409);
      decision = left == 201 ? first : second;
      reviewer = staff;
    }
    // Discard both response bodies. Reconcile from the queue before attempting any further action.
    String lookup = VERIFICATIONS + "?query=" + request;
    var saved = read(lookup).path("items").get(0);
    assertThat(saved.path("id").asText()).isEqualTo(request.toString());
    assertThat(saved.path("status").asText()).isEqualTo(decision);
    assertThat(saved.path("reviewerUserId").asText()).isEqualTo(reviewer.toString());
    assertThat(saved.path("reviewedAt").asText()).isNotBlank().isNotEqualTo("null");
    assertThat(database.queryForObject("SELECT verified FROM users WHERE id=?", Boolean.class, owner))
        .isEqualTo(previouslyVerified || "approved".equals(decision));
    database.update("UPDATE users SET role='both' WHERE id=?", staff);
    var denied = get("first", lookup);
    assertThat(denied.statusCode()).isEqualTo(403);
    assertThat(denied.body()).doesNotContain(document.toString(), "private review context", "private submission context");
    assertThat(send("first", endpoint, body.formatted(first)).statusCode()).isEqualTo(403);
    assertThat(database.queryForList("""
        SELECT event_type FROM audit_events WHERE target_user_id=?
          AND event_type IN ('verification_request_approved','verification_request_rejected')
          AND metadata->>'verificationRequestId'=?
        """, String.class, owner, request.toString())).containsExactly("verification_request_" + decision);
    var response = get("illamhelp-member-web", "/notifications");
    assertThat(response.statusCode()).isEqualTo(200);
    assertThat(response.body()).doesNotContain("private submission context", "private review context",
        document.toString(), "review/", staff.toString(), other.toString());
    var items = json.readTree(response.body()).get("items");
    assertThat(items.size()).isOne();
    var notice = items.get(0);
    assertThat(notice.get("type").asText()).isEqualTo("verification_" + decision);
    assertThat(notice.get("data")).isEqualTo(json.createObjectNode()
        .put("verificationRequestId", request.toString()).put("decision", decision));
    assertThat(database.queryForList("SELECT user_id FROM notifications WHERE data->>'verificationRequestId'=?",
        UUID.class, request.toString())).containsExactly(owner);
  }

  private UUID document(UUID member, String purpose) {
    UUID id = UUID.randomUUID();
    database.update("""
        INSERT INTO media_assets(id, owner_user_id, profile_user_id, purpose, kind, bucket_name, object_key, content_type,
          file_size_bytes, checksum_sha256, completion_etag, screened_etag, screened_sha256, review_bucket, review_key,
          review_version, review_sha256, review_content_type, review_size_bytes, state)
        VALUES(?, ?, ?, cast(? as media_purpose), 'image', 'source', ?, 'image/png', 64, repeat('a',64),
          'tag', 'tag', repeat('a',64), 'private', ?, 'first', repeat('b',64), 'image/jpeg', 32, 'approved')
        """, id, member, member, purpose, id.toString(), "review/" + id);
    when(storage.headObject("source", id.toString()))
        .thenReturn(new StorageService.UploadedObject("image/png", 64L, "a".repeat(64), "tag"));
    when(storage.matchesReviewCopy(eq(true), any())).thenReturn(true);
    return id;
  }

  private void linkDocuments(UUID request, UUID first, UUID second) {
    database.update("UPDATE verification_requests SET document_media_ids=ARRAY[?,?] WHERE id=?", first, second, request);
  }
}
