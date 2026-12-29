package com.illamhelp.api.media;

import com.illamhelp.api.audit.AuditService;
import com.illamhelp.api.common.ApiException;
import com.illamhelp.api.events.InternalEventsService;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class MediaMutationService {
  private final MediaAssetRepository mediaAssetRepository;
  private final AuditService auditService;
  private final InternalEventsService internalEventsService;

  public MediaMutationService(MediaAssetRepository mediaAssetRepository, AuditService auditService,
      InternalEventsService internalEventsService) {
    this.mediaAssetRepository = mediaAssetRepository;
    this.auditService = auditService;
    this.internalEventsService = internalEventsService;
  }

  @Transactional
  public void recordUploadTicket(String userId, String mediaId, String profileUserId, String jobId, String purpose,
      String kind, String bucket, String objectKey, String contentType, Long fileSizeBytes, String checksumSha256) {
    if (mediaAssetRepository.lockUploadOwner(userId) == null) {
      throw new ApiException(HttpStatus.FORBIDDEN, "Sign in again to upload a file.");
    }
    if (mediaAssetRepository.outstandingUploadLimitReached(userId)) {
      throw new ApiException(HttpStatus.TOO_MANY_REQUESTS, "Finish your pending uploads before starting another.");
    }
    requireReviewCapacity(userId, "verification_document".equals(purpose));
    mediaAssetRepository.insertAsset(mediaId, userId, profileUserId, jobId, purpose, kind, bucket, objectKey, contentType,
        fileSizeBytes, checksumSha256);
    auditService.logEvent(userId, null, "media_upload_ticket_created", null,
        Map.of("mediaId", mediaId, "kind", kind, "purpose", purpose));
    internalEventsService.mediaUploadTicketIssued(userId, mediaId);
  }

  @Transactional
  public MediaService.MediaAssetRecord requestReview(String userId, String mediaId) {
    try {
      java.util.UUID.fromString(mediaId);
    } catch (IllegalArgumentException exception) {
      throw new ApiException(HttpStatus.BAD_REQUEST, "Invalid media ID");
    }
    // An appeal returns a rejected asset to the same backlog that upload tickets reserve.
    if (mediaAssetRepository.lockUploadOwner(userId) == null) {
      throw new ApiException(HttpStatus.NOT_FOUND, "Media not found");
    }
    var asset = ownedMediaForReview(userId, mediaId);
    if ("appeal_pending".equals(asset.state())) return asset;
    if (!asset.appealEligible()) {
      throw new ApiException(HttpStatus.CONFLICT, "A review is unavailable for this upload");
    }
    requireReviewCapacity(userId, false);
    int queued = mediaAssetRepository.enqueueOwnerAppeal(userId, mediaId);
    var updated = ownedMediaForReview(userId, mediaId);
    if (queued == 1) {
      auditService.logEvent(userId, null, "media_review_requested", null, Map.of("mediaId", mediaId));
    } else if (!"appeal_pending".equals(updated.state())) {
      throw new ApiException(HttpStatus.CONFLICT, "A review is unavailable for this upload");
    }
    return updated;
  }

  private void requireReviewCapacity(String userId, boolean verification) {
    if (mediaAssetRepository.reviewBacklogFull(userId, verification)) {
      throw new ApiException(HttpStatus.TOO_MANY_REQUESTS, "Your uploads are waiting for review. Try again after a review finishes.");
    }
  }

  private MediaService.MediaAssetRecord ownedMediaForReview(String userId, String mediaId) {
    Map<String, Object> asset = mediaAssetRepository.findOwnedMedia(userId, mediaId);
    if (asset == null || asset.isEmpty()) {
      throw new ApiException(HttpStatus.NOT_FOUND, "Media not found");
    }
    return MediaService.mediaAssetRecord(asset);
  }

  @Transactional
  public MediaService.MediaAssetRecord recordVerifiedCompletion(String userId, String mediaId, String normalizedEtag) {
    Map<String, Object> asset = mediaAssetRepository.completeUpload(userId, mediaId, normalizedEtag);
    if (asset == null || asset.isEmpty()) {
      return completedUpload(userId, mediaId, normalizedEtag);
    }
    mediaAssetRepository.enqueueTechnicalValidation(mediaId, "{\"source\":\"verified_upload\"}");
    auditService.logEvent(userId, null, "media_upload_completed", null,
        Map.of("mediaId", mediaId, "verifiedByHead", true));
    internalEventsService.mediaUploadCompleted(userId, mediaId);
    return MediaService.mediaAssetRecord(asset);
  }

  public MediaService.MediaAssetRecord completedUpload(String userId, String mediaId, String etag) {
    Map<String, Object> asset = mediaAssetRepository.findOwnedMedia(userId, mediaId);
    if (asset == null || asset.isEmpty()) throw new ApiException(HttpStatus.NOT_FOUND, "Media asset not found");
    String verified = (String) asset.get("completionEtag");
    if (verified == null || (etag != null && !verified.equals(etag))) {
      throw new ApiException(HttpStatus.CONFLICT, "Upload confirmation does not match. Choose the file again.");
    }
    return MediaService.mediaAssetRecord(asset);
  }
}
