package com.illamhelp.api;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.when;
import static org.mockito.Mockito.doThrow;

import com.illamhelp.api.auth.MemberOnboarding;
import com.illamhelp.api.media.MediaService;
import com.illamhelp.api.profiles.ProfilesService;
import com.illamhelp.api.common.CurrentUser;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import org.springframework.boot.test.web.server.LocalServerPort;
import com.illamhelp.api.media.MediaModerationService;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.jwt.JwtDecoder;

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
  @org.springframework.test.context.bean.override.mockito.MockitoSpyBean
  com.illamhelp.api.audit.AuditService audit;
  @org.springframework.test.context.bean.override.mockito.MockitoBean
  com.illamhelp.api.storage.StorageService storage;
  private Jwt jwt;

  @BeforeEach void setup() {
    member(staff, "staff_" + staff.toString().substring(0, 8), "Staff");
    member(owner, handle, "Member");
    database.update("UPDATE users SET role='support' WHERE id=?", staff);
    jwt = Jwt.withTokenValue("staff").header("alg", "test").subject(staff.toString())
        .claim("typ", "Bearer").claim("azp", MemberOnboarding.STAFF_CLIENT).audience(List.of("illamhelp-api"))
        .claim("resource_access", Map.of("illamhelp-api", Map.of("roles", List.of("support")))).build();
    when(decoder.decode("staff")).thenReturn(jwt);
    identity(owner, "illamhelp-member-web");
  }

  @AfterEach void cleanup() {
    database.update("DELETE FROM verification_requests WHERE user_id=?", owner);
    database.update("DELETE FROM notifications WHERE user_id=?", owner);
    database.update("DELETE FROM audit_events WHERE actor_user_id IN (?,?)", staff, owner);
    database.update("DELETE FROM users WHERE id IN (?,?)", staff, owner);
  }

  @Test void metricsRequireAnActiveStaffSession() throws Exception {
    URI metrics = URI.create("http://127.0.0.1:" + port + "/actuator/metrics/illamhelp.admission.available");
    var client = HttpClient.newHttpClient();
    for (var token : List.of("", "illamhelp-member-web", "staff")) {
      var request = HttpRequest.newBuilder(metrics);
      if (!token.isEmpty()) request.header("Authorization", "Bearer " + token);
      var reply = client.send(request.build(), HttpResponse.BodyHandlers.ofString());
      assertThat(reply.statusCode()).isEqualTo(token.isEmpty() ? 401 : token.equals("staff") ? 200 : 403);
    }
    database.update("UPDATE users SET role='both' WHERE id=?", staff);
    assertThat(client.send(HttpRequest.newBuilder(metrics).header("Authorization","Bearer staff").build(),
        HttpResponse.BodyHandlers.discarding()).statusCode()).isEqualTo(403);
  }

  private HttpResponse<String> changeBadge(String token, String username) throws Exception {
    var change = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + "/api/admin/oversight/members/" + username + "/verify"))
        .header("Authorization","Bearer " + token).header("Content-Type","application/json")
        .method("PATCH", HttpRequest.BodyPublishers.ofString("{\"verified\":true}")).build();
    return HttpClient.newHttpClient().send(change,HttpResponse.BodyHandlers.ofString());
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
  }

  @Test void reviewChecksStorageWithoutHoldingDatabaseTransactionAndDetectsReplacement() {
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
    when(storage.matchesReviewCopy(org.mockito.ArgumentMatchers.eq(false),org.mockito.ArgumentMatchers.any()))
        .thenAnswer(call -> {
          assertThat(org.springframework.transaction.support.TransactionSynchronizationManager.isActualTransactionActive()).isFalse();
          // Simulate a concurrent replacement after the last HEAD has read the old object.
          database.update("UPDATE media_assets SET review_version='second' WHERE id=?", media);
          return true;
        }).thenReturn(true);
    var input = new MediaModerationService.ReviewMediaInput("approved", null, null, "b".repeat(64));
    assertThatThrownBy(() -> moderation.reviewMedia(staff.toString(), media.toString(), input))
        .hasMessageContaining("upload changed");
    assertThat(database.queryForObject("SELECT status::text FROM moderation_jobs WHERE media_asset_id=?", String.class, media))
        .isEqualTo("pending");
    assertThat(database.queryForObject("SELECT count(*) FROM notifications WHERE user_id=?", Integer.class, owner)).isZero();
    assertThat(moderation.reviewMedia(staff.toString(), media.toString(), input).state()).isEqualTo("approved");
    assertThat(moderation.reviewMedia(staff.toString(), media.toString(), input).state()).isEqualTo("approved");
    database.update("UPDATE media_assets SET review_version='third' WHERE id=?", media);
    assertThatThrownBy(() -> moderation.reviewMedia(staff.toString(), media.toString(), input))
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
    assertThat(send("staff",queue + "/" + review + "/review", json.writeValueAsString(Map.of("decision","rejected","notes",notes))).statusCode()).isEqualTo(201);
    database.update("""
        INSERT INTO media_assets(id,owner_user_id,profile_user_id,purpose,kind,bucket_name,object_key,content_type,
          file_size_bytes,checksum_sha256,state,completion_etag,screened_etag,screened_sha256,review_bucket,review_key,
          review_version,review_sha256,review_content_type,review_size_bytes)
        VALUES (?,?,?,'profile','image','illamhelp-quarantine','private-object-key','image/png',3,repeat('a',64),
          'human_review_pending','etag','etag',repeat('a',64),'approved','review/key','pin',repeat('b',64),'image/jpeg',3)
        """,media,owner,owner);
    database.update("INSERT INTO moderation_jobs(media_asset_id,stage,status) VALUES (?,'human_review','pending')",media);
    memberMedia.listProfileMedia(CurrentUser.fromJwt(jwt), handle, 1, null);
    memberMedia.listJobMedia(CurrentUser.fromJwt(jwt), UUID.randomUUID().toString(), 1, null);
    moderation.listModerationQueue(staff.toString(),"human_review","pending",1,notes,false,null,null);
    when(storage.headObject("illamhelp-quarantine","private-object-key")).thenReturn(
        new com.illamhelp.api.storage.StorageService.UploadedObject("image/png",3L,"a".repeat(64),"etag"));
    when(storage.matchesReviewCopy(org.mockito.ArgumentMatchers.eq(false),org.mockito.ArgumentMatchers.any())).thenReturn(true);
    when(storage.presignedGet("approved","review/key","pin")).thenReturn(
        new com.illamhelp.api.storage.StorageService.PresignedGetTicket("signed","expires"));
    moderation.getModerationDetails(staff.toString(),media.toString(),null);
    moderation.reviewMedia(staff.toString(),media.toString(),new MediaModerationService.ReviewMediaInput("rejected","policy_unrelated_media",notes,"b".repeat(64)));
    moderation.processPendingJobs(staff.toString(),new MediaModerationService.ProcessModerationInput(1));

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
