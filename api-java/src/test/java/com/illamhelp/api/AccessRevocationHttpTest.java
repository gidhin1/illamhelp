package com.illamhelp.api;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.when;

import com.illamhelp.api.auth.AccountDeletionRepository;
import com.illamhelp.api.common.ApiException;
import com.illamhelp.api.common.AuthenticatedUser;
import com.illamhelp.api.consent.OpaService;
import com.illamhelp.api.media.MediaService;
import com.illamhelp.api.profiles.ProfilesService;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.transaction.support.TransactionSynchronizationManager;

@EnabledIfEnvironmentVariable(named="PEOPLE_TEST_DB_PORT", matches="[0-9]+")
class AccessRevocationHttpTest extends MemberHttpContract {
  private static final String WEB = "illamhelp-member-web", ANDROID = "illamhelp-member-android", IOS = "illamhelp-member-ios";
  private final UUID owner = UUID.randomUUID(), viewer = UUID.randomUUID(), edge = UUID.randomUUID();
  private final String ownerName = "p12_" + owner.toString().substring(0,8);
  @Autowired ProfilesService profiles;
  @Autowired MediaService media;
  @Autowired com.illamhelp.api.media.MediaAssetRepository assets;
  @Autowired com.illamhelp.api.storage.StorageService storage;
  @Autowired AccountDeletionRepository deletions;
  @MockitoBean OpaService policy;

  @DynamicPropertySource static void objectStorage(DynamicPropertyRegistry settings) {
    if (System.getenv("P12_S3") != null) {
      settings.add("illamhelp.minio-endpoint", () -> System.getenv("P12_S3"));
      settings.add("illamhelp.minio-access-key", () -> System.getenv("MEDIA_ACCESS_KEY"));
      settings.add("illamhelp.minio-secret-key", () -> System.getenv("MEDIA_SECRET_KEY"));
    }
  }

  @BeforeEach void members() {
    member(owner, ownerName, "Owner");
    member(viewer, "p12_" + viewer.toString().substring(0,8), "Viewer");
    identity(owner, WEB);
    identity(viewer, ANDROID);
    identity(viewer, IOS);
    database.update("""
        INSERT INTO connections(id,user_a_id,user_b_id,requested_by_user_id,status,decided_at)
        VALUES (?,least(?,?),greatest(?,?),?,'accepted',now())
        """, edge, owner, viewer, owner, viewer, owner);
  }

  @AfterEach void cleanup() {
    database.update("DELETE FROM notifications WHERE user_id IN (?,?)", owner, viewer);
    database.update("DELETE FROM users WHERE id IN (?,?)", owner, viewer);
    database.update("DELETE FROM account_deletions WHERE subject_hash=encode(digest(cast(? AS text),'sha256'),'hex')",owner);
  }

  @Test void identityResponsesAndMemberStorageHaveNoAnalyticsIdentifier() throws Exception {
    assertThat(database.queryForObject("""
        SELECT count(*) FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'analytics_user_id'
        """, Integer.class)).isZero();
    for (String platform : List.of(WEB, ANDROID, IOS)) {
      var response = get(platform, "/auth/me");
      assertThat(response.statusCode()).isEqualTo(200);
      var identity = json.readTree(response.body());
      assertThat(identity.path("userId").asText()).isEqualTo((platform.equals(WEB) ? owner : viewer).toString());
      assertThat(identity.has("analyticsUserId")).isFalse();
    }
  }

  @Test void laterProfileReadsAndNotificationLinksRecheckTheGrantAndBlock() throws Exception {
    profiles.upsertFromRegistration(owner.toString(), "Owner", "Member", "private@example.test", null);
    var request = send(ANDROID,"/consent/request-access", """
        {"ownerUserId":"%s","connectionId":"%s","requestedFields":["email"],"purpose":"Arrange the booking"}
        """.formatted(ownerName,edge));
    assertThat(request.statusCode()).isEqualTo(201);
    String grantPath = "/consent/" + json.readTree(request.body()).get("id").asText() + "/grant";
    String grantBody = "{\"grantedFields\":[\"email\"],\"purpose\":\"Arrange the booking\"}";
    String grantKey = newCommandKey();
    var grant = send(WEB, grantPath, grantBody, grantKey);
    assertThat(grant.statusCode()).isEqualTo(201);
    String path="/profiles/"+ownerName;
    when(policy.canViewPii(any())).thenReturn(true);
    assertThat(json.readTree(get(IOS,path).body()).at("/contact/email").asText()).isEqualTo("private@example.test");
    when(policy.canViewPii(any())).thenReturn(false);
    assertThat(json.readTree(get(ANDROID,path).body()).at("/contact/email").isNull()).isTrue();
    when(policy.canViewPii(any())).thenReturn(true);
    var revoke=send(WEB,"/consent/"+json.readTree(grant.body()).get("id").asText()+"/revoke","{\"reason\":\"Job finished\"}");
    assertThat(revoke.statusCode()).isEqualTo(201);
    var replay = send(WEB, grantPath, grantBody, grantKey);
    assertThat(replay.statusCode()).isEqualTo(201);
    assertThat(json.readTree(replay.body())).isEqualTo(json.readTree(revoke.body()));
    assertThat(json.readTree(replay.body()).path("status").asText()).isEqualTo("revoked");
    assertThat(get(IOS,"/notifications").body()).contains("consent_grant_received").doesNotContain("private@example.test");
    assertThat(json.readTree(get(IOS,path).body()).at("/contact/email").isNull()).isTrue();
    assertThat(post(WEB,"/connections/"+edge+"/block").statusCode()).isEqualTo(201);
    assertThat(get(ANDROID,path).statusCode()).isEqualTo(404);
    assertThat(get(IOS,"/profiles/"+owner).statusCode()).isEqualTo(404);
  }

  private String shareEmailAndPhone() throws Exception {
    var request = send(ANDROID, "/consent/request-access", """
        {"ownerUserId":"%s","connectionId":"%s","requestedFields":["email","phone"],"purpose":"Arrange the booking"}
        """.formatted(ownerName, edge));
    assertThat(request.statusCode()).isEqualTo(201);
    var grant = send(WEB, "/consent/" + json.readTree(request.body()).get("id").asText() + "/grant", """
        {"grantedFields":["email","phone"],"purpose":"Arrange the booking"}
        """);
    assertThat(grant.statusCode()).isEqualTo(201);
    return json.readTree(grant.body()).get("id").asText();
  }

  @ParameterizedTest @ValueSource(strings = {"revoke", "block", "expire", "replace"})
  void stalePolicyResponseCannotAuthorizeAnyFieldAfterSharingChanges(String change) throws Exception {
    profiles.upsertFromRegistration(owner.toString(), "Owner", "Member", "private@example.test", "+919000000012");
    String grant = shareEmailAndPhone();
    var entered = new CountDownLatch(1);
    var resume = new CountDownLatch(1);
    when(policy.canViewPii(any())).thenAnswer(call -> {
      assertThat(TransactionSynchronizationManager.isActualTransactionActive()).isFalse();
      Map<String, Object> input = call.getArgument(0);
      // Email was already allowed on profile reads. Pause the next field while the owner acts.
      if ("phone".equals(input.get("field"))) {
        entered.countDown();
        assertThat(resume.await(8, TimeUnit.SECONDS)).isTrue();
      }
      return true;
    });
    boolean direct = change.equals("replace");
    String check = "{\"ownerUserId\":\"" + ownerName + "\",\"field\":\"phone\"}";
    try (var pool = Executors.newVirtualThreadPerTaskExecutor()) {
      var read = pool.submit(() -> direct ? send(ANDROID, "/consent/can-view", check) : get(IOS, "/profiles/" + ownerName));
      try {
        assertThat(entered.await(5, TimeUnit.SECONDS)).isTrue();
        switch (change) {
          case "block" -> assertThat(post(WEB, "/connections/" + edge + "/block").statusCode()).isEqualTo(201);
          case "expire" -> database.update("UPDATE pii_consent_grants SET expires_at=clock_timestamp() WHERE id=?",
              UUID.fromString(grant));
          default -> {
            var revoke = send(WEB, "/consent/" + grant + "/revoke", "{\"reason\":\"Job finished\"}");
            assertThat(revoke.statusCode()).isEqualTo(201);
            if (direct) assertThat(shareEmailAndPhone()).isNotEqualTo(grant);
          }
        }
      } finally {
        resume.countDown();
      }
      var result = read.get(10, TimeUnit.SECONDS);
      assertThat(result.body()).doesNotContain("private@example.test", "+919000000012");
      assertThat(database.queryForObject("""
          SELECT count(*) FROM audit_events WHERE actor_user_id=? AND target_user_id=?
            AND event_type='pii_access_checked' AND metadata->>'allowed'='true'
          """, Integer.class, viewer, owner)).isZero();
      if (direct) {
        assertThat(result.statusCode()).isEqualTo(201);
        assertThat(json.readTree(result.body()).get("allowed").asBoolean()).isFalse();
        assertThat(json.readTree(send(ANDROID, "/consent/can-view", check).body()).get("allowed").asBoolean()).isTrue();
      } else if (change.equals("block")) {
        assertThat(result.statusCode()).isEqualTo(404);
      } else {
        assertThat(result.statusCode()).isEqualTo(200);
        var profile = json.readTree(result.body());
        assertThat(profile.at("/contact/email").isNull()).isTrue();
        assertThat(profile.at("/contact/phone").isNull()).isTrue();
      }
    }
  }

  @Test void policyOrAccountChangesApplyToTheNextRequest() throws Exception {
    assertThat(get(ANDROID,"/profiles/me").statusCode()).isEqualTo(200);
    database.update("DELETE FROM policy_acceptances WHERE user_id=? AND document_type='terms'", viewer);
    assertThat(get(IOS,"/profiles/me").statusCode()).isEqualTo(403);
    assertThat(get(WEB,"/profiles/me").statusCode()).isEqualTo(200);
    deletions.enqueue(owner);
    deletions.deleteMemberData(owner);
    assertThat(get(WEB,"/profiles/me").statusCode()).isEqualTo(403);
  }

  // The private bucket and the three-byte fixture are provisioned only in the disposable storage instance.
  @Test @EnabledIfEnvironmentVariable(named="P12_S3", matches="http://127[.]0[.]0[.]1:[0-9]+")
  void issuedLinkWorksForOneMinuteButBlockPreventsIssuingAnother() throws Exception {
    var path = java.nio.file.Files.writeString(java.nio.file.Files.createTempFile("approved",".jpg"),"abc");
    String sha = java.util.HexFormat.of().formatHex(java.security.MessageDigest.getInstance("SHA-256").digest("abc".getBytes()));
    var copy = storage.storeReviewCopy(false, "review/" + java.util.UUID.randomUUID(), path, sha, "image/jpeg", 3);
    java.nio.file.Files.delete(path);
    database.update("""
        WITH created AS (
          INSERT INTO media_assets(owner_user_id,profile_user_id,purpose,kind,bucket_name,object_key,content_type,
            file_size_bytes,checksum_sha256,state,completion_etag,screened_sha256,screened_etag,review_bucket,review_key,
            review_version,review_sha256,review_content_type,review_size_bytes)
          VALUES (?,?,'profile','image','illamhelp-quarantine','revocation/sample','image/png',3,?,'approved','tag',?,'tag',?,?,?,?,'image/jpeg',3)
          RETURNING id,review_sha256,review_version)
        INSERT INTO moderation_jobs(media_asset_id,stage,status,details)
        SELECT id,'human_review','approved',jsonb_build_object('reviewedSha256',review_sha256,'reviewVersion',review_version) FROM created
        """,owner,owner,sha,sha,copy.bucket(),copy.key(),copy.version(),copy.sha256());
    String mediaId = database.queryForObject("SELECT id::text FROM media_assets WHERE owner_user_id=?",String.class,owner);
    database.update("UPDATE moderation_jobs SET details=details||jsonb_build_object('reviewProof',cast(? as text)) WHERE media_asset_id=?::uuid",
        assets.findModerationMedia(mediaId).get("reviewProof"),mediaId);
    var member = new AuthenticatedUser(viewer.toString(),"p12_viewer",List.of("both"),"both",viewer.toString());
    var item = media.listProfileMedia(member,ownerName,1,null).items().getFirst();
    assertThat(item.ownerUserId()).isEqualTo(ownerName);
    assertThat(item.profileUserId()).isEqualTo(ownerName);
    assertThat(URI.create(item.downloadUrl()).getQuery()).contains("X-Amz-Expires=60");
    var request = HttpRequest.newBuilder(URI.create(item.downloadUrl())).header("Range","bytes=0-1").GET().build();
    var client = HttpClient.newHttpClient();
    assertThat(post(WEB,"/connections/"+edge+"/block").statusCode()).isEqualTo(201);
    assertThatThrownBy(() -> media.listProfileMedia(member, ownerName,1,null)).isInstanceOf(ApiException.class);
    var within = client.send(request,HttpResponse.BodyHandlers.discarding());
    assertThat(within.statusCode()).isEqualTo(206);
    assertThat(within.headers().firstValue("Cache-Control")).contains("private, no-store");
    Thread.sleep(Duration.between(Instant.now(), Instant.parse(item.downloadUrlExpiresAt()).plusSeconds(2)));
    assertThat(client.send(request,HttpResponse.BodyHandlers.discarding()).statusCode()).isEqualTo(403);
  }
}
