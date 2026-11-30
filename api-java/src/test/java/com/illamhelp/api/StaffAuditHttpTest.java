package com.illamhelp.api;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.when;
import static org.mockito.Mockito.doThrow;

import com.illamhelp.api.auth.MemberOnboarding;
import com.illamhelp.api.media.MediaService;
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

  private int changeBadge() throws Exception {
    var change = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + "/api/admin/oversight/members/" + handle + "/verify"))
        .header("Authorization","Bearer staff").header("Content-Type","application/json")
        .method("PATCH", HttpRequest.BodyPublishers.ofString("{\"verified\":true}")).build();
    return HttpClient.newHttpClient().send(change,HttpResponse.BodyHandlers.discarding()).statusCode();
  }

  @Test void manualBadgeChangeRollsBackWhenItsAuditCannotBeWritten() throws Exception {
    doThrow(new IllegalStateException("fixture")).when(audit).logEvent(staff.toString(), owner.toString(),
        "member_verification_changed", null, Map.of("verified", true));
    assertThat(changeBadge()).isEqualTo(500);
    assertThat(database.queryForObject("SELECT verified FROM users WHERE id=?", Boolean.class, owner)).isFalse();
  }

  @Test void reviewReadsAndDecisionsRecordOnlyPermittedFields() throws Exception {
    String queue = "/admin/oversight/verifications";
    assertThat(get("illamhelp-member-web",queue).statusCode()).isEqualTo(403);
    assertThat(get("staff",queue).statusCode()).isEqualTo(200);
    assertThat(get("staff","/profiles/" + handle).statusCode()).isEqualTo(200);
    assertThat(get("staff","/admin/oversight/timeline?memberId=" + handle).statusCode()).isEqualTo(200);
    assertThat(changeBadge()).isEqualTo(200);
    UUID review = UUID.randomUUID();
    database.update("INSERT INTO verification_requests(id,user_id,document_type,notes) VALUES (?,?,'identity',?)",review,owner,notes);
    assertThat(send("staff",queue + "/" + review + "/review", json.writeValueAsString(Map.of("decision","rejected","notes",notes))).statusCode()).isEqualTo(201);
    database.update("""
        INSERT INTO media_assets(id,owner_user_id,profile_user_id,purpose,kind,bucket_name,object_key,content_type,
          file_size_bytes,checksum_sha256,state) VALUES (?,?,?,'verification_document','image','illamhelp-quarantine',
          'private-object-key','image/png',3,'fixture','human_review_pending')
        """,media,owner,owner);
    database.update("INSERT INTO moderation_jobs(media_asset_id,stage,status) VALUES (?,'human_review','pending')",media);
    memberMedia.listProfileMedia(CurrentUser.fromJwt(jwt), owner.toString(), 1, null);
    memberMedia.listJobMedia(CurrentUser.fromJwt(jwt), UUID.randomUUID().toString(), 1, null);
    moderation.listModerationQueue(staff.toString(),"human_review","pending",1,notes,false);
    moderation.getModerationDetails(staff.toString(),media.toString());
    moderation.reviewMedia(staff.toString(),media.toString(),new MediaModerationService.ReviewMediaInput("rejected",null,notes));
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
