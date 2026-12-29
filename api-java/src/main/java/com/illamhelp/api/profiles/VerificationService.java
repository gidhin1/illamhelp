package com.illamhelp.api.profiles;

import com.illamhelp.api.auth.StaffDecisionGuard;
import com.illamhelp.api.common.ApiException;
import com.illamhelp.api.common.AuthenticatedUser;
import com.illamhelp.api.common.ScopedListCursor;
import com.illamhelp.api.common.StaffWindow;
import com.illamhelp.api.audit.AuditService;
import com.illamhelp.api.notifications.NotificationService;
import jakarta.validation.constraints.NotBlank;
import java.util.List;
import java.util.Map;
import java.util.Locale;
import java.util.regex.Pattern;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionOperations;

@Service
public class VerificationService {
  static final int MAX_DOCUMENTS = 5;
  private static final long MAX_DOCUMENT_BYTES = 100L * 1024 * 1024;

  // Match the portal's String.trim(), including non-breaking spaces and the byte order mark.
  private static final Pattern NOTE_PADDING = Pattern.compile("^[\\p{Z}\\t-\\r\\uFEFF]+|[\\p{Z}\\t-\\r\\uFEFF]+\\z");
  private final VerificationRequestRepository verificationRequestRepository;
  private final AuditService auditService;
  private final ProfilesService profilesService;
  private final NotificationService notificationService;
  private final ScopedListCursor cursors;
  private final VerificationEvidence evidence;
  private final TransactionOperations transactions;
  private final StaffDecisionGuard guard;

  public VerificationService(
      VerificationRequestRepository verificationRequestRepository,
      AuditService auditService,
      ProfilesService profilesService,
      NotificationService notificationService, ScopedListCursor cursors,
      VerificationEvidence evidence, TransactionOperations transactions, StaffDecisionGuard guard) {
    this.verificationRequestRepository = verificationRequestRepository;
    this.auditService = auditService;
    this.profilesService = profilesService;
    this.notificationService = notificationService;
    this.cursors = cursors;
    this.evidence = evidence;
    this.transactions = transactions;
    this.guard = guard;
  }

  private static ApiException attachmentLimit() {
    return new ApiException(HttpStatus.BAD_REQUEST, "Choose up to 5 files totalling 100 MiB or less.",
        "VERIFICATION_ATTACHMENT_LIMIT");
  }

  @Transactional
  public VerificationRecord submit(String userId, SubmitVerificationInput body) {
    if (body.documentMediaIds() == null || body.documentMediaIds().isEmpty()) {
      throw new ApiException(HttpStatus.BAD_REQUEST, "At least one document media ID is required");
    }
    if (body.documentMediaIds().size() > MAX_DOCUMENTS) {
      throw attachmentLimit();
    }
    String[] mediaIds = body.documentMediaIds().toArray(String[]::new);
    verificationRequestRepository.lockSubject(userId);
    if (verificationRequestRepository.bookingEligible(userId)) {
      throw new ApiException(HttpStatus.CONFLICT, "Your Government ID is already approved. Refresh Verify.",
          "VERIFICATION_CURRENT");
    }
    List<Long> sizes = verificationRequestRepository.lockVerificationDocumentSizes(userId, mediaIds);
    if (sizes.size() != mediaIds.length) {
      throw new ApiException(HttpStatus.BAD_REQUEST,
          "Choose each completed verification document from your account only once.", "INVALID_DOCUMENT_SELECTION");
    }
    long remaining = MAX_DOCUMENT_BYTES;
    for (long bytes : sizes) {
      if (bytes > remaining) {
        throw attachmentLimit();
      }
      remaining -= bytes;
    }
    String documentType = body.documentType() == null || body.documentType().isBlank() ? "identity" : body.documentType().trim();
    VerificationRequestRepository.VerificationRecordRow record = verificationRequestRepository.insertRequest(
        userId, mediaIds, documentType, body.notes());
    if (record == null) {
      throw new ApiException(HttpStatus.CONFLICT,
          "You already have a request in review. Refresh Verify to see its status.", "VERIFICATION_PENDING");
    }
    auditService.logEvent(userId, userId, "verification_request_submitted", null,
        Map.of(
            "verificationRequestId", record.getId(),
            "documentType", record.getDocumentType(),
            "documentCount", mediaIds.length));
    return toRecord(record, false);
  }

  @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
  public VerificationRecord getMyVerification(String userId) {
    VerificationRequestRepository.VerificationRecordRow record = verificationRequestRepository.latestForUser(userId);
    return record == null ? null : toRecord(record, verificationRequestRepository.bookingEligible(userId));
  }

  @Transactional(isolation = Isolation.REPEATABLE_READ)
  public VerificationPage listForAdmin(AuthenticatedUser actor, String status, Integer limit, String cursorValue,
      String query, boolean newestFirst) {
    guard.requireDuty(actor, "verification");
    String actorUserId = actor.userId();
    int safeLimit = limit == null ? 50 : Math.max(1, Math.min(limit, 100));
    String term = query == null ? "" : query.strip().toLowerCase(Locale.ROOT);
    var window = new StaffWindow(cursors, actorUserId + "/verification/" + status + "/" + newestFirst + "/" + term,
        cursorValue);
    List<VerificationRecord> rows = verificationRequestRepository
        .listForAdmin(status, term, newestFirst, window.afterTime(), window.afterId(), safeLimit + 1, actorUserId)
        .stream()
        .map(this::toRecord)
        .toList();
    var page = window.slice(rows, safeLimit, VerificationRecord::createdAt, VerificationRecord::id);
    return new VerificationPage(page.items(), safeLimit, page.nextCursor(),
        verificationRequestRepository.countForAdmin(status, term, actorUserId));
  }

  public VerificationRecord review(String requestId, AuthenticatedUser actor, ReviewVerificationInput body) {
    guard.requireDuty(actor, "verification");
    if (body == null || body.assignmentId() == null) {
      throw new ApiException(HttpStatus.BAD_REQUEST, "Choose an assigned request.", "INVALID_INPUT");
    }
    VerificationRequestRepository.ReviewTargetRow existing = verificationRequestRepository.findReviewTarget(
        requestId, actor.userId(), body.assignmentId());
    if (existing == null) {
      auditService.reviewDenied(actor.userId(), "verification");
      throw new ApiException(HttpStatus.NOT_FOUND, "Verification request not found");
    }
    String currentStatus = existing.getStatus();
    if (!List.of("pending", "under_review").contains(currentStatus)) {
      throw new ApiException(HttpStatus.CONFLICT, "This request or its documents changed. Refresh and review again.");
    }
    String status = body.decision();
    if (!"approved".equals(status) && !"rejected".equals(status)) {
      throw new ApiException(HttpStatus.BAD_REQUEST, "Choose Approve or Reject.", "INVALID_INPUT");
    }
    String notes = body.notes() == null ? "" : body.notes();
    if (notes.length() > 1000) {
      throw new ApiException(HttpStatus.BAD_REQUEST, "Keep the note to 1,000 characters or fewer.", "INVALID_INPUT");
    }
    String trimmed = NOTE_PADDING.matcher(notes).replaceAll("");
    if ("rejected".equals(status) && trimmed.length() < 8) {
      throw new ApiException(HttpStatus.BAD_REQUEST,
          "Explain what the applicant needs to fix in at least 8 characters.", "INVALID_INPUT");
    }
    List<ReviewedVideo> videos = body.reviewedVideos() == null ? List.of() : body.reviewedVideos();
    // A video rejection needs the same storage and attachment checks as an approval.
    // A confirmed screening failure must be rejectable without opening the unsafe file.
    String proof = "approved".equals(status) || !videos.isEmpty() ? evidence.approvalProof(existing) : "[]";
    String confirmations = videos.isEmpty() ? "[]" : evidence.confirmations(videos);
    return transactions.execute(tx -> {
      guard.requireDuty(actor, "verification");
      return commitReview(requestId, actor.userId(), existing.getUserId(), status,
          trimmed.isEmpty() ? null : trimmed, proof, body.assignmentId(), confirmations);
    });
  }

  private VerificationRecord commitReview(String requestId, String actorUserId, String targetUserId,
      String status, String notes, String proof, String assignmentId, String confirmations) {
    verificationRequestRepository.lockSubject(targetUserId);
    VerificationRequestRepository.VerificationRecordRow record = verificationRequestRepository.reviewUpdate(
        requestId, actorUserId, status, notes, proof, assignmentId, confirmations);
    if (record == null) {
      throw new ApiException(HttpStatus.CONFLICT, "This request or its documents changed. Refresh and review again.");
    }
    if ("approved".equals(status)) {
      profilesService.setVerified(targetUserId, true);
      if ("government_id".equals(record.getDocumentType()) && verificationRequestRepository.bookingEligible(targetUserId)) {
        profilesService.notifyBookingResumption(targetUserId);
      }
    }
    auditService.logEvent(actorUserId, targetUserId, "verification_request_" + status, null,
        Map.of("verificationRequestId", requestId));
    boolean approved = "approved".equals(status);
    notificationService.create(
        targetUserId,
        approved ? "verification_approved" : "verification_rejected",
        approved ? "Your profile is verified" : "Verification not approved",
        approved
            ? "Your profile now shows a verified badge. Your documents stay private."
            : "Open Verify to read the reviewer’s notes and submit a new request.",
        Map.of("verificationRequestId", requestId, "decision", status));
    return toRecord(record);
  }

  private VerificationRecord toRecord(VerificationRequestRepository.VerificationRecordRow row) {
    return toRecord(row, null);
  }

  private VerificationRecord toRecord(VerificationRequestRepository.VerificationRecordRow row, Boolean bookingEligible) {
    return new VerificationRecord(
        row.getId(),
        row.getUserId(),
        row.getDocumentMediaIds() == null ? List.of() : List.of(row.getDocumentMediaIds()),
        row.getDocumentType(),
        row.getNotes(),
        row.getStatus(),
        row.getReviewerUserId(),
        row.getReviewerNotes(),
        row.getReviewedAt(),
        row.getCreatedAt(),
        row.getUpdatedAt(), bookingEligible, bookingEligible == null ? row.getAssignmentId() : null);
  }

  public record SubmitVerificationInput(String documentType, List<String> documentMediaIds, String notes) {
  }

  public record ReviewedVideo(
      @NotBlank @jakarta.validation.constraints.Pattern(regexp = "[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}") String mediaId,
      @NotBlank @jakarta.validation.constraints.Pattern(regexp = "[a-f0-9]{64}") String reviewedSha256) {}

  public record ReviewVerificationInput(String decision, String notes, String assignmentId,
      List<ReviewedVideo> reviewedVideos) {
  }

  public record VerificationRecord(String id, String userId, List<String> documentMediaIds, String documentType,
      String notes, String status, String reviewerUserId, String reviewerNotes, String reviewedAt, String createdAt,
      String updatedAt,
      @com.fasterxml.jackson.annotation.JsonInclude(com.fasterxml.jackson.annotation.JsonInclude.Include.NON_NULL)
      Boolean bookingEligible,
      @com.fasterxml.jackson.annotation.JsonInclude(com.fasterxml.jackson.annotation.JsonInclude.Include.NON_NULL)
      String assignmentId) {
  }

  public record VerificationPage(List<VerificationRecord> items, int limit, String nextCursor, long total) {
  }
}
