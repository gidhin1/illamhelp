package com.illamhelp.api.media;

import com.illamhelp.api.storage.StorageService;
import com.illamhelp.api.storage.StorageService.ReviewCopy;
import java.io.IOException;
import java.nio.file.Files;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;
import java.util.Map;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;

@Component
public class MediaReviewCopies {
  private final StorageService storage;
  private final MediaDerivativeEncoder encoder;

  private final JdbcClient db;

  MediaReviewCopies(StorageService storage, MediaDerivativeEncoder encoder, JdbcClient db) {
    this.db = db;
    this.storage = storage;
    this.encoder = encoder;
  }

  sealed interface Preparation {}
  record PreparedCopy(ReviewCopy copy) implements Preparation {}
  record VideoTooLong() implements Preparation {}

  // Only called after the malware scanner verifies this SHA. A replacement between
  // the two reads must never reach a decoder, even if it spoofs upload metadata.
  Preparation prepare(Map<String, Object> row, boolean formatMismatch) throws IOException {
    var directory = Files.createTempDirectory("illamhelp-review-");
    try {
      var input = directory.resolve("source");
      long size = ((Number) row.get("fileSizeBytes")).longValue();
      var digest = MessageDigest.getInstance("SHA-256");
      storage.readForScreening((String) row.get("bucketName"), (String) row.get("objectKey"), stream -> {
        try (var output = Files.newOutputStream(input)) {
          var buffer = new byte[32768];
          long remaining = size;
          for (int read; (read = stream.read(buffer)) != -1;) {
            if ((remaining -= read) < 0) throw new IOException("Upload length changed");
            digest.update(buffer, 0, read);
            output.write(buffer, 0, read);
          }
          if (remaining != 0) throw new IOException("Incomplete upload");
        }
        return null;
      });
      if (!HexFormat.of().formatHex(digest.digest()).equals(row.get("checksumSha256"))) {
        throw new IOException("Source checksum changed");
      }
      String type = (String) row.get("contentType");
      if (formatMismatch) {
        // Preserve an appeal path only for a safely decodable alternative photo type.
        try (var image = new javax.imageio.stream.FileImageInputStream(input.toFile())) {
          var readers = javax.imageio.ImageIO.getImageReaders(image);
          if (!readers.hasNext()) throw new IOException("Unknown photo format");
          var reader = readers.next();
          try {
            type = "image/" + reader.getFormatName().toLowerCase(java.util.Locale.ROOT);
          } finally {
            reader.dispose();
          }
        }
      }
      MediaDerivativeEncoder.Derivative copy;
      try {
        copy = encoder.encode(input, type);
      } catch (MediaDerivativeEncoder.SourceVideoTooLong overlong) {
        if (!"video".equals(row.get("kind")) || !sourceMatches(storage, row)) throw new IOException("Upload changed");
        return new VideoTooLong();
      }
      if (!sourceMatches(storage, row)) throw new IOException("Upload changed");
      String key = "review/" + java.util.UUID.randomUUID();
      db.sql("INSERT INTO media_copy_staging(object_key,bucket_name) VALUES (?,?)")
          .params(key, storage.reviewBucket(isDocument(row))).update();
      return new PreparedCopy(storage.storeReviewCopy(
          isDocument(row), key, copy.path(), copy.sha256(), copy.contentType(), copy.size()));
    } catch (NoSuchAlgorithmException impossible) {
      throw new IllegalStateException(impossible);
    } finally {
      try (var paths = Files.list(directory)) {
        for (var path : paths.toList()) Files.deleteIfExists(path);
      }
      Files.deleteIfExists(directory);
    }
  }

  // Consume the reservation in the same short transaction as bindReviewCopy.
  // Rollback leaves the reservation in place for the cleanup worker.
  void bound(ReviewCopy copy) {
    if (db.sql("DELETE FROM media_copy_staging WHERE object_key=? AND bucket_name=? AND NOT abandoned")
        .params(copy.key(), copy.bucket()).update() != 1) throw new IllegalStateException("Review copy expired");
  }

  private static boolean isDocument(Map<String, Object> row) {
    return "verification_document".equals(row.get("purpose"));
  }

  private static boolean sourceMatches(StorageService storage, Map<String, Object> row) {
    var source = storage.headObject((String) row.get("bucketName"), (String) row.get("objectKey"));
    return source.etag() != null && MediaService.normalizeEtag(source.etag()).equals(row.get("completionEtag"))
        && source.checksumSha256() != null && source.checksumSha256().equals(row.get("checksumSha256"))
        && source.contentLength() == ((Number) row.get("fileSizeBytes")).longValue()
        && source.contentType().split(";")[0].trim().equalsIgnoreCase((String) row.get("contentType"));
  }

  public static ReviewCopy current(StorageService storage, Map<String, Object> row) {
    if (row == null || row.get("reviewVersion") == null || row.get("screenedSha256") == null
        || !row.get("screenedSha256").equals(row.get("checksumSha256"))
        || row.get("screenedEtag") == null || !row.get("screenedEtag").equals(row.get("completionEtag"))) return null;
    var copy = new ReviewCopy((String) row.get("reviewBucket"), (String) row.get("reviewKey"),
        (String) row.get("reviewVersion"), (String) row.get("reviewSha256"),
        (String) row.get("reviewContentType"), ((Number) row.get("reviewSizeBytes")).longValue());
    try {
      return sourceMatches(storage, row) && storage.matchesReviewCopy(isDocument(row), copy) ? copy : null;
    } catch (software.amazon.awssdk.core.exception.SdkException unavailable) {
      return null;
    }
  }
}
