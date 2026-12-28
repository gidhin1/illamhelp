package com.illamhelp.api.storage;

import com.illamhelp.api.config.AppProperties;
import java.net.URI;
import java.io.IOException;
import java.io.InputStream;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Base64;
import java.util.HashSet;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.Map;
import org.springframework.stereotype.Service;
import software.amazon.awssdk.auth.credentials.AwsBasicCredentials;
import software.amazon.awssdk.auth.credentials.StaticCredentialsProvider;
import software.amazon.awssdk.regions.Region;
import software.amazon.awssdk.services.s3.model.GetObjectRequest;
import software.amazon.awssdk.services.s3.model.NoSuchBucketException;
import software.amazon.awssdk.services.s3.model.ObjectIdentifier;
import software.amazon.awssdk.services.s3.model.HeadObjectRequest;
import software.amazon.awssdk.services.s3.model.HeadObjectResponse;
import software.amazon.awssdk.services.s3.model.PutObjectRequest;
import software.amazon.awssdk.services.s3.S3Configuration;
import software.amazon.awssdk.services.s3.S3Client;
import software.amazon.awssdk.services.s3.presigner.S3Presigner;
import software.amazon.awssdk.services.s3.presigner.model.GetObjectPresignRequest;
import software.amazon.awssdk.services.s3.presigner.model.PutObjectPresignRequest;

@Service
public class StorageService {
  private final AppProperties properties;
  @org.springframework.beans.factory.annotation.Value("${MINIO_BUCKET_PRIVATE:illamhelp-private}")
  private String privateBucket = "illamhelp-private";

  public StorageService(AppProperties properties) {
    this.properties = properties;
  }

  public PresignedPutTicket presignedPut(String bucket, String key, String contentType, long bytes, String checksumSha256) {
    Instant expiresAt = Instant.now().plus(Duration.ofMinutes(15));
    try (S3Presigner presigner = presigner()) {
      String checksum = Base64.getEncoder().encodeToString(HexFormat.of().parseHex(checksumSha256));
      PutObjectRequest request = PutObjectRequest.builder()
          .bucket(bucket)
          .key(key)
          .contentType(contentType)
          .contentLength(bytes)
          .ifNoneMatch("*")
          .tagging("illamhelp-upload=unconfirmed")
          .checksumSHA256(checksum)
          .metadata(Map.of("checksum-sha256", checksumSha256))
          .build();
      String url = presigner.presignPutObject(PutObjectPresignRequest.builder()
              .signatureDuration(Duration.ofMinutes(15))
              .putObjectRequest(request)
              .build())
          .url()
          .toString();
      Map<String, String> requiredHeaders = new LinkedHashMap<>();
      // The browser or native HTTP stack sets the signed Content-Length from the file body.
      requiredHeaders.put("Content-Type", contentType);
      requiredHeaders.put("If-None-Match", "*");
      requiredHeaders.put("x-amz-tagging", "illamhelp-upload=unconfirmed");
      requiredHeaders.put("x-amz-checksum-sha256", checksum);
      requiredHeaders.put("x-amz-meta-checksum-sha256", checksumSha256);
      return new PresignedPutTicket(url, expiresAt.toString(), requiredHeaders);
    }
  }

  public record ReviewCopy(String bucket, String key, String version, String sha256, String type, long size) {}

  public String reviewBucket(boolean document) {
    return document ? privateBucket : properties.minioApprovedBucket();
  }

  public ReviewCopy storeReviewCopy(boolean document, String key, java.nio.file.Path path, String sha, String type, long size) {
    String bucket = reviewBucket(document);
    if (!key.startsWith("review/")) throw new IllegalArgumentException("Expected a review key");
    try (var client = client()) {
      var result = client.putObject(PutObjectRequest.builder().bucket(bucket).key(key).ifNoneMatch("*")
          .contentType(type).contentLength(size).metadata(Map.of("checksum-sha256", sha))
          .checksumSHA256(Base64.getEncoder().encodeToString(HexFormat.of().parseHex(sha))).build(),
          software.amazon.awssdk.core.sync.RequestBody.fromFile(path));
      String version = result.versionId();
      if (version == null || version.isBlank() || "null".equals(version)) {
        client.deleteObject(r -> r.bucket(bucket).key(key));
        throw new IllegalStateException("Review storage must retain object versions");
      }
      return new ReviewCopy(bucket, key, version, sha, type, size);
    }
  }

  public boolean matchesReviewCopy(boolean document, ReviewCopy copy) {
    if (!(document ? privateBucket : properties.minioApprovedBucket()).equals(copy.bucket())
        || !copy.key().startsWith("review/")) return false;
    try (var client = client()) {
      var head = client.headObject(r -> r.bucket(copy.bucket()).key(copy.key()));
      return copy.version().equals(head.versionId()) && copy.type().equals(head.contentType())
          && copy.size() == head.contentLength() && copy.sha256().equals(head.metadata().get("checksum-sha256"));
    }
  }

  public PresignedGetTicket presignedGet(String bucket, String key, String version) {
    if (version == null || version.isBlank() || "null".equals(version) || !key.startsWith("review/")
        || !(bucket.equals(privateBucket) || bucket.equals(properties.minioApprovedBucket()))) {
      throw new IllegalArgumentException("A pinned review copy is required");
    }
    Duration lifetime = Duration.ofSeconds(60);
    Instant expiresAt = Instant.now().plus(lifetime);
    try (S3Presigner presigner = presigner()) {
      GetObjectRequest request = GetObjectRequest.builder().bucket(bucket).key(key)
          .versionId(version).responseCacheControl("private, no-store").build();
      String url = presigner.presignGetObject(GetObjectPresignRequest.builder()
              .signatureDuration(lifetime)
              .getObjectRequest(request)
              .build())
          .url()
          .toString();
      return new PresignedGetTicket(url, expiresAt.toString());
    }
  }

  public void confirmObject(String bucket, String key) {
    try (S3Client client = client()) {
      client.deleteObjectTagging(request -> request.bucket(bucket).key(key));
    }
  }

  public UploadedObject headObject(String bucket, String key) {
    try (S3Client client = client()) {
      HeadObjectResponse response = client.headObject(HeadObjectRequest.builder().bucket(bucket).key(key).build());
      return new UploadedObject(response.contentType(), response.contentLength(),
          response.metadata().get("checksum-sha256"), response.eTag());
    }
  }

  /** Remove one bounded page. Re-listing after partial progress also handles a lost acknowledgement. */
  public boolean eraseVersionPage(String bucket, String key) {
    try (S3Client client = client()) {
      var page = client.listObjectVersions(r -> r.bucket(bucket).prefix(key).maxKeys(32));
      if (page.isTruncated() == null || (page.isTruncated() && page.versions().isEmpty() && page.deleteMarkers().isEmpty())) {
        throw new IllegalStateException("Storage returned an incomplete version listing");
      }
      var objects = new ArrayList<ObjectIdentifier>();
      boolean quarantine = bucket.equals(properties.minioQuarantineBucket());
      for (var version : page.versions()) {
        if (matchesListedKey(key, version.key())) objects.add(eraseTarget(key, version.versionId(), quarantine));
      }
      for (var marker : page.deleteMarkers()) {
        if (matchesListedKey(key, marker.key())) objects.add(eraseTarget(key, marker.versionId(), false));
      }
      // The exact key sorts before longer keys that share its prefix.
      if (objects.isEmpty()) return true;
      var removed = client.deleteObjects(r -> r.bucket(bucket).delete(d -> d.objects(objects).quiet(false)));
      var confirmed = new HashSet<String>();
      for (var item : removed.deleted()) {
        if (key.equals(item.key())) confirmed.add(item.versionId());
      }
      if (!removed.errors().isEmpty() || objects.stream().anyMatch(item -> !confirmed.contains(item.versionId()))) {
        throw new IllegalStateException("Storage did not confirm erasure of every requested version");
      }
      // A page may end before maxKeys. Re-list from the beginning after removing this batch.
      return !page.isTruncated();
    } catch (NoSuchBucketException alreadyDeleted) {
      return true;
    }
  }

  private static boolean matchesListedKey(String key, String listed) {
    if (listed == null || listed.isBlank() || !listed.startsWith(key)) {
      throw new IllegalStateException("Storage returned an invalid key in the version listing");
    }
    return key.equals(listed);
  }

  private static ObjectIdentifier eraseTarget(String key, String version, boolean allowUnversioned) {
    // A key-only DELETE in a versioned bucket can add a marker and leave the bytes intact.
    // Only quarantine allows an absent ID. The literal S3 version "null" is an identifier.
    if (version == null ? !allowUnversioned : version.isBlank()) {
      throw new IllegalStateException("Storage omitted the version to erase");
    }
    return ObjectIdentifier.builder().key(key).versionId(version).build();
  }

  @FunctionalInterface
  public interface ObjectReader<T> {
    T read(InputStream input) throws IOException;
  }

  public <T> T readForScreening(String bucket, String key, ObjectReader<T> reader) throws IOException {
    try (S3Client client = client();
        var object = client.getObject(GetObjectRequest.builder().bucket(bucket).key(key)
            .overrideConfiguration(config -> config.apiCallTimeout(Duration.ofSeconds(60))
                .apiCallAttemptTimeout(Duration.ofSeconds(45))).build())) {
      try {
        return reader.read(object);
      } finally {
        object.abort();
      }
    }
  }

  public record UploadedObject(String contentType, Long contentLength, String checksumSha256, String etag) {
  }

  public record PresignedPutTicket(String uploadUrl, String expiresAt, Map<String, String> requiredHeaders) {
  }

  public record PresignedGetTicket(String downloadUrl, String downloadUrlExpiresAt) {
  }

  private S3Client client() {
    return S3Client.builder()
        .overrideConfiguration(config -> config.apiCallTimeout(Duration.ofSeconds(30)).apiCallAttemptTimeout(Duration.ofSeconds(10)))
        .endpointOverride(URI.create(properties.minioEndpoint()))
        .region(Region.of(properties.minioRegion()))
        .credentialsProvider(StaticCredentialsProvider.create(
            AwsBasicCredentials.create(properties.minioAccessKey(), properties.minioSecretKey())))
        .serviceConfiguration(S3Configuration.builder().pathStyleAccessEnabled(true).build())
        .build();
  }

  private S3Presigner presigner() {
    return S3Presigner.builder()
        .endpointOverride(URI.create(properties.minioEndpoint()))
        .region(Region.of(properties.minioRegion()))
        .credentialsProvider(StaticCredentialsProvider.create(
            AwsBasicCredentials.create(properties.minioAccessKey(), properties.minioSecretKey())))
        .serviceConfiguration(S3Configuration.builder().pathStyleAccessEnabled(true).build())
        .build();
  }
}
