package com.illamhelp.api.media;

import com.illamhelp.api.common.ApiException;
import com.illamhelp.api.audit.AuditService;
import com.illamhelp.api.common.AuthenticatedUser;
import com.illamhelp.api.common.CursorPages;
import com.illamhelp.api.config.AppProperties;
import com.illamhelp.api.storage.StorageService;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.function.Function;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;

@Service
public class MediaService {
  private static final int MAX_ARRAY_RESULTS = 100;
  private final MediaAssetRepository mediaAssetRepository;
  private final AppProperties properties;
  private final StorageService storageService;
  private final MediaMutationService mediaMutationService;
  private final MediaAccessPolicy mediaAccessPolicy;
  private final AuditService audit;

  public MediaService(MediaAssetRepository mediaAssetRepository, AppProperties properties, StorageService storageService,
      MediaMutationService mediaMutationService, MediaAccessPolicy mediaAccessPolicy, AuditService audit) {
    this.audit = audit;
    this.mediaAssetRepository = mediaAssetRepository;
    this.properties = properties;
    this.storageService = storageService;
    this.mediaMutationService = mediaMutationService;
    this.mediaAccessPolicy = mediaAccessPolicy;
  }

  public MediaAssetRecord requestReview(String userId, String mediaId) {
    return mediaMutationService.requestReview(userId, mediaId);
  }

  public MediaPage<MediaAssetRecord> listMine(String userId, Integer limit, String cursorValue) {
    int pageSize = pageSize(limit);
    CursorPages.Cursor cursor = CursorPages.decode(cursorValue);
    List<Map<String, Object>> items = mediaAssetRepository.listMine(userId, cursor.createdAt(), cursor.id(), pageSize + 1);
    return mediaPage(items, pageSize, MediaService::mediaAssetRecord);
  }

  @org.springframework.transaction.annotation.Transactional
  public MediaPage<PublicMediaRecord> listProfileMedia(AuthenticatedUser viewer, String username, Integer limit,
      String cursorValue) {
    if (username == null || username.isBlank()) {
      throw new ApiException(HttpStatus.BAD_REQUEST, "profileUserId is required");
    }
    int pageSize = pageSize(limit);
    CursorPages.Cursor cursor = CursorPages.decode(cursorValue);
    String internalProfileUserId = mediaAssetRepository.findInternalUserIdByUsername(username);
    if (internalProfileUserId == null) {
      throw new ApiException(HttpStatus.NOT_FOUND, "Profile unavailable");
    }
    mediaAccessPolicy.requireCanViewProfileMedia(viewer, internalProfileUserId);
    List<Map<String, Object>> rows = mediaAssetRepository.listApprovedForProfile(internalProfileUserId,
        cursor.createdAt(), cursor.id(), pageSize + 1);
    var page = downloadableMediaPage(rows, pageSize);
    if (mediaAccessPolicy.isStaff(viewer)) {
      audit.logEvent(viewer.userId(), internalProfileUserId, "staff_profile_media_viewed", null, Map.of("count", page.items().size()));
    }
    return page;
  }

  @org.springframework.transaction.annotation.Transactional
  public MediaPage<PublicMediaRecord> listJobMedia(AuthenticatedUser viewer, String jobId, Integer limit,
      String cursorValue) {
    int pageSize = pageSize(limit);
    CursorPages.Cursor cursor = CursorPages.decode(cursorValue);
    mediaAccessPolicy.requireCanViewJobMedia(viewer, jobId);
    List<Map<String, Object>> rows = mediaAssetRepository.listApprovedForJob(jobId,
        cursor.createdAt(), cursor.id(), pageSize + 1);
    var page = downloadableMediaPage(rows, pageSize);
    if (mediaAccessPolicy.isStaff(viewer)) {
      audit.logEvent(viewer.userId(), null, "staff_job_media_viewed", null, Map.of("jobId", jobId, "count", page.items().size()));
    }
    return page;
  }

  public MediaPage<MediaAssetRecord> listVerificationDocuments(String userId, Integer limit, String cursorValue) {
    int pageSize = pageSize(limit);
    CursorPages.Cursor cursor = CursorPages.decode(cursorValue);
    List<Map<String, Object>> items = mediaAssetRepository.listVerificationDocuments(userId,
        cursor.createdAt(), cursor.id(), pageSize + 1);
    return mediaPage(items, pageSize, MediaService::mediaAssetRecord);
  }

  private MediaPage<PublicMediaRecord> downloadableMediaPage(List<Map<String, Object>> rows, int pageSize) {
    Map<String, Object> page = CursorPages.response(rows, pageSize, "createdAt");
    @SuppressWarnings("unchecked")
    List<Map<String, Object>> pageItems = (List<Map<String, Object>>) page.get("items");
    List<PublicMediaRecord> items = pageItems.stream().map(row -> {
      StorageService.PresignedGetTicket signed =
          storageService.presignedGet(String.valueOf(row.get("bucketName")), String.valueOf(row.get("objectKey")),
              string(row, "reviewVersion"));
      return new PublicMediaRecord(
          string(row, "id"),
          string(row, "ownerUserId"),
          string(row, "profileUserId"),
          string(row, "jobId"),
          string(row, "kind"),
          string(row, "purpose"),
          string(row, "contentType"),
          longValue(row, "fileSizeBytes"),
          string(row, "state"),
          string(row, "createdAt"),
          string(row, "updatedAt"),
          signed.downloadUrl(),
          signed.downloadUrlExpiresAt());
    }).toList();
    return new MediaPage<>(items, pageSize, (String) page.get("nextCursor"));
  }

  public UploadTicketResponse uploadTicket(String userId, UploadTicketInput body) {
    String mediaId = UUID.randomUUID().toString();
    String kind = body.kind();
    String contentType = body.contentType();
    String objectKey = userId + "/" + mediaId;
    String jobId = body.jobId();
    String purpose = normalizePurpose(body.purpose());
    String profileUserId = switch (purpose) {
      case "profile", "verification_document" -> userId;
      case "job" -> null;
      default -> throw new ApiException(HttpStatus.BAD_REQUEST, "Unsupported media purpose", "INVALID_INPUT");
    };
    if ("job".equals(purpose)) {
      mediaAccessPolicy.requireCanAttachJobMedia(userId, jobId);
    } else if (jobId != null && !jobId.isBlank()) {
      throw new ApiException(HttpStatus.BAD_REQUEST, "jobId is only supported for job media");
    }
    Long fileSizeBytes = body.fileSizeBytes();
    String checksumSha256 = body.checksumSha256();
    long maximum = "image".equals(kind) ? properties.mediaMaxImageBytes() : properties.mediaMaxVideoBytes();
    if (fileSizeBytes == null || fileSizeBytes < 1 || fileSizeBytes > maximum) {
      throw new ApiException(HttpStatus.BAD_REQUEST, "This file is outside the allowed size range. Choose a smaller file and try again.");
    }
    String allowed = switch (kind == null ? "" : kind) {
      case "image" -> properties.mediaAllowedImageTypes();
      case "video" -> properties.mediaAllowedVideoTypes();
      default -> "";
    };
    if (contentType == null || contentType.isBlank() || java.util.Arrays.stream(allowed.split(","))
        .map(String::trim).noneMatch(contentType::equals)) {
      throw new ApiException(HttpStatus.BAD_REQUEST, "Choose a supported photo or video format.");
    }
    if (checksumSha256 == null || !checksumSha256.matches("[0-9a-fA-F]{64}")) {
      throw new ApiException(HttpStatus.BAD_REQUEST, "Could not verify this file. Select it again.");
    }
    checksumSha256 = checksumSha256.toLowerCase(java.util.Locale.ROOT);
    StorageService.PresignedPutTicket signed = storageService.presignedPut(properties.minioQuarantineBucket(), objectKey, contentType,
        fileSizeBytes, checksumSha256);
    mediaMutationService.recordUploadTicket(userId, mediaId, profileUserId, jobId, purpose, kind, properties.minioQuarantineBucket(),
        objectKey, contentType, fileSizeBytes, checksumSha256);
    return new UploadTicketResponse(
        signed.uploadUrl(),
        signed.expiresAt(),
        signed.requiredHeaders(),
        mediaId,
        properties.minioQuarantineBucket(),
        objectKey);
  }

  public MediaAssetRecord complete(String userId, String mediaId, String etag) {
    Map<String, Object> existing = mediaAssetRepository.findOwnedAsset(userId, mediaId);
    if (existing == null || existing.isEmpty()) {
      throw new ApiException(HttpStatus.NOT_FOUND, "Media asset not found");
    }
    if (!"uploaded".equals(String.valueOf(existing.get("state")))) {
      return mediaMutationService.completedUpload(userId, mediaId, normalizeEtag(etag));
    }
    if (Boolean.TRUE.equals(existing.get("expired"))) {
      throw new ApiException(HttpStatus.CONFLICT, "This upload expired. Choose the file again.");
    }
    StorageService.UploadedObject uploaded;
    try {
      uploaded = storageService.headObject(String.valueOf(existing.get("bucketName")), String.valueOf(existing.get("objectKey")));
    } catch (RuntimeException exception) {
      throw new ApiException(HttpStatus.BAD_GATEWAY, "Failed to verify uploaded object in storage");
    }
    verifyUpload(existing, uploaded, etag);
    String normalizedEtag = normalizeEtag(uploaded.etag());
    if (normalizedEtag == null) throw new ApiException(HttpStatus.BAD_GATEWAY, "Could not verify the uploaded file. Try again.");
    try {
      storageService.confirmObject(String.valueOf(existing.get("bucketName")), String.valueOf(existing.get("objectKey")));
    } catch (RuntimeException failure) {
      throw new ApiException(HttpStatus.BAD_GATEWAY, "Could not confirm the uploaded file. Try again.");
    }
    return mediaMutationService.recordVerifiedCompletion(userId, mediaId, normalizedEtag);
  }

  private static <T> MediaPage<T> mediaPage(List<Map<String, Object>> rows, int pageSize,
      Function<Map<String, Object>, T> mapper) {
    Map<String, Object> page = CursorPages.response(rows, pageSize, "createdAt");
    @SuppressWarnings("unchecked")
    List<Map<String, Object>> pageItems = (List<Map<String, Object>>) page.get("items");
    return new MediaPage<>(pageItems.stream().map(mapper).toList(), pageSize, (String) page.get("nextCursor"));
  }

  static MediaAssetRecord mediaAssetRecord(Map<String, Object> row) {
    String reason = string(row, "rejectionReasonCode");
    return new MediaAssetRecord(
        string(row, "id"),
        string(row, "ownerUserId"),
        string(row, "profileUserId"),
        string(row, "jobId"),
        string(row, "kind"),
        string(row, "purpose"),
        string(row, "bucketName"),
        string(row, "objectKey"),
        string(row, "contentType"),
        longValue(row, "fileSizeBytes"),
        string(row, "checksumSha256"),
        string(row, "state"),
        string(row, "createdAt"),
        string(row, "updatedAt"), reason, rejectionMessage(reason, string(row, "kind"), string(row, "contactSecond")), Boolean.TRUE.equals(row.get("appealEligible")));
  }

  static String rejectionMessage(String reason, String kind, String second) {
    boolean video = "video".equals(kind);
    String medium = video ? "video" : "photo";
    String moment = video && second != null && second.matches("[0-9]{1,5}")
        ? " near " + Integer.parseInt(second) / 60 + String.format(java.util.Locale.ROOT, ":%02d", Integer.parseInt(second) % 60)
        : "";
    if (reason == null) {
      return null;
    }
    return switch (reason) {
      case "policy_contact_details" -> "This " + medium + " shows contact details" + moment
          + ". Cover them and upload it again.";
      case "policy_private_information" -> "This " + medium + " shows private information. Cover it and upload it again.";
      case "policy_prohibited_content" -> "This " + medium + " contains prohibited content. Choose another " + medium + ".";
      case "policy_unrelated_media" -> "This " + medium + " is unrelated to the work. Choose a " + medium + " that shows the work.";
      case "malware_detected" -> "This file failed the security scan. Upload a new copy from a trusted source.";
      case "technical_photo_format_mismatch" -> "The file does not match its photo format. Export it again as JPEG, PNG, or WebP and retry.";
      case "technical_video_too_long" -> "This video is longer than 60 seconds. Trim it to 60 seconds or less and upload it again.";
      case "technical_size_out_of_bounds" -> "This file is outside the allowed size range. Choose a smaller file and try again.";
      case "technical_unsupported_content_type" -> "This file type is unsupported. Choose a supported photo or video and try again.";
      default -> "This upload stays hidden. Contact support from Help if you have questions.";
    };
  }

  private void verifyUpload(Map<String, Object> expected, StorageService.UploadedObject uploaded, String suppliedEtag) {
    String expectedContentType = String.valueOf(expected.get("contentType")).toLowerCase();
    String actualContentType = uploaded.contentType() == null ? null : uploaded.contentType().split(";")[0].trim().toLowerCase();
    if (!expectedContentType.equals(actualContentType)) {
      throw new ApiException(HttpStatus.BAD_REQUEST, "Uploaded object content type mismatch");
    }
    long expectedSize = ((Number) expected.get("fileSizeBytes")).longValue();
    if (uploaded.contentLength() == null || expectedSize != uploaded.contentLength()) {
      throw new ApiException(HttpStatus.BAD_REQUEST, "Uploaded object size mismatch");
    }
    if (!String.valueOf(expected.get("checksumSha256")).equalsIgnoreCase(String.valueOf(uploaded.checksumSha256()))) {
      throw new ApiException(HttpStatus.BAD_REQUEST, "Uploaded object checksum metadata mismatch");
    }
    String expectedEtag = normalizeEtag(suppliedEtag);
    String actualEtag = normalizeEtag(uploaded.etag());
    if (expectedEtag != null && actualEtag != null && !expectedEtag.equals(actualEtag)) {
      throw new ApiException(HttpStatus.BAD_REQUEST, "Uploaded object etag mismatch");
    }
  }

  static String normalizeEtag(String etag) {
    return etag == null || etag.isBlank() ? null : etag.replace("\"", "").trim().toLowerCase();
  }

  private int pageSize(Integer limit) {
    return limit == null ? 50 : Math.max(1, Math.min(limit, MAX_ARRAY_RESULTS));
  }

  private String normalizePurpose(String purpose) {
    if (purpose == null || purpose.isBlank()) {
      throw new ApiException(HttpStatus.BAD_REQUEST, "Media purpose is required");
    }
    return purpose.trim().toLowerCase();
  }

  static String string(Map<String, Object> row, String key) {
    Object value = row.get(key);
    return value == null ? null : String.valueOf(value);
  }

  static Long longValue(Map<String, Object> row, String key) {
    Object value = row.get(key);
    if (value == null) {
      return null;
    }
    return value instanceof Number number ? number.longValue() : Long.valueOf(String.valueOf(value));
  }

  public record MediaPage<T>(List<T> items, int limit, String nextCursor) {
  }

  public record MediaAssetRecord(String id, String ownerUserId, String profileUserId, String jobId, String kind,
      String purpose, String bucketName, String objectKey, String contentType, Long fileSizeBytes,
      String checksumSha256, String state, String createdAt, String updatedAt,
      String rejectionReasonCode, String rejectionMessage, boolean appealEligible) {
  }

  public record PublicMediaRecord(String id, String ownerUserId, String profileUserId, String jobId, String kind,
      String purpose, String contentType, Long fileSizeBytes, String state, String createdAt, String updatedAt,
      String downloadUrl, String downloadUrlExpiresAt) {
  }

  public record UploadTicketInput(String kind, String contentType, Long fileSizeBytes, String checksumSha256,
      String originalFileName, String jobId, String purpose) {
  }

  public record UploadTicketResponse(String uploadUrl, String expiresAt, Map<String, String> requiredHeaders,
      String mediaId, String bucketName, String objectKey) {
  }
}
