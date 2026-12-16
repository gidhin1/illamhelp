package com.illamhelp.api.storage;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.illamhelp.api.config.AppProperties;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.security.MessageDigest;
import java.util.HexFormat;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;

@EnabledIfEnvironmentVariable(named = "P12_S3", matches = "http://127[.]0[.]0[.]1:[0-9]+")
class DirectUploadContractTest {
  private StorageService scopedStorage() {
    var config = mock(AppProperties.class);
    when(config.minioEndpoint()).thenReturn(System.getenv("P12_S3"));
    when(config.minioRegion()).thenReturn("us-east-1");
    when(config.minioAccessKey()).thenReturn(System.getenv("MEDIA_ACCESS_KEY"));
    when(config.minioSecretKey()).thenReturn(System.getenv("MEDIA_SECRET_KEY"));
    when(config.minioApprovedBucket()).thenReturn("illamhelp-approved");
    return new StorageService(config);
  }

  @Test void versionErasureTakesTwoPagesAndPreservesAdjacentKeys() {
    var storage = scopedStorage();
    String bucket = "illamhelp-private";
    assertThat(storage.eraseVersionPage(bucket, "fixture/versions")).isFalse();
    assertThat(storage.eraseVersionPage(bucket, "fixture/versions")).isTrue();
    assertThat(storage.eraseVersionPage(bucket, "fixture/versions")).isTrue();
    assertThat(storage.headObject(bucket,"fixture/versions-other").contentLength()).isPositive();
  }

  @Test void storageEnforcesLengthChecksumAndSingleWriteBeforeRangePlayback() throws Exception {
    var storage = scopedStorage();
    String bucket = "illamhelp-quarantine", key = "fixture/" + UUID.randomUUID();
    byte[] bytes = {1,2,3,4};
    String sha = HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes));
    var ticket = storage.presignedPut(bucket, key, "video/mp4", bytes.length, sha);
    try {
      var wrongLength = storage.presignedPut(bucket, key, "video/mp4", bytes.length + 1, sha);
      assertThat(put(wrongLength, bytes)).as("correct content, incorrect signed length").isBetween(400,499);
      assertThat(put(ticket, new byte[4])).as("incorrect content").isBetween(400,499);
      assertThat(put(ticket, bytes)).as("original file").isEqualTo(200);
      assertThat(put(ticket, bytes)).as("second write").isIn(409,412);
      storage.confirmObject(bucket, key);
      org.assertj.core.api.Assertions.assertThatThrownBy(() -> storage.presignedGet(bucket, key, "source"))
          .isInstanceOf(IllegalArgumentException.class);
      var path = java.nio.file.Files.createTempFile("review-test", ".mp4");
      java.nio.file.Files.write(path, bytes);
      var copy = storage.storeReviewCopy(false, "review/" + java.util.UUID.randomUUID(), path, sha, "video/mp4", bytes.length);
      java.nio.file.Files.delete(path);
      assertThat(storage.matchesReviewCopy(false, copy)).isTrue();
      assertThat(storage.matchesReviewCopy(true, copy)).isFalse();
      var link = storage.presignedGet(copy.bucket(), copy.key(), copy.version());
      var range = HttpRequest.newBuilder(URI.create(link.downloadUrl())).header("Range","bytes=1-2").build();
      var response = HttpClient.newHttpClient().send(range, HttpResponse.BodyHandlers.ofByteArray());
      assertThat(response.statusCode()).isEqualTo(206);
      assertThat(response.body()).containsExactly(2,3);
      assertThat(storage.eraseVersionPage(copy.bucket(), copy.key())).isTrue();
    } finally {
      assertThat(storage.eraseVersionPage(bucket, key)).isTrue();
    }
  }

  private int put(StorageService.PresignedPutTicket ticket, byte[] bytes) throws Exception {
    var request = HttpRequest.newBuilder(URI.create(ticket.uploadUrl()));
    ticket.requiredHeaders().forEach(request::header);
    return HttpClient.newHttpClient().send(request.PUT(HttpRequest.BodyPublishers.ofByteArray(bytes)).build(),
        HttpResponse.BodyHandlers.discarding()).statusCode();
  }
}
