package com.illamhelp.api.media;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.illamhelp.api.audit.AuditService;
import com.illamhelp.api.auth.StaffDecisionGuard;
import com.illamhelp.api.common.ApiException;
import com.illamhelp.api.common.AuthenticatedUser;
import com.illamhelp.api.common.JsonMaps;
import com.illamhelp.api.common.ScopedListCursor;
import com.illamhelp.api.common.StaffWindow;
import com.illamhelp.api.notifications.NotificationService;
import com.illamhelp.api.storage.StorageService;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionOperations;

@Service
public class MediaModerationService {
  private static final Set<String> STAGES = Set.of("technical_validation", "ai_review", "human_review");
  private static final Set<String> STATUSES = Set.of("pending", "running", "approved", "rejected", "error");
  private final MediaAssetRepository mediaAssetRepository;
  private final NotificationService notificationService;
  private final AuditService auditService;
  private final StorageService storageService;
  private final ObjectMapper objectMapper;
  private final MediaAutomatedModerationWorker automatedWorker;
  private final ScopedListCursor cursors;
  private final TransactionOperations transactions;
  private final StaffDecisionGuard guard;
  @org.springframework.beans.factory.annotation.Value("${illamhelp.manual-scanning-enabled:true}")
  private boolean manualScanningEnabled = true;

  public MediaModerationService(MediaAssetRepository mediaAssetRepository, NotificationService notificationService,
      AuditService auditService, StorageService storageService, ObjectMapper objectMapper,
      MediaAutomatedModerationWorker automatedWorker, ScopedListCursor cursors, TransactionOperations transactions,
      StaffDecisionGuard guard) {
    this.mediaAssetRepository = mediaAssetRepository;
    this.notificationService = notificationService;
    this.auditService = auditService;
    this.storageService = storageService;
    this.objectMapper = objectMapper;
    this.automatedWorker = automatedWorker;
    this.cursors = cursors;
    this.transactions = transactions;
    this.guard = guard;
  }

  @Transactional(isolation = Isolation.REPEATABLE_READ)
  public ModerationQueuePage listModerationQueue(AuthenticatedUser actor, String stage, String status, int limit, String query,
      boolean newestFirst, String cursor, String purpose) {
    guard.requireDuty(actor, "moderation");
    String actorUserId = actor.userId();
    validateFilter(stage, STAGES, "moderation stage");
    validateFilter(status, STATUSES, "moderation status");
    validateFilter(purpose, Set.of("job", "profile"), "media purpose");
    String term = query == null ? "" : query.strip().toLowerCase(Locale.ROOT);
    if (term.length() > 160) {
      throw new ApiException(HttpStatus.BAD_REQUEST, "Search must be 160 characters or fewer");
    }
    if (limit < 1 || limit > 100) {
      throw new ApiException(HttpStatus.BAD_REQUEST, "Choose a page size between 1 and 100");
    }
    var window = new StaffWindow(cursors, actorUserId + "/moderation/" + stage + "/" + status + "/" + purpose
        + "/" + newestFirst + "/" + term, cursor);
    var rows = mediaAssetRepository.listModerationQueue(stage, status, purpose, term, newestFirst,
        window.afterTime(), window.afterId(), limit + 1).stream().map(MediaModerationService::moderationQueueItem).toList();
    var page = window.slice(rows, limit, ModerationQueueItem::moderationCreatedAt, ModerationQueueItem::moderationJobId);
    long total = mediaAssetRepository.countModerationQueue(stage, status, purpose, term);
    auditService.logEvent(actorUserId, null, "media_review_queue_viewed", null, Map.of("count", page.items().size()));
    return new ModerationQueuePage(page.items(), limit, page.nextCursor(), total);
  }

  public ModerationDetails getModerationDetails(AuthenticatedUser actor, String mediaId, String verificationRequestId) {
    String duty = verificationRequestId == null ? "moderation" : "verification";
    guard.requireDuty(actor, duty);
    Map<String, Object> found = mediaAssetRepository.findModerationMedia(mediaId);
    if (found == null || found.isEmpty() || actor.userId().equals(MediaService.string(found, "ownerUserId"))) {
      auditService.reviewDenied(actor.userId(), duty);
      throw new ApiException(HttpStatus.NOT_FOUND, "Media asset not found");
    }
    boolean document = "verification_document".equals(found.get("purpose"));
    String assignment = document && verificationRequestId != null &&
        verificationRequestId.matches("(?i)[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}")
        ? mediaAssetRepository.verificationAssignment(verificationRequestId, mediaId, actor.userId()) : null;
    if (document != (verificationRequestId != null) || (document && assignment == null)) {
      auditService.reviewDenied(actor.userId(), duty);
      throw new ApiException(HttpStatus.NOT_FOUND, "Media asset not found");
    }
    String state = MediaService.string(found, "state");
    boolean permitted = document ? "approved".equals(state)
        : "human_review_pending".equals(state) || "appeal_pending".equals(state) || "approved".equals(state);
    var copy = permitted ? MediaReviewCopies.current(storageService, found) : null;
    // Storage runs outside the locks. Recheck the grant, case revision and exact
    // media binding together before issuing either a link or private metadata.
    return transactions.execute(tx -> {
      guard.requireDuty(actor, duty);
      lockReviewOwner(found);
      if (document && !assignment.equals(
          mediaAssetRepository.verificationAssignment(verificationRequestId, mediaId, actor.userId()))) {
        auditService.reviewDenied(actor.userId(), duty);
        throw new ApiException(HttpStatus.NOT_FOUND, "Media asset not found");
      }
      var current = mediaAssetRepository.findModerationMedia(mediaId);
      if (current == null || current.isEmpty() || !Objects.equals(found.get("ownerUserId"), current.get("ownerUserId"))
          || !Objects.equals(found.get("purpose"), current.get("purpose"))
          || !Objects.equals(found.get("state"), current.get("state"))
          || !Objects.equals(found.get("reviewProof"), current.get("reviewProof"))
          || !Objects.equals(found.get("checksumSha256"), current.get("checksumSha256"))
          || !Objects.equals(found.get("completionEtag"), current.get("completionEtag"))) {
        throw new ApiException(HttpStatus.CONFLICT, "The preview changed. Refresh the review queue.");
      }
      return preview(actor.userId(), mediaId, current, copy);
    });
  }

  private ModerationDetails preview(String actorUserId, String mediaId, Map<String, Object> found,
      StorageService.ReviewCopy copy) {
    var signed = copy == null ? new StorageService.PresignedGetTicket("", "")
        : storageService.presignedGet(copy.bucket(), copy.key(), copy.version());
    ModerationMedia media = new ModerationMedia(
        MediaService.string(found, "id"),
        MediaService.string(found, "ownerUserId"),
        MediaService.string(found, "profileUserId"),
        MediaService.string(found, "jobId"),
        MediaService.string(found, "kind"),
        MediaService.string(found, "purpose"),
        "", "",
        copy == null ? MediaService.string(found, "contentType") : copy.type(),
        copy == null ? MediaService.longValue(found, "fileSizeBytes") : Long.valueOf(copy.size()),
        copy == null ? "" : copy.sha256(),
        MediaService.string(found, "state"),
        found.get("moderationReasonCodes"),
        found.get("aiScores"),
        MediaService.string(found, "createdAt"),
        MediaService.string(found, "updatedAt"),
        signed.downloadUrl(),
        signed.downloadUrlExpiresAt());
    var details = new ModerationDetails(media, "verification_document".equals(media.purpose())
        ? List.of() : mediaAssetRepository.listModerationJobs(mediaId).stream()
        .map(MediaModerationService::moderationJob)
        .toList());
    auditService.logEvent(actorUserId, media.ownerUserId(), copy == null ? "media_review_preview_withheld" : "media_review_preview_issued", null, Map.of("mediaId", mediaId));
    return details;
  }

  public ProcessModerationResult processPendingJobs(AuthenticatedUser actor, ProcessModerationInput input) {
    guard.requireDuty(actor, "moderation");
    if (!manualScanningEnabled) throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "The scanner is unavailable. Try again shortly.");
    String actorUserId = actor.userId();
    int limit = processLimit(input);
    auditService.logEvent(actorUserId, null, "media_moderation_batch_requested", null, Map.of("limit", limit));
    int selected = 0;
    int processed = 0;
    int technicalApproved = 0;
    int technicalRejected = 0;
    int aiCompleted = 0;
    int errors = 0;
    for (int count = 0; count < limit; count++) {
      MediaAutomatedModerationWorker.Outcome outcome;
      try {
        outcome = automatedWorker.processNextWithGuard(() -> guard.requireDuty(actor, "moderation"));
      } catch (ApiException error) {
        if (error.status() == HttpStatus.FORBIDDEN) {
          auditService.logEvent(actorUserId, actorUserId, "media_moderation_batch_interrupted", null,
              Map.of("selected", selected, "processed", processed, "errors", errors, "reason", "staff_access_changed"));
        }
        throw error;
      }
      if (!outcome.selected()) {
        break;
      }
      selected++;
      processed += outcome.processed();
      technicalApproved += outcome.technicalApproved();
      technicalRejected += outcome.technicalRejected();
      aiCompleted += outcome.aiCompleted();
      errors += outcome.errors();
    }
    ProcessModerationResult result = new ProcessModerationResult(
        selected, processed, technicalApproved, technicalRejected, aiCompleted, errors);
    auditService.logEvent(actorUserId, actorUserId, "media_moderation_batch_processed", null,
        new HashMap<>(Map.of(
            "selected", result.selected(),
            "processed", result.processed(),
            "technicalApproved", result.technicalApproved(),
            "technicalRejected", result.technicalRejected(),
            "aiCompleted", result.aiCompleted(),
            "errors", result.errors())));
    return result;
  }

  public MediaService.MediaAssetRecord reviewMedia(AuthenticatedUser actor, String mediaId, ReviewMediaInput body) {
    guard.requireDuty(actor, "moderation");
    String decision = body == null ? null : body.decision();
    if (!"approved".equals(decision) && !"rejected".equals(decision)) {
      throw new ApiException(HttpStatus.BAD_REQUEST, "Unsupported media review decision");
    }
    String reasonCode = body.reasonCode();
    if ("approved".equals(decision) ? reasonCode != null : reasonCode == null || !Set.of(
        "policy_contact_details", "policy_private_information", "policy_prohibited_content",
        "policy_unrelated_media").contains(reasonCode)) {
      throw new ApiException(HttpStatus.BAD_REQUEST, "Choose a valid reason for the decision.");
    }
    var found = mediaAssetRepository.findModerationMedia(mediaId);
    if (found == null || found.isEmpty() || "verification_document".equals(found.get("purpose"))
        || actor.userId().equals(MediaService.string(found, "ownerUserId"))) {
      auditService.reviewDenied(actor.userId(), "moderation");
      throw new ApiException(HttpStatus.NOT_FOUND, "Media asset not found");
    }
    if ("video".equals(found.get("kind")) != body.playbackConfirmed()) {
      throw new ApiException(HttpStatus.CONFLICT, "Check the current preview and confirm video playback.");
    }
    var copy = MediaReviewCopies.current(storageService, found);
    String proof = MediaService.string(found, "reviewProof");
    if (copy == null || proof == null || !copy.sha256().equals(body.reviewedSha256())) {
      throw new ApiException(HttpStatus.CONFLICT, "A verified preview is required. Refresh the review queue.");
    }
    // Storage can be slow. Recheck the reviewer and the binding after both HEAD calls finish.
    return transactions.execute(status -> {
      guard.requireDuty(actor, "moderation");
      lockReviewOwner(found);
      return recordReview(actor.userId(), mediaId, body, copy, proof);
    });
  }

  private void lockReviewOwner(Map<String, Object> media) {
    // Match account deletion's lock order before locking the case, job or media for audit and notification.
    if (mediaAssetRepository.lockReviewOwner(MediaService.string(media, "ownerUserId")) == null) {
      throw new ApiException(HttpStatus.NOT_FOUND, "Media asset not found");
    }
  }

  private MediaService.MediaAssetRecord recordReview(String moderatorUserId, String mediaId, ReviewMediaInput body,
      StorageService.ReviewCopy copy, String proof) {
    String decision = body.decision();
    String reasonCode = body.reasonCode();
    String notes = body.notes() == null ? "" : body.notes();
    String moderationJobId = mediaAssetRepository.findPendingHumanReviewJobId(mediaId);
    if (moderationJobId == null || mediaAssetRepository.completeHumanReviewJob(moderationJobId, decision, moderatorUserId, reasonCode,
        json(Map.of("decision", decision, "reviewedBy", moderatorUserId, "reviewedSha256", copy.sha256(),
            "reviewVersion", copy.version(), "reviewProof", proof, "playbackConfirmed", body.playbackConfirmed(),
            "notes", notes))) == 0) {
      if (mediaAssetRepository.matchesCompletedReview(mediaId, decision, moderatorUserId, reasonCode, notes, proof)) {
        return MediaService.mediaAssetRecord(mediaAssetRepository.findModerationMedia(mediaId));
      }
      throw new ApiException(HttpStatus.CONFLICT, "No matching review is pending. Refresh the review queue.");
    }
    Map<String, Object> asset = mediaAssetRepository.updateHumanReviewState(mediaId, decision, reasonCode, proof);
    if (asset == null || asset.isEmpty()) {
      throw new ApiException(HttpStatus.CONFLICT, "This upload changed. Refresh the review queue.");
    }
    MediaService.MediaAssetRecord reviewedAsset = MediaService.mediaAssetRecord(asset);
    notificationService.create(reviewedAsset.ownerUserId(),
        "approved".equals(decision) ? "media_approved" : "media_rejected",
        "approved".equals(decision) ? "Media approved" : "Media rejected",
        "approved".equals(decision) ? "People with access can now see your photo or video." : reviewedAsset.rejectionMessage(),
        reasonCode == null ? Map.of("mediaId", mediaId) : Map.of("mediaId", mediaId, "reasonCode", reasonCode));
    auditService.logEvent(moderatorUserId, reviewedAsset.ownerUserId(),
        "media_human_review_decided", null,
        Map.of("mediaId", mediaId, "moderationJobId", moderationJobId, "decision", decision));
    return reviewedAsset;
  }

  private static ModerationQueueItem moderationQueueItem(Map<String, Object> row) {
    return new ModerationQueueItem(
        MediaService.string(row, "moderationJobId"),
        MediaService.string(row, "mediaId"),
        MediaService.string(row, "stage"),
        MediaService.string(row, "status"),
        MediaService.string(row, "reasonCode"),
        JsonMaps.instant(row, "moderationCreatedAt"),
        MediaService.string(row, "mediaState"),
        MediaService.string(row, "ownerUserId"),
        MediaService.string(row, "kind"),
        MediaService.string(row, "purpose"),
        MediaService.string(row, "contentType"),
        MediaService.longValue(row, "fileSizeBytes"),
        MediaService.string(row, "ownerDisplayName"));
  }

  private static ModerationJob moderationJob(Map<String, Object> row) {
    return new ModerationJob(
        MediaService.string(row, "id"),
        MediaService.string(row, "mediaAssetId"),
        MediaService.string(row, "stage"),
        MediaService.string(row, "status"),
        MediaService.string(row, "assignedModeratorUserId"),
        MediaService.string(row, "reasonCode"),
        row.get("details"),
        MediaService.string(row, "createdAt"),
        MediaService.string(row, "completedAt"));
  }

  private int processLimit(ProcessModerationInput input) {
    Integer limit = input == null ? null : input.limit();
    return limit == null ? 10 : Math.max(1, Math.min(limit, 20));
  }

  private void validateFilter(String value, Set<String> choices, String field) {
    if (value != null && !choices.contains(value)) {
      throw new ApiException(HttpStatus.BAD_REQUEST, "Unsupported " + field, "INVALID_INPUT");
    }
  }

  private String json(Map<String, Object> value) {
    try {
      return objectMapper.writeValueAsString(value);
    } catch (JsonProcessingException exception) {
      throw new IllegalStateException("Could not record the media decision", exception);
    }
  }

  public record ModerationQueuePage(List<ModerationQueueItem> items, int limit, String nextCursor, long total) {}

  public record ModerationQueueItem(String moderationJobId, String mediaId, String stage, String status,
      String reasonCode, String moderationCreatedAt, String mediaState, String ownerUserId, String kind,
      String purpose, String contentType, Long fileSizeBytes, String ownerDisplayName) {
  }

  public record ModerationDetails(ModerationMedia media, List<ModerationJob> moderationJobs) {
  }

  public record ModerationMedia(String id, String ownerUserId, String profileUserId, String jobId, String kind,
      String purpose, String bucketName, String objectKey, String contentType, Long fileSizeBytes,
      String checksumSha256, String state, Object moderationReasonCodes, Object aiScores, String createdAt,
      String updatedAt, String previewUrl, String previewUrlExpiresAt) {
  }

  public record ModerationJob(String id, String mediaAssetId, String stage, String status,
      String assignedModeratorUserId, String reasonCode, Object details, String createdAt, String completedAt) {
  }

  public record ReviewMediaInput(String decision, String reasonCode, String notes, String reviewedSha256,
      boolean playbackConfirmed) {
  }

  public record ProcessModerationInput(Integer limit) {
  }

  public record ProcessModerationResult(int selected, int processed, int technicalApproved, int technicalRejected,
      int aiCompleted, int errors) {
  }
}
