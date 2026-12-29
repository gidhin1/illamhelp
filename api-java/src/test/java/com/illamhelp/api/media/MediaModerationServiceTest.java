package com.illamhelp.api.media;

import static com.illamhelp.api.TestFixtures.properties;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.illamhelp.api.audit.AuditService;
import com.illamhelp.api.auth.StaffDecisionGuard;
import com.illamhelp.api.common.ApiException;
import com.illamhelp.api.common.AuthenticatedUser;
import com.illamhelp.api.notifications.NotificationService;
import com.illamhelp.api.storage.StorageService;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

class MediaModerationServiceTest {
  private final StaffDecisionGuard guard = mock(StaffDecisionGuard.class);
  private final AuthenticatedUser admin = new AuthenticatedUser("admin", "admin", List.of("admin"), "both", "admin");
  private final AuthenticatedUser staff = new AuthenticatedUser("staff", "staff", List.of("support"), "both", "staff");

  @Test
  void processesTechnicalValidationAndQueuesAiReviewUsingConfiguredPolicy() {
    MediaAssetRepository repository = mock(MediaAssetRepository.class);
    AuditService audit = mock(AuditService.class);
    MediaAutomatedModerationWorker service = worker(repository, audit);
    when(repository.claimNextAutomatedJob()).thenReturn(
        Map.of("id", "job", "mediaId", "media", "stage", "technical_validation"));
    when(repository.findTechnicalMedia("media")).thenReturn(Map.of("ownerUserId", "owner", "kind", "image",
        "contentType", "image/jpeg", "fileSizeBytes", 100L));

    assertThat(service.processNext().technicalApproved()).isEqualTo(1);
    verify(repository).approveModerationJob("job");
    verify(repository).enqueueModerationStage(org.mockito.ArgumentMatchers.eq("media"),
        org.mockito.ArgumentMatchers.eq("ai_review"), org.mockito.ArgumentMatchers.anyString());
    verify(audit).logEvent(org.mockito.ArgumentMatchers.isNull(), org.mockito.ArgumentMatchers.eq("owner"),
        org.mockito.ArgumentMatchers.eq("media_technical_validation_passed"),
        org.mockito.ArgumentMatchers.isNull(), any());
  }

  @Test
  void rejectsMediaThatViolatesConfiguredTechnicalContentPolicy() {
    MediaAssetRepository repository = mock(MediaAssetRepository.class);
    MediaAutomatedModerationWorker service = worker(repository, mock(AuditService.class));
    when(repository.claimNextAutomatedJob()).thenReturn(
        Map.of("id", "job", "mediaId", "media", "stage", "technical_validation"));
    when(repository.findTechnicalMedia("media")).thenReturn(Map.of("ownerUserId", "owner", "kind", "image",
        "contentType", "application/pdf", "fileSizeBytes", 100L));

    assertThat(service.processNext().technicalRejected()).isEqualTo(1);
    verify(repository).rejectTechnicalJob("job", "technical_unsupported_content_type");
    verify(repository).rejectTechnicalAsset("media", "technical_unsupported_content_type");
  }

  @Test
  void neverRoutesUnscreenedMediaToHumanReview() {
    MediaAssetRepository repository = mock(MediaAssetRepository.class);
    AuditService audit = mock(AuditService.class);
    MediaAutomatedModerationWorker service = worker(repository, audit);
    when(repository.claimNextAutomatedJob()).thenReturn(
        Map.of("id", "job", "mediaId", "media", "stage", "ai_review", "leaseToken", "lease", "attempts", 1));
    var row = Map.<String, Object>of(
        "ownerUserId", "owner", "objectKey", "uploads/call-now-phone.jpg", "contentType", "image/jpeg");
    when(repository.findAiMedia("media")).thenReturn(repositoryRow(row), repositoryRow(row));

    when(repository.lockScreeningLease("job", "lease")).thenReturn("job");
    assertThat(service.processNext().errors()).isOne();
    verify(repository).retryScreening("job", 1);
    verify(repository, org.mockito.Mockito.never()).enqueueModerationStage(any(), any(), any());
  }

  @Test
  void rejectsConfirmedMalwareAndNotifiesTheOwner() throws Exception {
    var repository = mock(MediaAssetRepository.class);
    var scanner = mock(ClamAvMediaScanner.class);
    var notifications = mock(NotificationService.class);
    var service = new MediaAutomatedModerationWorker(repository, mock(AuditService.class), new ObjectMapper(),
        properties(), mock(org.springframework.transaction.PlatformTransactionManager.class), scanner, notifications, mock(MediaReviewCopies.class));
    var asset = Map.<String, Object>of("ownerUserId", "owner");
    when(repository.claimNextAutomatedJob()).thenReturn(
        Map.of("id", "job", "mediaId", "media", "stage", "ai_review", "leaseToken", "lease", "attempts", 1));
    when(repository.findAiMedia("media")).thenReturn(asset);
    when(repository.lockScreeningLease("job", "lease")).thenReturn("job");
    when(scanner.scan(asset)).thenReturn(new ClamAvMediaScanner.Screening(ClamAvMediaScanner.Result.INFECTED));

    assertThat(service.processNext().technicalRejected()).isEqualTo(1);
    verify(repository).rejectTechnicalAsset("media", "malware_detected");
    verify(notifications).create("owner", "media_rejected", "Media rejected",
        "This file failed the security scan. Upload a new copy from a trusted source.",
        Map.of("mediaId", "media", "reasonCode", "malware_detected"));
  }

  @Test
  void discardsLateScannerRejectionIfAnotherJobAlreadyFinalizedTheUpload() throws Exception {
    var repository = mock(MediaAssetRepository.class);
    var scanner = mock(ClamAvMediaScanner.class);
    var notifications = mock(NotificationService.class);
    var service = new MediaAutomatedModerationWorker(repository, mock(AuditService.class), new ObjectMapper(),
        properties(), mock(org.springframework.transaction.PlatformTransactionManager.class), scanner, notifications, mock(MediaReviewCopies.class));
    var asset = Map.<String, Object>of("ownerUserId", "owner");
    when(repository.claimNextAutomatedJob()).thenReturn(
        Map.of("id", "job", "mediaId", "media", "stage", "ai_review", "leaseToken", "lease", "attempts", 1));
    when(repository.findAiMedia("media")).thenReturn(asset).thenReturn(Map.of());
    when(repository.lockScreeningLease("job", "lease")).thenReturn("job");
    when(scanner.scan(asset)).thenReturn(new ClamAvMediaScanner.Screening(ClamAvMediaScanner.Result.INFECTED));

    assertThat(service.processNext().errors()).isOne();
    verify(repository).markModerationJobError("job");
    verify(repository, org.mockito.Mockito.never()).rejectTechnicalAsset(any(), any());
    verifyNoInteractions(notifications);
  }

  @Test
  void rejectsAConfirmedFormatMismatchWithSafeCopy() throws Exception {
    var repository = mock(MediaAssetRepository.class);
    var scanner = mock(ClamAvMediaScanner.class);
    var notifications = mock(NotificationService.class);
    var copies = mock(MediaReviewCopies.class);
    when(copies.prepare(any(), org.mockito.ArgumentMatchers.eq(true))).thenReturn(
        new MediaReviewCopies.PreparedCopy(new StorageService.ReviewCopy("approved","review/one","pin","sha","image/jpeg",3)));
    when(repository.bindReviewCopy("media",null,null,"approved","review/one","pin","sha","image/jpeg",3,null)).thenReturn(1);
    var service = new MediaAutomatedModerationWorker(repository, mock(AuditService.class), new ObjectMapper(),
        properties(), mock(org.springframework.transaction.PlatformTransactionManager.class), scanner, notifications, copies);
    var asset = Map.<String, Object>of("ownerUserId", "owner");
    when(repository.claimNextAutomatedJob()).thenReturn(
        Map.of("id", "job", "mediaId", "media", "stage", "ai_review", "leaseToken", "lease", "attempts", 1));
    when(repository.findAiMedia("media")).thenReturn(asset);
    when(repository.lockScreeningLease("job", "lease")).thenReturn("job");
    when(scanner.scan(asset)).thenReturn(new ClamAvMediaScanner.Screening(ClamAvMediaScanner.Result.CLEAN,
        Map.of("photoValidation", "format_mismatch")));

    assertThat(service.processNext().technicalRejected()).isEqualTo(1);
    verify(repository).rejectTechnicalAsset("media", "technical_photo_format_mismatch");
    verify(notifications).create("owner", "media_rejected", "Media rejected",
        "The file does not match its photo format. Export it again as JPEG, PNG, or WebP and retry.",
        Map.of("mediaId", "media", "reasonCode", "technical_photo_format_mismatch"));
  }

  @ParameterizedTest
  @DisplayName("TC-MOD-001-A TC-MOD-001-B TC-MOD-003-B Only current and verified sources can fail duration")
  @ValueSource(strings = {"verified", "lost lease", "changed asset", "replaced object", "bad digest",
      "head outage", "encoder outage", "unverified scan"})
  void guardsDurationRejections(String scenario) throws Exception {
    var repository = mock(MediaAssetRepository.class);
    var scanner = mock(ClamAvMediaScanner.class);
    var notifications = mock(NotificationService.class);
    var storage = mock(StorageService.class);
    var encoder = mock(MediaDerivativeEncoder.class);
    var copies = new MediaReviewCopies(storage, encoder, mock(org.springframework.jdbc.core.simple.JdbcClient.class));
    var service = new MediaAutomatedModerationWorker(repository, mock(AuditService.class), new ObjectMapper(),
        properties(), mock(org.springframework.transaction.PlatformTransactionManager.class), scanner, notifications, copies);
    byte[] source = {1, 2, 3};
    String hash = java.util.HexFormat.of().formatHex(java.security.MessageDigest.getInstance("SHA-256").digest(source));
    var asset = Map.<String, Object>of("ownerUserId", "owner", "kind", "video", "purpose", "profile",
        "bucketName", "quarantine", "objectKey", "key", "fileSizeBytes", 3L, "contentType", "video/mp4",
        "checksumSha256", hash, "completionEtag", "tag");
    when(repository.claimNextAutomatedJob()).thenReturn(
        Map.of("id", "job", "mediaId", "media", "stage", "ai_review", "leaseToken", "lease", "attempts", 1));
    when(repository.findAiMedia("media")).thenReturn(asset)
        .thenReturn("changed asset".equals(scenario) ? Map.of("completionEtag", "other") : asset);
    if (!"lost lease".equals(scenario)) when(repository.lockScreeningLease("job", "lease")).thenReturn("job");
    when(scanner.scan(asset)).thenReturn(new ClamAvMediaScanner.Screening("unverified scan".equals(scenario)
        ? ClamAvMediaScanner.Result.UNVERIFIED : ClamAvMediaScanner.Result.CLEAN,
        Map.of("videoFrames", "outside_screening_limits")));
    when(storage.readForScreening(any(), any(), any())).thenAnswer(call -> {
      StorageService.ObjectReader<?> reader = call.getArgument(2);
      return reader.read(new java.io.ByteArrayInputStream("bad digest".equals(scenario) ? new byte[3] : source));
    });
    when(encoder.encode(any(), any())).thenThrow("encoder outage".equals(scenario)
        ? new java.io.IOException("timeout") : new MediaDerivativeEncoder.SourceVideoTooLong());
    if ("head outage".equals(scenario)) {
      when(storage.headObject("quarantine", "key")).thenThrow(new IllegalStateException("unavailable"));
    } else {
      when(storage.headObject("quarantine", "key")).thenReturn(new StorageService.UploadedObject(
          "video/mp4", 3L, hash, "replaced object".equals(scenario) ? "other" : "tag"));
    }
    var result = service.processNext();
    if ("verified".equals(scenario)) {
      assertThat(result.technicalRejected()).isOne();
      verify(repository).rejectTechnicalJob("job", "technical_video_too_long");
      verify(repository).rejectTechnicalAsset("media", "technical_video_too_long");
      verify(notifications).create("owner", "media_rejected", "Media rejected",
          "This video is longer than 60 seconds. Trim it to 60 seconds or less and upload it again.",
          Map.of("mediaId", "media", "reasonCode", "technical_video_too_long"));
    } else {
      assertThat(result.errors()).isOne();
      if ("lost lease".equals(scenario)) verify(repository, org.mockito.Mockito.never()).retryScreening(any(), org.mockito.ArgumentMatchers.anyInt());
      else verify(repository).retryScreening("job", 1);
      if ("bad digest".equals(scenario) || "unverified scan".equals(scenario)) verifyNoInteractions(encoder);
      verify(repository, org.mockito.Mockito.never()).rejectTechnicalAsset(any(), any());
      verifyNoInteractions(notifications);
    }
    verify(repository, org.mockito.Mockito.never()).enqueueModerationStage(any(), any(), any());
  }

  @Test
  void reschedulesUnavailableScannerWithoutRejectingOrNotifying() throws Exception {
    var repository = mock(MediaAssetRepository.class);
    var scanner = mock(ClamAvMediaScanner.class);
    var notifications = mock(NotificationService.class);
    var service = new MediaAutomatedModerationWorker(repository, mock(AuditService.class), new ObjectMapper(),
        properties(), mock(org.springframework.transaction.PlatformTransactionManager.class), scanner, notifications, mock(MediaReviewCopies.class));
    var asset = Map.<String, Object>of("ownerUserId", "owner");
    when(repository.claimNextAutomatedJob()).thenReturn(
        Map.of("id", "job", "mediaId", "media", "stage", "ai_review", "leaseToken", "lease", "attempts", 2));
    when(repository.findAiMedia("media")).thenReturn(asset);
    when(repository.lockScreeningLease("job", "lease")).thenReturn("job");
    when(scanner.scan(asset)).thenThrow(new java.io.IOException("timeout"));

    assertThat(service.processNext().errors()).isEqualTo(1);
    verify(repository).retryScreening("job", 5);
    verifyNoInteractions(notifications);
  }

  @Test
  void returnsSafeRejectionCopyForTheOwner() {
    var asset = MediaService.mediaAssetRecord(Map.of("state", "rejected", "rejectionReasonCode", "malware_detected"));
    assertThat(asset.rejectionReasonCode()).isEqualTo("malware_detected");
    assertThat(asset.rejectionMessage()).contains("failed the security scan");
  }

  @Test
  void marksClaimedJobAsErrorWhenAssetDisappearsDuringProcessing() {
    MediaAssetRepository repository = mock(MediaAssetRepository.class);
    MediaAutomatedModerationWorker service = worker(repository, mock(AuditService.class));
    when(repository.claimNextAutomatedJob()).thenReturn(
        Map.of("id", "job", "mediaId", "missing", "stage", "technical_validation"));
    when(repository.findTechnicalMedia("missing")).thenReturn(Map.of());

    MediaAutomatedModerationWorker.Outcome outcome = service.processNext();

    assertThat(outcome.selected()).isTrue();
    assertThat(outcome.processed()).isZero();
    assertThat(outcome.errors()).isEqualTo(1);
    verify(repository).markModerationJobError("job");
  }

  @Test
  void returnsIdleOutcomeWithoutWritesWhenModerationQueueIsEmpty() {
    MediaAssetRepository repository = mock(MediaAssetRepository.class);
    AuditService audit = mock(AuditService.class);
    MediaAutomatedModerationWorker service = worker(repository, audit);
    when(repository.claimNextAutomatedJob()).thenReturn(Map.of());

    assertThat(service.processNext().selected()).isFalse();

    verify(repository).claimNextAutomatedJob();
    verifyNoInteractions(audit);
  }

  private void screened(MediaAssetRepository repository, StorageService storage) {
    var fields = new java.util.HashMap<String,Object>();
    fields.put("reviewProof","proof");
    fields.put("ownerUserId","owner");
    fields.putAll(Map.of("bucketName","quarantine", "objectKey","file","fileSizeBytes",5L,"contentType","image/png",
        "checksumSha256","source","completionEtag","tag","state","human_review_pending","purpose","profile"));
    fields.putAll(Map.of("screenedSha256","source","screenedEtag","tag","reviewBucket","approved","reviewKey","review/key",
        "reviewVersion","pin","reviewSha256","sha","reviewContentType","image/jpeg","reviewSizeBytes",3L));
    when(repository.findModerationMedia("media")).thenReturn(fields);
    when(storage.headObject("quarantine","file")).thenReturn(new StorageService.UploadedObject("image/png",5L,"source","tag"));
    when(storage.matchesReviewCopy(false, new StorageService.ReviewCopy("approved","review/key","pin","sha","image/jpeg",3))).thenReturn(true);
  }

  @Test
  void unscannedOrReplacedFileNeverYieldsPreviewOrApproval() {
    var repository = mock(MediaAssetRepository.class);
    var storage = mock(StorageService.class);
    var service = service(repository, mock(NotificationService.class), mock(AuditService.class), storage);
    when(repository.lockReviewOwner("owner")).thenReturn("owner");
    when(repository.findModerationMedia("media")).thenReturn(Map.of("state","human_review_pending", "ownerUserId","owner"));
    assertThat(service.getModerationDetails(staff,"media",null).media().previewUrl()).isEmpty();
    screened(repository, storage);
    when(storage.headObject("quarantine","file")).thenReturn(new StorageService.UploadedObject("image/png",5L,"source","other"));
    assertThat(service.getModerationDetails(staff,"media",null).media().previewUrl()).isEmpty();
    assertThatThrownBy(() -> service.reviewMedia(staff,"media",new MediaModerationService.ReviewMediaInput(
        "approved",null,null,"sha", false))).isInstanceOf(ApiException.class);
    screened(repository,storage);
    when(storage.matchesReviewCopy(org.mockito.ArgumentMatchers.eq(false),any())).thenReturn(false);
    assertThat(service.getModerationDetails(staff,"media",null).media().previewUrl()).isEmpty();
    verify(storage,org.mockito.Mockito.never()).presignedGet(any(),any(),any());
    for (String reason : List.of("", "manual", "policy_unknown")) {
      assertThatThrownBy(() -> service.reviewMedia(staff,"media",new MediaModerationService.ReviewMediaInput(
          "rejected",reason,null,"sha", false))).hasMessageContaining("valid reason");
    }
  }

  @Test
  void disappearingOwnerStopsPreviewBeforeTheFinalMediaLock() {
    var repository = mock(MediaAssetRepository.class);
    var storage = mock(StorageService.class);
    var service = service(repository, mock(NotificationService.class), mock(AuditService.class), storage);
    screened(repository, storage);
    assertThatThrownBy(() -> service.getModerationDetails(staff, "media", null))
        .hasMessageContaining("Media asset not found");
    verify(repository).lockReviewOwner("owner");
    verify(repository).findModerationMedia("media");
    assertThatThrownBy(() -> service.reviewMedia(staff, "media",
        new MediaModerationService.ReviewMediaInput("approved", null, null, "sha", false)))
        .hasMessageContaining("Media asset not found");
    verify(repository, org.mockito.Mockito.never()).findPendingHumanReviewJobId("media");
    verify(storage, org.mockito.Mockito.never()).presignedGet(any(), any(), any());
  }

  @Test
  void returnsModerationDetailsWithPreviewUrlNamesExpectedByAdminClient() {
    MediaAssetRepository repository = mock(MediaAssetRepository.class);
    StorageService storage = mock(StorageService.class);
    MediaModerationService service = service(repository, mock(NotificationService.class),
        mock(AuditService.class), storage);
    screened(repository, storage);
    when(repository.lockReviewOwner("owner")).thenReturn("owner");
    when(repository.listModerationJobs("media")).thenReturn(List.of());
    when(storage.presignedGet("approved", "review/key", "pin")).thenReturn(
        new StorageService.PresignedGetTicket("signed", "expires"));

    MediaModerationService.ModerationMedia media = service.getModerationDetails(staff, "media", null).media();

    assertThat(media.previewUrl()).isEqualTo("signed");
    assertThat(media.previewUrlExpiresAt()).isEqualTo("expires");
  }

  @Test
  void moderationQueueBoundsLimitAndRejectsUnknownFilters() {
    MediaAssetRepository repository = mock(MediaAssetRepository.class);
    MediaModerationService service = service(repository, mock(NotificationService.class),
        mock(AuditService.class), mock(StorageService.class));
    when(repository.listModerationQueue("human_review", "pending", null, "sample case", true, null, null, 101)).thenReturn(List.of());

    assertThat(service.listModerationQueue(staff, "human_review", "pending", 100, " Sample Case ", true, null, null).items()).isEmpty();
    verify(repository).listModerationQueue("human_review", "pending", null, "sample case", true, null, null, 101);
    assertThatThrownBy(() -> service.listModerationQueue(staff, null, null, 101, "", true, null, null))
        .isInstanceOf(ApiException.class).hasMessageContaining("page size");
    assertThatThrownBy(() -> service.listModerationQueue(staff, null, null, 1, "", true, null, "verification_document"))
        .isInstanceOf(ApiException.class).hasMessageContaining("media purpose");
    assertThatThrownBy(() -> service.listModerationQueue(staff, "manual", "pending", 10, "", false, null, null))
        .isInstanceOf(ApiException.class).hasMessage("Unsupported moderation stage");
    assertThatThrownBy(() -> service.listModerationQueue(staff, "human_review", "done", 10, "", false, null, null))
        .isInstanceOf(ApiException.class).hasMessage("Unsupported moderation status");
    assertThatThrownBy(() -> service.listModerationQueue(staff, null, "pending", 10, "a".repeat(161), false, null, null))
        .isInstanceOf(ApiException.class).hasMessage("Search must be 160 characters or fewer");
  }

  @Test
  void appliesHumanReviewAndRejectsInvalidDecision() {
    MediaAssetRepository repository = mock(MediaAssetRepository.class);
    NotificationService notifications = mock(NotificationService.class);
    var storage = mock(StorageService.class);
    screened(repository, storage);
    MediaModerationService service = service(repository, notifications, mock(AuditService.class), storage);
    when(repository.lockReviewOwner("owner")).thenReturn("owner");
    when(repository.findPendingHumanReviewJobId("media")).thenReturn("review");
    when(repository.completeHumanReviewJob(org.mockito.ArgumentMatchers.eq("review"), org.mockito.ArgumentMatchers.eq("approved"),
        org.mockito.ArgumentMatchers.eq("admin"), org.mockito.ArgumentMatchers.isNull(), anyString())).thenReturn(1);
    when(repository.updateHumanReviewState("media", "approved", null, "proof")).thenReturn(Map.of("ownerUserId", "owner"));

    assertThat(service.reviewMedia(admin, "media", new MediaModerationService.ReviewMediaInput("approved", null, null, "sha", false))
        .ownerUserId()).isEqualTo("owner");
    verify(notifications).create(org.mockito.ArgumentMatchers.eq("owner"),
        org.mockito.ArgumentMatchers.eq("media_approved"), anyString(), anyString(), any());
    assertThatThrownBy(() -> service.reviewMedia(admin, "media",
        new MediaModerationService.ReviewMediaInput("perhaps", null, null, "sha", false)))
        .isInstanceOf(ApiException.class).hasMessage("Unsupported media review decision");
  }

  @Test
  void withdrawnStaffAccessStopsTheReviewAfterStorageChecks() {
    var repository = mock(MediaAssetRepository.class);
    var storage = mock(StorageService.class);
    var notifications = mock(NotificationService.class);
    var audit = mock(AuditService.class);
    screened(repository, storage);
    var service = service(repository, notifications, audit, storage);
    var denied = new ApiException(org.springframework.http.HttpStatus.FORBIDDEN, "Access withdrawn");
    org.mockito.Mockito.doNothing().doThrow(denied).when(guard).requireDuty(staff, "moderation");

    assertThatThrownBy(() -> service.reviewMedia(staff, "media",
        new MediaModerationService.ReviewMediaInput("approved", null, null, "sha", false))).isSameAs(denied);
    var order = org.mockito.Mockito.inOrder(storage, guard);
    order.verify(storage).headObject("quarantine", "file");
    order.verify(storage).matchesReviewCopy(org.mockito.ArgumentMatchers.eq(false), any());
    order.verify(guard).requireDuty(staff, "moderation");
    verify(repository).findModerationMedia("media");
    org.mockito.Mockito.verifyNoMoreInteractions(repository);
    verifyNoInteractions(notifications, audit);
  }

  @Test
  void lostHumanReviewRaceDoesNotNotifyOwner() {
    MediaAssetRepository repository = mock(MediaAssetRepository.class);
    NotificationService notifications = mock(NotificationService.class);
    var storage = mock(StorageService.class);
    screened(repository, storage);
    MediaModerationService service = service(repository, notifications, mock(AuditService.class), storage);
    when(repository.lockReviewOwner("owner")).thenReturn("owner");
    when(repository.findPendingHumanReviewJobId("media")).thenReturn("review");
    when(repository.completeHumanReviewJob(org.mockito.ArgumentMatchers.eq("review"), org.mockito.ArgumentMatchers.eq("approved"),
        org.mockito.ArgumentMatchers.eq("admin"), org.mockito.ArgumentMatchers.isNull(), anyString())).thenReturn(0);

    assertThatThrownBy(() -> service.reviewMedia(admin, "media",
        new MediaModerationService.ReviewMediaInput("approved", null, null, "sha", false)))
        .isInstanceOf(ApiException.class).hasMessage("No matching review is pending. Refresh the review queue.");
    verifyNoInteractions(notifications);
  }

  @Test
  void batchDelegatesEachClaimToShortTransactionalWorker() {
    MediaAssetRepository repository = mock(MediaAssetRepository.class);
    MediaAutomatedModerationWorker worker = mock(MediaAutomatedModerationWorker.class);
    when(worker.processNextWithGuard(any())).thenReturn(
        new MediaAutomatedModerationWorker.Outcome(true, 1, 1, 0, 0, 0),
        new MediaAutomatedModerationWorker.Outcome(false, 0, 0, 0, 0, 0));
    MediaModerationService service = service(repository, mock(NotificationService.class),
        mock(AuditService.class), mock(StorageService.class), worker);

    MediaModerationService.ProcessModerationResult result =
        service.processPendingJobs(admin, new MediaModerationService.ProcessModerationInput(10));
    assertThat(result.selected()).isEqualTo(1);
    assertThat(result.processed()).isEqualTo(1);
    verify(worker, org.mockito.Mockito.times(2)).processNextWithGuard(any());
  }

  @Test
  void schedulerProcessesConfiguredBatchAndStopsWhenQueueIsEmpty() {
    MediaAutomatedModerationWorker worker = mock(MediaAutomatedModerationWorker.class);
    when(worker.processNext()).thenReturn(
        new MediaAutomatedModerationWorker.Outcome(true, 1, 0, 0, 1, 0),
        new MediaAutomatedModerationWorker.Outcome(false, 0, 0, 0, 0, 0));

    new MediaModerationScheduler(worker, true, 10).processPendingJobs();

    verify(worker, org.mockito.Mockito.times(2)).processNext();
  }

  @Test
  void disabledSchedulerDoesNotPollModerationQueue() {
    MediaAutomatedModerationWorker worker = mock(MediaAutomatedModerationWorker.class);

    new MediaModerationScheduler(worker, false, 10).processPendingJobs();

    verifyNoInteractions(worker);
  }

  private MediaModerationService service(MediaAssetRepository repository, NotificationService notifications,
      AuditService audit, StorageService storage) {
    return service(repository, notifications, audit, storage, mock(MediaAutomatedModerationWorker.class));
  }

  private MediaModerationService service(MediaAssetRepository repository, NotificationService notifications,
      AuditService audit, StorageService storage, MediaAutomatedModerationWorker worker) {
    return new MediaModerationService(repository, notifications, audit, storage, new ObjectMapper(), worker,
        new com.illamhelp.api.common.ScopedListCursor("fixture", java.time.Clock.systemUTC()),
        org.springframework.transaction.support.TransactionOperations.withoutTransaction(), guard);
  }

  @SuppressWarnings("unchecked")
  private Map<String, Object> repositoryRow(Map<String, Object> fields) {
    return mock(Map.class, org.mockito.AdditionalAnswers.delegatesTo(fields));
  }

  private MediaAutomatedModerationWorker worker(MediaAssetRepository repository, AuditService audit) {
    return new MediaAutomatedModerationWorker(repository, audit, new ObjectMapper(), properties(),
        mock(org.springframework.transaction.PlatformTransactionManager.class),
        new ClamAvMediaScanner(mock(StorageService.class), "", 3310, new PhotoContentScanner("", new VisualContentScanner("")), mock(VideoContentScanner.class)), mock(NotificationService.class), mock(MediaReviewCopies.class));
  }
}
