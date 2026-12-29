package com.illamhelp.api;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.when;
import static org.mockito.Mockito.doThrow;

import com.illamhelp.api.auth.MemberOnboarding;
import com.illamhelp.api.media.MediaService;
import com.illamhelp.api.notifications.NotificationService;
import com.illamhelp.api.profiles.ProfilesService;
import com.illamhelp.api.common.AuthenticatedUser;
import com.illamhelp.api.common.CurrentUser;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import org.springframework.boot.test.web.server.LocalServerPort;
import com.illamhelp.api.media.MediaModerationService;
import java.util.List;
import java.util.Map;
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
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.annotation.Import;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.web.client.RestClient;

@Import(VerificationHttpProbe.class)
@org.springframework.test.context.TestPropertySource(properties={"illamhelp.minio-access-key=audit-fixture","illamhelp.minio-secret-key=local-audit-fixture"})
@EnabledIfEnvironmentVariable(named = "PEOPLE_TEST_DB_PORT", matches = "[0-9]+")
class StaffAuditHttpTest extends MemberHttpContract {
  private final UUID staff = UUID.randomUUID(), owner = UUID.randomUUID(), media = UUID.randomUUID();
  private final String handle = "owner_" + owner.toString().substring(0, 8);
  private final String notes = "Private fixture contact and reviewer notes";
  @Autowired MediaModerationService moderation;
  @Autowired JwtDecoder decoder;
  @Autowired MediaService memberMedia;
  @LocalServerPort int port;
  @MockitoSpyBean NotificationService notifications;
  @MockitoSpyBean
  com.illamhelp.api.audit.AuditService audit;
  @org.springframework.test.context.bean.override.mockito.MockitoBean
  com.illamhelp.api.storage.StorageService storage;
  private AuthenticatedUser staffUser;
  private static final String API_CLIENT = "audit-test-api";

  @DynamicPropertySource static void customClient(DynamicPropertyRegistry props) {
    props.add("illamhelp.keycloak-client-id", () -> API_CLIENT);
  }

  @BeforeEach void setup() {
    member(staff, "staff_" + staff.toString().substring(0, 8), "Staff");
    member(owner, handle, "Member");
    database.update("UPDATE users SET role='support' WHERE id=?", staff);
    grantReview(staff, "verification", "moderation", "badge");
    staffUser = CurrentUser.fromJwt(staffToken("staff", MemberOnboarding.STAFF_CLIENT, API_CLIENT, "support"), API_CLIENT);
    identity(owner, "illamhelp-member-web");
  }

  private Jwt staffToken(String token, String client, String resource, String role) {
    Jwt jwt = Jwt.withTokenValue(token).header("alg", "test").subject(staff.toString())
        .claim("email", "verified@example.test").claim("email_verified", true)
        .claim("typ", "Bearer").claim("azp", client).audience(List.of(API_CLIENT))
        .claim("resource_access", Map.of(resource, Map.of("roles", List.of(role)))).build();
    when(decoder.decode(token)).thenReturn(jwt);
    return jwt;
  }

  @DisplayName("TC-INT-006-H68 Staff credentials grant no member safety authority")
  @Test void memberSafetyIsSeparateFromStaffAccess() throws Exception {
    String body = json.writeValueAsString(Map.of("subjectType", "member", "subjectId", handle, "reason", "other"));
    var created = send("illamhelp-member-web", "/safety/reports", body);
    assertThat(created.statusCode()).isEqualTo(201);
    String id = json.readTree(created.body()).get("id").asText();
    assertThat(get("staff", "/safety/reports").statusCode()).isEqualTo(403);
    assertThat(get("staff", "/safety/reports/" + id).statusCode()).isEqualTo(403);
    assertThat(send("staff", "/safety/reports", body).statusCode()).isEqualTo(403);
    assertThat(send("staff", "/people/block", json.writeValueAsString(Map.of("targetUserId", handle))).statusCode())
        .isEqualTo(403);
  }

  @AfterEach void cleanup() {
    database.update("DELETE FROM verification_requests WHERE user_id=?", owner);
    database.update("DELETE FROM notifications WHERE user_id=?", owner);
    database.update("DELETE FROM audit_events WHERE actor_user_id IN (?,?)", staff, owner);
    database.update("DELETE FROM users WHERE id IN (?,?)", staff, owner);
  }

  @Test
  @DisplayName("TC-OPS-008-A Metrics require a staff client and the current role on every read")
  void metricsRequireAnActiveStaffSession() throws Exception {
    staffToken("wrong-client", "illamhelp-member-web", API_CLIENT, "support");
    staffToken("wrong-resource", MemberOnboarding.STAFF_CLIENT, "illamhelp-api", "support");
    staffToken("moderator", MemberOnboarding.STAFF_CLIENT, API_CLIENT, "moderator");
    staffToken("operator", MemberOnboarding.STAFF_CLIENT, API_CLIENT, "admin");
    try (var client = HttpClient.newHttpClient()) {
      assertMetricAccess(client, null, 401);
      for (String token : List.of("illamhelp-member-web", "wrong-client", "wrong-resource", "moderator", "operator")) {
        assertMetricAccess(client, token, 403);
      }
      assertMetricAccess(client, "staff", 200);
      database.update("UPDATE users SET role='admin' WHERE id=?", staff);
      assertMetricAccess(client, "staff", 403);
      assertMetricAccess(client, "operator", 200);
      database.update("UPDATE users SET role='both' WHERE id=?", staff);
      assertMetricAccess(client, "operator", 403);
      database.update("UPDATE users SET role='support' WHERE id=?", staff);
      assertMetricAccess(client, "staff", 200);
      database.update("INSERT INTO account_deletions(subject_hash,user_id) VALUES(encode(digest(?::text,'sha256'),'hex'),?)",
          staff, staff);
      try {
        assertMetricAccess(client, "staff", 403);
      } finally {
        database.update("DELETE FROM account_deletions WHERE user_id=?", staff);
      }
    }
  }

  private void assertMetricAccess(HttpClient client, String token, int expected) throws Exception {
    String name = "illamhelp.admission.available";
    for (String suffix : List.of("", "/" + name)) {
      var reply = metric(client, token, suffix, expected);
      if (expected == 200) {
        var payload = json.readTree(reply);
        if (suffix.isEmpty()) assertThat(json.treeToValue(payload.path("names"), String[].class)).contains(name);
        else {
          assertThat(payload.path("name").asText()).isEqualTo(name);
          assertThat(payload.at("/measurements/0/value").isNumber()).isTrue();
        }
      }
    }
  }

  private String metric(HttpClient client, String token, String suffix, int expected) throws Exception {
    var request = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + "/actuator/metrics" + suffix))
        .timeout(Duration.ofSeconds(10));
    if (token != null) request.header("Authorization", "Bearer " + token);
    var reply = client.send(request.build(), HttpResponse.BodyHandlers.ofString());
    assertThat(reply.statusCode()).as("metrics%s", suffix).isEqualTo(expected);
    assertThat(reply.headers().firstValue("Cache-Control").orElse("")).contains("no-store");
    assertThat(reply.body()).doesNotContain(staff.toString(), owner.toString(), handle, notes);
    if (expected != 200) {
      assertThat(reply.body()).doesNotContain("illamhelp.", "\"names\"", "\"measurements\"", "\"availableTags\"");
    }
    return reply.body();
  }

  @Test
  @DisplayName("TC-OPS-008-A Quota measurements expose bounded dimensions without a member identifier")
  void quotaMeasurementsAreRestrictedAndAggregate() throws Exception {
    assertThat(get("illamhelp-member-web", "/jobs/discover").statusCode()).isEqualTo(200);
    String path = "/illamhelp.quota.decisions?tag=group:search-read&tag=store:local&tag=outcome:allowed";
    try (var client = HttpClient.newHttpClient()) {
      var details = json.readTree(metric(client, "staff", "/illamhelp.quota.decisions", 200));
      var dimensions = new java.util.ArrayList<String>();
      details.path("availableTags").forEach(tag -> dimensions.add(tag.path("tag").asText()));
      assertThat(dimensions).containsExactlyInAnyOrder("group", "store", "outcome");
      var counts = json.readTree(metric(client, "staff", path, 200));
      assertThat(counts.at("/measurements/0/value").asDouble()).isGreaterThanOrEqualTo(1);
      metric(client, null, path, 401);
      metric(client, "illamhelp-member-web", path, 403);
      database.update("UPDATE users SET role='both' WHERE id=?", staff);
      metric(client, "staff", path, 403);
    }
  }

  private HttpResponse<String> changeBadge(String token, String username) throws Exception {
    return patch(token, "/admin/oversight/members/" + username + "/verify", "{\"verified\":true}", newCommandKey());
  }

  @Test
  @DisplayName("TC-ADM-001-A Staff roles must belong to the configured API client")
  void ignoresStaffRoleFromAnotherClient() throws Exception {
    staffToken("other", MemberOnboarding.STAFF_CLIENT, "illamhelp-api", "support");
    assertThat(changeBadge("other", handle).statusCode()).isEqualTo(403);
    assertThat(database.queryForObject("SELECT verified FROM users WHERE id=?", Boolean.class, owner)).isFalse();
    assertThat(changeBadge("staff", handle).statusCode()).isEqualTo(200);
  }

  @Test
  @DisplayName("TC-REL-004-A Identical staff badge writes with lost replies preserve a single change")
  void recoverBadgeFromProfileAndAudit() throws Exception {
    String path = "/admin/oversight/members/" + handle + "/verify";
    String timeline = "/admin/oversight/timeline?memberId=" + handle;
    String command = newCommandKey();
    var gate = new CyclicBarrier(2);
    Callable<Void> attempt = () -> {
      gate.await(5, TimeUnit.SECONDS);
      losePatchReply("staff", path, "{\"verified\":true}", command, 200);
      return null;
    };
    try (var pool = Executors.newVirtualThreadPerTaskExecutor()) {
      var first = pool.submit(attempt);
      var second = pool.submit(attempt);
      first.get(25, TimeUnit.SECONDS);
      second.get(25, TimeUnit.SECONDS);
    }
    database.update("UPDATE users SET role='both' WHERE id=?", staff);
    assertThat(get("staff", timeline).statusCode()).isEqualTo(403);
    assertThat(changeBadge("staff", handle).statusCode()).isEqualTo(403);
    assertThat(patch("staff", path, "{\"verified\":true}", command).statusCode()).isEqualTo(403);
    database.update("UPDATE users SET role='support' WHERE id=?", staff);
    grantReview(staff, "verification", "moderation", "badge");
    var history = get("staff", timeline);
    assertThat(history.statusCode()).isEqualTo(200);
    var saved = json.readTree(history.body());
    assertThat(saved.at("/member/userId").asText()).isEqualTo(owner.toString());
    assertThat(saved.at("/auditEvents/0/eventType").asText()).isEqualTo("member_verification_changed");
    assertThat(saved.at("/auditEvents/0/metadata/verified").asBoolean()).isTrue();
    var profile = get("staff", "/profiles/" + handle);
    assertThat(profile.statusCode()).isEqualTo(200);
    assertThat(json.readTree(profile.body()).path("verified").asBoolean()).isTrue();
    var repeated = patch("staff", path, "{\"verified\":true}", command);
    assertThat(repeated.statusCode()).isEqualTo(200);
    assertThat(json.readTree(repeated.body())).isEqualTo(json.createObjectNode().put("verified", true));
    assertThat(changeBadge("staff", handle).statusCode()).isEqualTo(200);
    assertThat(json.readTree(get("staff", timeline).body()).at("/member/updatedAt"))
        .isEqualTo(saved.at("/member/updatedAt"));
    assertThat(database.queryForObject("SELECT verified FROM users WHERE id=?", Boolean.class, owner)).isTrue();
    assertThat(database.queryForObject("""
        SELECT count(*) FROM audit_events WHERE actor_user_id=? AND target_user_id=?
          AND event_type='member_verification_changed'
        """, Integer.class, staff, owner)).isOne();
  }

  @Test
  @DisplayName("TC-VER-008-B A superseded badge command never overrides a subsequent decision")
  void badgeRetryIsBoundToTheOriginalMemberAndSetting() throws Exception {
    String path = "/admin/oversight/members/" + handle + "/verify";
    String grant = "{\"verified\":true}";
    String remove = "{\"verified\":false}";
    String command = newCommandKey();
    assertThat(patch("staff", path, grant).statusCode()).isEqualTo(400);
    assertThat(patch("staff", path, grant, "bad-key").statusCode()).isEqualTo(400);
    assertThat(patch("staff", path, grant, "1000000000." + UUID.randomUUID()).statusCode()).isEqualTo(409);
    losePatchReply("staff", path, grant, command, 200);
    var changed = patch("staff", path, remove, command);
    assertThat(changed.statusCode()).isEqualTo(409);
    assertThat(json.readTree(changed.body()).path("code").asText()).isEqualTo("COMMAND_KEY_CONFLICT");
    assertThat(patch("staff", path, remove, newCommandKey()).statusCode()).isEqualTo(200);
    var stale = patch("staff", path, grant, command);
    assertThat(stale.statusCode()).isEqualTo(409);
    assertThat(json.readTree(stale.body()).path("code").asText()).isEqualTo("COMMAND_SUPERSEDED");
    assertThat(database.queryForObject("SELECT verified FROM users WHERE id=?", Boolean.class, owner)).isFalse();
    assertThat(database.queryForObject("""
        SELECT count(*) FROM audit_events WHERE actor_user_id=? AND target_user_id=? AND event_type='member_verification_changed'
        """, Integer.class, staff, owner)).isEqualTo(2);

    // A public handle may later belong to a different account.
    UUID replacement = UUID.randomUUID();
    database.update("UPDATE users SET username=? WHERE id=?", handle + "_old", owner);
    member(replacement, handle, "Replacement");
    try {
      var reused = patch("staff", path, grant, command);
      assertThat(reused.statusCode()).isEqualTo(409);
      assertThat(json.readTree(reused.body()).path("code").asText()).isEqualTo("COMMAND_KEY_CONFLICT");
      assertThat(database.queryForObject("SELECT verified FROM users WHERE id=?", Boolean.class, replacement)).isFalse();
    } finally {
      database.update("DELETE FROM users WHERE id=?", replacement);
    }
  }

  @Test
  @DisplayName("TC-REL-004-A A lost verification decision is recoverable only by current staff")
  void recoverVerificationDecisionWithoutRepeatingIt() throws Exception {
    UUID review = UUID.randomUUID();
    database.update("INSERT INTO verification_requests(id,user_id,document_type) VALUES (?,?,'identity')", review, owner);
    String queue = "/admin/oversight/verifications";
    String lookup = queue + "?query=" + review;
    String path = queue + "/" + review + "/review";
    String assignment = assignReview(review, staff);
    String body = json.writeValueAsString(Map.of("decision", "rejected", "notes", notes, "assignmentId", assignment));
    loseReply("staff", path, body, null, 201);
    var page = get("staff", lookup);
    assertThat(page.statusCode()).isEqualTo(200);
    var saved = json.readTree(page.body()).at("/items/0");
    assertThat(saved.path("id").asText()).isEqualTo(review.toString());
    assertThat(saved.path("status").asText()).isEqualTo("rejected");
    assertThat(saved.path("reviewerUserId").asText()).isEqualTo(staff.toString());
    assertThat(saved.path("reviewerNotes").asText()).isEqualTo(notes);
    assertThat(send("staff", path, body, null).statusCode()).isEqualTo(409);
    assertThat(send("staff", path, json.writeValueAsString(Map.of("decision", "approved", "assignmentId", assignment)), null).statusCode()).isEqualTo(409);
    assertThat(json.readTree(get("staff", lookup).body()).at("/items/0")).isEqualTo(saved);
    database.update("UPDATE users SET role='both' WHERE id=?", staff);
    var denied = get("staff", lookup);
    assertThat(denied.statusCode()).isEqualTo(403);
    assertThat(denied.body()).doesNotContain(notes, owner.toString());
    assertThat(send("staff", path, body, null).statusCode()).isEqualTo(403);
    database.update("UPDATE users SET role='support' WHERE id=?", staff);
    grantReview(staff, "verification", "moderation", "badge");
    assertThat(json.readTree(get("staff", lookup).body()).path("items")).isEmpty();
    assertThat(send("staff", path, body, null).statusCode()).isEqualTo(404);
    assertThat(database.queryForList("SELECT type FROM notifications WHERE user_id=?", String.class, owner))
        .containsExactly("verification_rejected");
    assertThat(database.queryForObject("""
        SELECT count(*) FROM audit_events WHERE actor_user_id=? AND target_user_id=?
          AND event_type='verification_request_rejected'
        """, Integer.class, staff, owner)).isOne();
  }

  @DisplayName("TC-VER-007-A Rejection requires a trimmed explanation with no partial decision or notice on error")
  @ParameterizedTest
  @CsvSource({"pending,8", "under_review,1000"})
  void feedbackBoundaries(String status, int length) throws Exception {
    UUID id = UUID.randomUUID();
    database.update("""
        INSERT INTO verification_requests(id,user_id,document_type,status)
        VALUES (?,?,'identity',?::verification_status)
        """, id, owner, status);
    String path = "/admin/oversight/verifications/" + id + "/review";
    String member = "illamhelp-member-web";
    String assignment = assignReview(id, staff);
    var malformed = send("staff", "/admin/oversight/verifications/bad-id/review",
        "{\"decision\":\"rejected\",\"notes\":\"Retry ID\"}", null);
    assertThat(malformed.statusCode()).isEqualTo(400);
    for (String payload : List.of(
        "{\"decision\":\"rejected\"}",
        "{\"decision\":\"rejected\",\"notes\":null}",
        "{\"decision\":\"rejected\",\"notes\":\"        \"}",
        "{\"decision\":\"rejected\",\"notes\":\"Retry ID\\u0000\"}",
        "{\"decision\":\"rejected\",\"notes\":\"Retry ID\\ud800\"}",
        json.writeValueAsString(Map.of("decision", "rejected", "notes", "\t \uFEFF1234567\u00a0\n")),
        json.writeValueAsString(Map.of("decision", "rejected", "notes", "x".repeat(1001))))) {
      var reply = send("staff", path, payload.replace("{", "{\"assignmentId\":\"" + assignment + "\","), null);
      assertThat(reply.statusCode()).isEqualTo(400);
      assertThat(reply.body()).doesNotContain("1234567");
    }
    assertThat(database.queryForObject("""
        SELECT status::text FROM verification_requests WHERE id=? AND reviewed_at IS NULL AND reviewer_notes IS NULL
        """, String.class, id)).isEqualTo(status);
    assertThat(database.queryForObject("SELECT count(*) FROM notifications WHERE user_id=?", Integer.class, owner)).isZero();
    String note = length == 8 ? "Retry ID" : "x".repeat(length);
    String input = length == 8 ? "\u00a0" + note + "\uFEFF " : note;
    String decision = json.writeValueAsString(Map.of("decision", "rejected", "notes", input, "assignmentId", assignment));
    assertThat(send("staff", path, decision, null).statusCode()).isEqualTo(201);
    assertThat(send("staff", path, decision, null).statusCode()).isEqualTo(409);
    var saved = get(member, "/profiles/me/verification");
    assertThat(saved.statusCode()).isEqualTo(200);
    assertThat(json.readTree(saved.body()).path("reviewerNotes").asText()).isEqualTo(note);
    assertThat(database.queryForList("SELECT type FROM notifications WHERE user_id=?", String.class, owner))
        .containsExactly("verification_rejected");
  }

  @Test void badgeReceiptContainsNoProfileAndTargetsOnlyThePublicName(
      @Autowired ProfilesService profiles) throws Exception {
    profiles.updateOwnProfile(owner.toString(), new ProfilesService.UpdateProfileRequest(
        null, null, null, null, null, "private@example.test", "+910000000001", "+910000000002", "Private fixture lane",
        profiles.getOwnProfile(owner.toString()).editToken(), null, null));
    String username = staff.toString();
    database.update("UPDATE users SET username=? WHERE id=?", username, owner);
    assertThat(changeBadge("illamhelp-member-web", username).statusCode()).isEqualTo(403);
    assertThat(changeBadge("staff", owner.toString()).statusCode()).isEqualTo(404);
    assertThat(get("staff", "/admin/oversight/timeline?memberId=" + owner).statusCode()).isEqualTo(200);
    var timeline = get("staff", "/admin/oversight/timeline?memberId=" + username);
    assertThat(timeline.statusCode()).isEqualTo(200);
    assertThat(json.readTree(timeline.body()).at("/member/userId").asText()).isEqualTo(owner.toString());
    var response = changeBadge("staff", username);
    assertThat(response.statusCode()).isEqualTo(200);
    assertThat(json.readTree(response.body())).isEqualTo(json.createObjectNode().put("verified", true));
    assertThat(database.queryForObject("SELECT verified FROM users WHERE id=?", Boolean.class, owner)).isTrue();
    assertThat(database.queryForObject("SELECT verified FROM users WHERE id=?", Boolean.class, staff)).isFalse();
    assertThat(database.queryForObject("""
        SELECT count(*) FROM audit_events WHERE actor_user_id=? AND target_user_id=?
          AND event_type='member_verification_changed'
        """, Integer.class, staff, owner)).isOne();
  }

  @Test void manualBadgeChangeRequiresAnExistingMemberProfile() throws Exception {
    for (String role : List.of("admin", "support")) {
      database.update("UPDATE users SET role=cast(? as user_role) WHERE id=?", role, owner);
      assertThat(changeBadge("staff", handle).statusCode()).as(role).isEqualTo(404);
    }
    database.update("UPDATE users SET role='both' WHERE id=?", owner);
    database.update("DELETE FROM profiles WHERE user_id=?", owner);
    assertThat(changeBadge("staff", handle).statusCode()).isEqualTo(404);
    assertThat(database.queryForObject("SELECT verified FROM users WHERE id=?", Boolean.class, owner)).isFalse();
    assertThat(database.queryForObject("""
        SELECT count(*) FROM audit_events WHERE actor_user_id=? AND target_user_id=?
          AND event_type='member_verification_changed'
        """, Integer.class, staff, owner)).isZero();
  }

  @Test void manualBadgeChangeRollsBackWhenItsAuditCannotBeWritten() throws Exception {
    doThrow(new IllegalStateException("fixture")).when(audit).logEvent(staff.toString(), owner.toString(),
        "member_verification_changed", null, Map.of("verified", true));
    assertThat(changeBadge("staff", handle).statusCode()).isEqualTo(500);
    assertThat(database.queryForObject("SELECT verified FROM users WHERE id=?", Boolean.class, owner)).isFalse();
    assertThat(database.queryForObject("SELECT count(*) FROM command_receipts WHERE actor_id=?", Integer.class, staff)).isZero();
  }

  private void pendingReviewPhoto() {
    database.update("""
        INSERT INTO media_assets(id,owner_user_id,profile_user_id,purpose,kind,bucket_name,object_key,content_type,
          file_size_bytes,checksum_sha256,state,completion_etag,screened_etag,screened_sha256,review_bucket,review_key,
          review_version,review_sha256,review_content_type,review_size_bytes)
        VALUES (?,?,?,'profile','image','illamhelp-quarantine','original','image/png',3,repeat('a',64),
          'human_review_pending','etag','etag',repeat('a',64),'approved','review/photo','first',repeat('b',64),'image/jpeg',3)
        """, media, owner, owner);
    database.update("INSERT INTO moderation_jobs(media_asset_id,stage,status) VALUES (?,'human_review','pending')", media);
    when(storage.headObject("illamhelp-quarantine","original")).thenAnswer(call -> {
      assertThat(org.springframework.transaction.support.TransactionSynchronizationManager.isActualTransactionActive()).isFalse();
      return new com.illamhelp.api.storage.StorageService.UploadedObject("image/png",3L,"a".repeat(64),"etag");
    });
  }

  private UUID pendingDocumentRequest() {
    pendingReviewPhoto();
    database.update("DELETE FROM moderation_jobs WHERE media_asset_id=?", media);
    database.update("UPDATE media_assets SET purpose='verification_document', state='approved' WHERE id=?", media);
    UUID request = UUID.randomUUID();
    database.update("""
        INSERT INTO verification_requests(id,user_id,document_media_ids,document_type) VALUES (?,?,ARRAY[?]::uuid[],'identity')
        """, request, owner, media);
    return request;
  }

  @Test
  @DisplayName("TC-ANA-004-A TC-DAT-005-B Verification commits once without optional outbound HTTP")
  void approvalWhileCollectorStalls(@Autowired VerificationHttpProbe probe,
      @Autowired RestClient.Builder builder) throws Exception {
    UUID request = pendingDocumentRequest();
    String path = "/admin/oversight/verifications/" + request + "/review";
    String approval = json.writeValueAsString(Map.of("decision", "approved", "assignmentId", assignReview(request, staff)));
    // Fail after the notice is inserted, so all four database effects must roll back.
    doAnswer(call -> {
      call.callRealMethod();
      throw new IllegalStateException("Interrupted verification transaction");
    }).doCallRealMethod().when(notifications).create(
        org.mockito.ArgumentMatchers.eq(owner.toString()), org.mockito.ArgumentMatchers.eq("verification_approved"),
        org.mockito.ArgumentMatchers.anyString(), org.mockito.ArgumentMatchers.anyString(), org.mockito.ArgumentMatchers.anyMap());

    // First allow the rollback attempt. Then require both reviewers to have
    // observed the pending document before allowing either to enter the write.
    var proof = new CyclicBarrier(2);
    when(storage.matchesReviewCopy(org.mockito.ArgumentMatchers.eq(true), org.mockito.ArgumentMatchers.any()))
        .thenReturn(true).thenAnswer(call -> {
          proof.await(5, TimeUnit.SECONDS);
          return true;
        });
    probe.withStalledReceiver(builder, () -> {
      assertThat(send("staff", path, approval, null).statusCode()).isEqualTo(500);
      assertApprovalEffects(request, false);
      long start = System.nanoTime();
      Callable<Integer> approve = () -> send("staff", path, approval, null).statusCode();
      try (var pool = Executors.newVirtualThreadPerTaskExecutor()) {
        var first = pool.submit(approve);
        var second = pool.submit(approve);
        assertThat(List.of(first.get(12, TimeUnit.SECONDS), second.get(12, TimeUnit.SECONDS)))
            .containsExactlyInAnyOrder(201, 409);
      }
      long elapsed = System.nanoTime() - start;
      assertThat(send("staff", path, approval, null).statusCode()).isEqualTo(409);
      assertApprovalEffects(request, true);
      System.out.printf("TC-DAT-005-B two overlapping approvals completed in %.3fs%n", elapsed / 1e9);
    });
  }

  private void assertApprovalEffects(UUID request, boolean approved) {
    assertThat(database.queryForObject("SELECT status::text FROM verification_requests WHERE id=?", String.class, request))
        .isEqualTo(approved ? "approved" : "pending");
    assertThat(database.queryForObject("SELECT verified FROM users WHERE id=?", Boolean.class, owner)).isEqualTo(approved);
    assertThat(database.queryForList("SELECT type::text FROM notifications WHERE user_id=?", String.class, owner))
        .isEqualTo(approved ? List.of("verification_approved") : List.of());
    assertThat(database.queryForList("""
        SELECT metadata->>'verificationRequestId' FROM audit_events WHERE actor_user_id=? AND target_user_id=?
          AND event_type='verification_request_approved'
        """, String.class, staff, owner)).isEqualTo(approved ? List.of(request.toString()) : List.of());
    assertThat(database.queryForObject("""
        SELECT count(*) FROM internal_event_outbox WHERE actor_user_id IN (?,?)
          OR payload_json->>'verificationRequestId'=?
        """, Integer.class, staff, owner, request.toString())).isZero();
  }

  @Test
  @DisplayName("TC-VER-008-A A staff role change during evidence reads prevents approval and all side effects")
  void recheckStaffBeforeApprovingDocuments() throws Exception {
    UUID request = pendingDocumentRequest();
    when(storage.matchesReviewCopy(org.mockito.ArgumentMatchers.eq(true),org.mockito.ArgumentMatchers.any()))
        .thenAnswer(call -> {
          assertThat(org.springframework.transaction.support.TransactionSynchronizationManager.isActualTransactionActive()).isFalse();
          // A different staff role still requires signing back in.
          database.update("UPDATE users SET role='admin' WHERE id=?", staff);
          return true;
        }).thenReturn(true);
    String path = "/admin/oversight/verifications/" + request + "/review";
    String approval = json.writeValueAsString(Map.of("decision", "approved", "assignmentId", assignReview(request, staff)));
    assertThat(send("staff", path, approval, null).statusCode()).isEqualTo(403);
    assertThat(database.queryForObject("SELECT status::text FROM verification_requests WHERE id=?", String.class, request))
        .isEqualTo("pending");
    assertThat(database.queryForObject("SELECT verified FROM users WHERE id=?", Boolean.class, owner)).isFalse();
    assertThat(database.queryForObject("SELECT count(*) FROM notifications WHERE user_id=?", Integer.class, owner)).isZero();
    assertThat(database.queryForObject("SELECT count(*) FROM audit_events WHERE actor_user_id=? AND event_type='verification_request_approved'",
        Integer.class, staff)).isZero();
    database.update("UPDATE users SET role='support' WHERE id=?", staff);
    grantReview(staff, "verification", "moderation", "badge");
    assertThat(send("staff", path, approval, null).statusCode()).isEqualTo(404);
    String reassigned = json.writeValueAsString(Map.of("decision", "approved", "assignmentId", assignReview(request, staff)));
    assertThat(send("staff", path, reassigned, null).statusCode()).isEqualTo(201);
    assertThat(database.queryForObject("SELECT verified FROM users WHERE id=?", Boolean.class, owner)).isTrue();
  }

  @Test void reviewChecksStorageWithoutHoldingDatabaseTransactionAndDetectsReplacement() {
    pendingReviewPhoto();
    when(storage.matchesReviewCopy(org.mockito.ArgumentMatchers.eq(false),org.mockito.ArgumentMatchers.any()))
        .thenAnswer(call -> {
          database.update("UPDATE users SET role='both' WHERE id=?", staff);
          return true;
        })
        .thenAnswer(call -> {
          assertThat(org.springframework.transaction.support.TransactionSynchronizationManager.isActualTransactionActive()).isFalse();
          // Simulate a concurrent replacement after the last HEAD has read the old object.
          database.update("UPDATE media_assets SET review_version='second' WHERE id=?", media);
          return true;
        }).thenReturn(true);
    var input = new MediaModerationService.ReviewMediaInput("approved", null, null, "b".repeat(64), false);
    assertThatThrownBy(() -> moderation.reviewMedia(staffUser, media.toString(), input))
        .isInstanceOfSatisfying(com.illamhelp.api.common.ApiException.class,
            e -> assertThat(e.status()).isEqualTo(org.springframework.http.HttpStatus.FORBIDDEN));
    assertThat(database.queryForObject("SELECT count(*) FROM audit_events WHERE actor_user_id=? AND event_type='media_human_review_decided'",
        Integer.class, staff)).isZero();
    database.update("UPDATE users SET role='support' WHERE id=?", staff);
    grantReview(staff, "verification", "moderation", "badge");
    assertThatThrownBy(() -> moderation.reviewMedia(staffUser, media.toString(), input))
        .hasMessageContaining("upload changed");
    assertThat(database.queryForObject("SELECT status::text FROM moderation_jobs WHERE media_asset_id=?", String.class, media))
        .isEqualTo("pending");
    assertThat(database.queryForObject("SELECT count(*) FROM notifications WHERE user_id=?", Integer.class, owner)).isZero();
    assertThat(moderation.reviewMedia(staffUser, media.toString(), input).state()).isEqualTo("approved");
    assertThat(moderation.reviewMedia(staffUser, media.toString(), input).state()).isEqualTo("approved");
    database.update("UPDATE media_assets SET review_version='third' WHERE id=?", media);
    assertThatThrownBy(() -> moderation.reviewMedia(staffUser, media.toString(), input))
        .hasMessageContaining("No matching review");
    assertThat(database.queryForObject("SELECT count(*) FROM notifications WHERE user_id=?", Integer.class, owner)).isOne();
  }

  @Test void reviewReadsAndDecisionsRecordOnlyPermittedFields() throws Exception {
    String queue = "/admin/oversight/verifications";
    assertThat(get("illamhelp-member-web",queue).statusCode()).isEqualTo(403);
    assertThat(get("staff",queue).statusCode()).isEqualTo(200);
    assertThat(get("staff","/profiles/" + handle).statusCode()).isEqualTo(200);
    assertThat(get("staff","/admin/oversight/timeline?memberId=" + handle).statusCode()).isEqualTo(200);
    assertThat(changeBadge("staff", handle).statusCode()).isEqualTo(200);
    UUID review = UUID.randomUUID();
    database.update("INSERT INTO verification_requests(id,user_id,document_type,notes) VALUES (?,?,'identity',?)",review,owner,notes);
    assertThat(send("staff",queue + "/" + review + "/review", json.writeValueAsString(Map.of("decision","rejected","notes",notes,"assignmentId",assignReview(review,staff)))).statusCode()).isEqualTo(201);
    database.update("""
        INSERT INTO media_assets(id,owner_user_id,profile_user_id,purpose,kind,bucket_name,object_key,content_type,
          file_size_bytes,checksum_sha256,state,completion_etag,screened_etag,screened_sha256,review_bucket,review_key,
          review_version,review_sha256,review_content_type,review_size_bytes)
        VALUES (?,?,?,'profile','image','illamhelp-quarantine','private-object-key','image/png',3,repeat('a',64),
          'human_review_pending','etag','etag',repeat('a',64),'approved','review/key','pin',repeat('b',64),'image/jpeg',3)
        """,media,owner,owner);
    database.update("INSERT INTO moderation_jobs(media_asset_id,stage,status) VALUES (?,'human_review','pending')",media);
    memberMedia.listProfileMedia(staffUser, handle, 1, null);
    memberMedia.listJobMedia(staffUser, UUID.randomUUID().toString(), 1, null);
    moderation.listModerationQueue(staffUser,"human_review","pending",1,notes,false,null,null);
    when(storage.headObject("illamhelp-quarantine","private-object-key")).thenReturn(
        new com.illamhelp.api.storage.StorageService.UploadedObject("image/png",3L,"a".repeat(64),"etag"));
    when(storage.matchesReviewCopy(org.mockito.ArgumentMatchers.eq(false),org.mockito.ArgumentMatchers.any())).thenReturn(true);
    when(storage.presignedGet("approved","review/key","pin")).thenReturn(
        new com.illamhelp.api.storage.StorageService.PresignedGetTicket("signed","expires"));
    moderation.getModerationDetails(staffUser,media.toString(),null);
    moderation.reviewMedia(staffUser,media.toString(),new MediaModerationService.ReviewMediaInput("rejected","policy_unrelated_media",notes,"b".repeat(64), false));
    moderation.processPendingJobs(staffUser,new MediaModerationService.ProcessModerationInput(1));

    var events = database.queryForList("SELECT event_type FROM audit_events WHERE actor_user_id=?",String.class,staff);
    assertThat(events).containsExactlyInAnyOrder("verification_queue_viewed","staff_profile_viewed","member_timeline_viewed",
        "member_verification_changed","verification_request_rejected","media_review_queue_viewed","media_review_preview_issued",
        "staff_profile_media_viewed","staff_job_media_viewed","media_human_review_decided","media_moderation_batch_requested","media_moderation_batch_processed",
        "pii_access_checked","pii_access_checked","pii_access_checked","pii_access_checked");
    var payloads = database.queryForList("SELECT metadata::text FROM audit_events WHERE actor_user_id=?",String.class,staff);
    assertThat(payloads).allSatisfy(value -> assertThat(value).doesNotContain(notes,handle,"private-object-key","X-Amz","Bearer"));
    assertThat(database.queryForObject("SELECT count(*) FROM audit_events WHERE actor_user_id=? AND target_user_id=?",Integer.class,staff,owner)).isEqualTo(11);
  }
}
