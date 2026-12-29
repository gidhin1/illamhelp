package com.illamhelp.api.auth;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.illamhelp.api.MemberHttpContract;
import com.illamhelp.api.jobs.JobSearchProjection;
import com.illamhelp.api.media.MediaService;
import com.illamhelp.api.storage.StorageService;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.security.MessageDigest;
import java.sql.Timestamp;
import java.time.Duration;
import java.time.Instant;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import software.amazon.awssdk.auth.credentials.AwsBasicCredentials;
import software.amazon.awssdk.auth.credentials.StaticCredentialsProvider;
import software.amazon.awssdk.regions.Region;
import software.amazon.awssdk.services.s3.S3Client;

@EnabledIfEnvironmentVariable(named = "PEOPLE_TEST_DB_PORT", matches = "[0-9]+")
@EnabledIfEnvironmentVariable(named = "P12_S3", matches = "http://127[.]0[.]0[.]1:[0-9]+")
class DeletionUploadWindowIntegrationTest extends MemberHttpContract {
  @Autowired AccountDeletionRepository deletions;
  @Autowired JobSearchProjection search;
  @Autowired MediaService media;
  @Autowired StorageService storage;
  @Autowired JwtDecoder tokens;
  @MockitoBean KeycloakAuthService issuer;

  @DynamicPropertySource static void storageSettings(DynamicPropertyRegistry props) {
    props.add("illamhelp.minio-endpoint", () -> System.getenv("P12_S3"));
    props.add("illamhelp.minio-access-key", () -> System.getenv("MEDIA_ACCESS_KEY"));
    props.add("illamhelp.minio-secret-key", () -> System.getenv("MEDIA_SECRET_KEY"));
  }

  @Test
  @DisplayName("TC-ACC-005-B A ticket issued during identity verification is covered by the final sweep")
  void lateUploadDuringDeletion() throws Exception {
    UUID owner = UUID.randomUUID();
    var token = Jwt.withTokenValue("owner").header("alg", "test").subject(owner.toString())
        .claim("email", "verified@example.test").claim("email_verified", true)
        .claim("typ", "Bearer").claim("azp", "illamhelp-member-web").audience(List.of("illamhelp-api"))
        .claim("sid", "pending").build();
    when(tokens.decode("owner")).thenReturn(token);
    var checking = new CountDownLatch(1);
    var resume = new CountDownLatch(1);
    when(issuer.sessionStartedAt(owner, "pending")).thenAnswer(inv -> {
      checking.countDown();
      if (!resume.await(7, TimeUnit.SECONDS)) throw new AssertionError("Proof lookup was not released");
      return Instant.now();
    });
    byte[] bytes = {1, 2, 3, 4};
    String checksum = HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes));
    member(owner, "late_" + owner.toString().substring(0, 12), "Owner");
    try (var executor = Executors.newSingleThreadExecutor()) {
      var receipt = executor.submit(() -> send("owner", "/auth/account-deletion", "{\"text\":\"DELETE\"}", null));
      MediaService.UploadTicketResponse ticket;
      Timestamp afterTicket;
      try {
        assertThat(checking.await(4, TimeUnit.SECONDS)).isTrue();
        // The deletion transaction has started, but the uploader can still lock the owner.
        ticket = media.uploadTicket(owner.toString(), new MediaService.UploadTicketInput(
            "video", "video/mp4", (long) bytes.length, checksum, "sample.mp4", null, "profile"));
        afterTicket = database.queryForObject("SELECT clock_timestamp()", Timestamp.class);
      } finally {
        resume.countDown();
      }
      assertThat(receipt.get(8, TimeUnit.SECONDS).statusCode()).isEqualTo(202);
      assertThat(get("owner", "/profiles/me").statusCode()).isEqualTo(403);
      String hash = database.queryForObject("SELECT subject_hash FROM account_deletions WHERE user_id=?", String.class, owner);
      assertThat(database.queryForObject("""
          SELECT requested_at BETWEEN ? AND clock_timestamp()
          FROM account_deletions WHERE subject_hash=?
          """, Boolean.class, afterTicket, hash)).as("Enqueue time must cover intervening upload tickets").isTrue();

      var worker = new AccountDeletionWorker(deletions, issuer, search, storage);
      String bucket = ticket.bucketName(), key = ticket.objectKey(), sibling = key + "-other";
      try (var client = fixtureClient()) {
        var control = storage.presignedPut(bucket, sibling, "video/mp4", bytes.length, checksum);
        put(control.uploadUrl(), control.requiredHeaders(), bytes);
        worker.process();
        assertThat(database.queryForObject("""
            SELECT d.identity_erased AND d.first_pass_finished AND d.completed_at IS NULL
              AND d.available_at = d.requested_at + interval '16 minutes'
              AND t.bucket=? AND t.object_key=?
            FROM account_deletions d JOIN account_deletion_targets t USING(subject_hash)
            WHERE d.subject_hash=?
            """, Boolean.class, bucket, key, hash)).isTrue();

        put(ticket.uploadUrl(), ticket.requiredHeaders(), bytes);
        worker.process();
        assertKeys(client, bucket, key, key, sibling);
        // Advance only this fixture's schedule. The signed upload and both sweeps use real storage.
        assertThat(database.update("""
            UPDATE account_deletions SET available_at=clock_timestamp()-interval '1 second'
            WHERE subject_hash=? AND available_at>clock_timestamp() AND completed_at IS NULL
            """, hash)).isOne();
        worker.process();
        assertKeys(client, bucket, key, sibling);
        verify(issuer).deleteIdentity(owner);
        assertThat(database.queryForObject("""
            SELECT completed_at IS NOT NULL AND user_id IS NULL AND lease_token IS NULL
              AND NOT EXISTS (SELECT FROM account_deletion_targets WHERE subject_hash=d.subject_hash)
            FROM account_deletions d WHERE subject_hash=?
            """, Boolean.class, hash)).isTrue();
      } finally {
        storage.eraseVersionPage(bucket, key);
        storage.eraseVersionPage(bucket, sibling);
      }
    } finally {
      database.update("DELETE FROM account_deletions WHERE subject_hash=encode(digest(?,'sha256'),'hex')", owner.toString());
      database.update("DELETE FROM media_assets WHERE owner_user_id=?", owner);
      database.update("DELETE FROM users WHERE id=?", owner);
    }
  }

  private static void put(String url, Map<String, String> headers, byte[] bytes) throws Exception {
    var request = HttpRequest.newBuilder(URI.create(url)).timeout(Duration.ofSeconds(8))
        .PUT(HttpRequest.BodyPublishers.ofByteArray(bytes));
    headers.forEach(request::header);
    var response = HttpClient.newHttpClient().send(request.build(), HttpResponse.BodyHandlers.discarding());
    assertThat(response.statusCode()).isEqualTo(200);
  }

  private static S3Client fixtureClient() {
    return S3Client.builder().endpointOverride(URI.create(System.getenv("P12_S3")))
        .overrideConfiguration(config -> config.apiCallTimeout(Duration.ofSeconds(8)))
        .credentialsProvider(StaticCredentialsProvider.create(AwsBasicCredentials.create(
            System.getenv("MEDIA_ACCESS_KEY"), System.getenv("MEDIA_SECRET_KEY"))))
        .region(Region.US_EAST_1).forcePathStyle(true).build();
  }

  private static void assertKeys(S3Client client, String bucket, String prefix, String... expected) {
    var page = client.listObjectVersions(r -> r.bucket(bucket).prefix(prefix).maxKeys(8));
    assertThat(page.isTruncated()).isFalse();
    assertThat(page.deleteMarkers()).isEmpty();
    assertThat(page.versions().stream().map(v -> v.key()).toList()).containsExactlyInAnyOrder(expected);
  }
}
