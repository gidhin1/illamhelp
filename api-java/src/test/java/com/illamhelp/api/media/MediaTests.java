package com.illamhelp.api.media;

import static com.illamhelp.api.TestFixtures.jwt;
import static com.illamhelp.api.TestFixtures.properties;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import com.illamhelp.api.audit.AuditService;
import com.illamhelp.api.common.ApiException;
import com.illamhelp.api.common.AuthenticatedUser;
import com.illamhelp.api.events.InternalEventsService;
import com.illamhelp.api.storage.StorageService;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;

class MediaTests {
  @Test
  void requestsAnOwnerAppealOnceAndReturnsThePendingStateOnRetry() {
    var repository = mock(MediaAssetRepository.class);
    var audit = mock(AuditService.class);
    var service = new MediaMutationService(repository, audit, mock(InternalEventsService.class));
    String mediaId = "00000000-0000-0000-0000-000000000003";
    when(repository.lockUploadOwner("owner")).thenReturn("owner");
    when(repository.findOwnedMedia("owner", mediaId))
        .thenReturn(Map.of("id", mediaId, "state", "rejected", "appealEligible", true))
        .thenReturn(Map.of("id", mediaId, "state", "appeal_pending"));
    when(repository.enqueueOwnerAppeal("owner", mediaId)).thenReturn(1);

    assertThat(service.requestReview("owner", mediaId).state()).isEqualTo("appeal_pending");
    assertThat(service.requestReview("owner", mediaId).state()).isEqualTo("appeal_pending");
    var order = inOrder(repository);
    order.verify(repository).lockUploadOwner("owner");
    order.verify(repository).findOwnedMedia("owner", mediaId);
    order.verify(repository).reviewBacklogFull("owner", false);
    order.verify(repository).enqueueOwnerAppeal("owner", mediaId);
    order.verify(repository).findOwnedMedia("owner", mediaId);
    order.verify(repository).lockUploadOwner("owner");
    order.verify(repository).findOwnedMedia("owner", mediaId);
    order.verifyNoMoreInteractions();
    verify(repository, never()).outstandingUploadLimitReached(anyString());
    verify(audit).logEvent("owner", null, "media_review_requested", null, Map.of("mediaId", mediaId));
  }

  @Test
  void deniesMissingOrIneligibleAppeals() {
    var repository = mock(MediaAssetRepository.class);
    var audit = mock(AuditService.class);
    var service = new MediaMutationService(repository, audit, mock(InternalEventsService.class));
    String mediaId = "00000000-0000-0000-0000-000000000003";
    when(repository.lockUploadOwner("owner")).thenReturn("owner");
    when(repository.lockUploadOwner("other")).thenReturn("other");
    when(repository.findOwnedMedia("owner", mediaId)).thenReturn(Map.of("state", "rejected"));

    assertThatThrownBy(() -> service.requestReview("missing", mediaId))
        .isInstanceOfSatisfying(ApiException.class, error -> assertThat(error.status()).isEqualTo(HttpStatus.NOT_FOUND));
    assertThatThrownBy(() -> service.requestReview("other", mediaId)).isInstanceOf(ApiException.class)
        .hasMessage("Media not found");
    assertThatThrownBy(() -> service.requestReview("owner", mediaId)).isInstanceOf(ApiException.class)
        .hasMessage("A review is unavailable for this upload");
    assertThatThrownBy(() -> service.requestReview("owner", "invalid")).isInstanceOf(ApiException.class)
        .hasMessage("Invalid media ID");
    verify(repository, never()).findOwnedMedia("missing", mediaId);
    verify(repository, never()).reviewBacklogFull(anyString(), anyBoolean());
    verify(repository, never()).enqueueOwnerAppeal(anyString(), anyString());
    verifyNoInteractions(audit);
  }

  @Test
  void aFullBacklogRejectsAnEligibleAppealBeforeEnqueue() {
    var repository = mock(MediaAssetRepository.class);
    var audit = mock(AuditService.class);
    var service = new MediaMutationService(repository, audit, mock(InternalEventsService.class));
    String mediaId = "00000000-0000-0000-0000-000000000003";
    when(repository.lockUploadOwner("owner")).thenReturn("owner");
    when(repository.findOwnedMedia("owner", mediaId)).thenReturn(Map.of("state", "rejected", "appealEligible", true));
    when(repository.reviewBacklogFull("owner", false)).thenReturn(true);

    assertThatThrownBy(() -> service.requestReview("owner", mediaId))
        .isInstanceOfSatisfying(ApiException.class, error -> assertThat(error.status()).isEqualTo(HttpStatus.TOO_MANY_REQUESTS));
    verify(repository, never()).enqueueOwnerAppeal(anyString(), anyString());
    verifyNoInteractions(audit);
  }

  @Test
  void anAppealThatLosesEligibilityDuringEnqueueDoesNotProduceAnAudit() {
    var repository = mock(MediaAssetRepository.class);
    var audit = mock(AuditService.class);
    var service = new MediaMutationService(repository, audit, mock(InternalEventsService.class));
    String mediaId = "00000000-0000-0000-0000-000000000003";
    when(repository.lockUploadOwner("owner")).thenReturn("owner");
    when(repository.findOwnedMedia("owner", mediaId))
        .thenReturn(Map.of("state", "rejected", "appealEligible", true))
        .thenReturn(Map.of("state", "rejected", "appealEligible", false));
    when(repository.enqueueOwnerAppeal("owner", mediaId)).thenReturn(0);

    assertThatThrownBy(() -> service.requestReview("owner", mediaId))
        .isInstanceOfSatisfying(ApiException.class, error -> assertThat(error.status()).isEqualTo(HttpStatus.CONFLICT));
    verify(repository).enqueueOwnerAppeal("owner", mediaId);
    verifyNoInteractions(audit);
  }

  @Test
  void controllerDelegatesPublicAndAuthenticatedMediaCalls() {
    MediaController controller = new MediaController();
    assertThatThrownBy(() -> controller.blockedList(null))
        .isInstanceOf(ApiException.class)
        .hasMessage("Media REST APIs have moved to gRPC");
    assertThatThrownBy(() -> controller.blockedMutation("m"))
        .isInstanceOf(ApiException.class)
        .hasMessage("Media REST APIs have moved to gRPC");
  }

  @Test
  void signsAndStoresTheSameCanonicalUploadChecksum() {
    MediaAssetRepository repository = mock(MediaAssetRepository.class);
    StorageService storage = mock(StorageService.class);
    MediaMutationService mutations = mock(MediaMutationService.class);
    when(storage.presignedPut(anyString(), anyString(), anyString(), org.mockito.ArgumentMatchers.anyLong(), anyString()))
        .thenReturn(new StorageService.PresignedPutTicket("signed", "expires", Map.of("Content-Type", "image/jpeg")));
    MediaService service = new MediaService(repository, properties(), storage, mutations, mock(MediaAccessPolicy.class), mock(AuditService.class));

    MediaService.UploadTicketResponse response = service.uploadTicket("u",
        new MediaService.UploadTicketInput("image", "image/jpeg", 512L, "A".repeat(64), "file.jpg", null, "profile"));

    assertThat(response.uploadUrl()).isEqualTo("signed");
    assertThat(response.bucketName()).isEqualTo("quarantine");
    verify(storage).presignedPut("quarantine", response.objectKey(), "image/jpeg", 512L, "a".repeat(64));
    verify(mutations).recordUploadTicket(org.mockito.ArgumentMatchers.eq("u"), anyString(),
        org.mockito.ArgumentMatchers.eq("u"), org.mockito.ArgumentMatchers.isNull(), org.mockito.ArgumentMatchers.eq("profile"),
        org.mockito.ArgumentMatchers.eq("image"),
        org.mockito.ArgumentMatchers.eq("quarantine"), anyString(), org.mockito.ArgumentMatchers.eq("image/jpeg"),
        org.mockito.ArgumentMatchers.eq(512L), org.mockito.ArgumentMatchers.eq("a".repeat(64)));
  }

  @Test
  void profileGalleryResolvesUuidShapedUsernamesBeforeCheckingTheConnection() {
    var repository = mock(MediaAssetRepository.class);
    var storage = mock(StorageService.class);
    var service = new MediaService(repository, properties(), storage, mock(MediaMutationService.class),
        new MediaAccessPolicy(repository, mock(com.illamhelp.api.auth.StaffDecisionGuard.class)), mock(AuditService.class));
    String viewerId = "10000000-0000-4000-8000-000000000001";
    String ownerId = "10000000-0000-4000-8000-000000000002";
    var viewer = new AuthenticatedUser(viewerId, "viewer", List.of("both"), "both", viewerId);
    // A member chose a username that happens to equal the viewer's internal subject.
    when(repository.findInternalUserIdByUsername(viewerId)).thenReturn(ownerId);
    when(repository.isAcceptedConnection(viewerId, ownerId)).thenReturn(true, false);

    service.listProfileMedia(viewer, viewerId, 1, null);
    verify(repository).listApprovedForProfile(ownerId, null, null, 2);
    assertThatThrownBy(() -> service.listProfileMedia(viewer, viewerId, 1, null))
        .isInstanceOfSatisfying(ApiException.class, error -> assertThat(error.status()).isEqualTo(HttpStatus.FORBIDDEN));
    assertThatThrownBy(() -> service.listProfileMedia(viewer, ownerId, 1, null))
        .isInstanceOfSatisfying(ApiException.class, error -> assertThat(error.status()).isEqualTo(HttpStatus.NOT_FOUND));
    verify(repository, never()).listApprovedForProfile(viewerId, null, null, 2);
    verifyNoInteractions(storage);
  }

  @Test
  void signsApprovedProfileAssets() {
    MediaAssetRepository repository = mock(MediaAssetRepository.class);
    StorageService storage = mock(StorageService.class);
    when(repository.findInternalUserIdByUsername("member")).thenReturn("owner");
    when(repository.listApprovedForProfile("owner", null, null, 51)).thenReturn(List.of(Map.of(
        "id", "m", "createdAt", "2026-05-26T10:00:00Z", "bucketName", "approved", "reviewVersion", "pinned", "objectKey", "key")));
    when(storage.presignedGet("approved", "key", "pinned")).thenReturn(new StorageService.PresignedGetTicket("url", "expires"));
    MediaService service = new MediaService(repository, properties(), storage, mock(MediaMutationService.class),
        mock(MediaAccessPolicy.class), mock(AuditService.class));

    MediaService.PublicMediaRecord item = service.listProfileMedia(mock(com.illamhelp.api.common.AuthenticatedUser.class), "member", null, null).items().getFirst();
    assertThat(item.downloadUrl()).isEqualTo("url");
    assertThat(item.downloadUrlExpiresAt()).isEqualTo("expires");
    verify(repository).listApprovedForProfile("owner", null, null, 51);
  }

  @Test
  void signsOnlyReturnedPublicMediaRowsWhenMorePagesExist() {
    MediaAssetRepository repository = mock(MediaAssetRepository.class);
    StorageService storage = mock(StorageService.class);
    when(repository.findInternalUserIdByUsername("member")).thenReturn("owner");
    when(repository.listApprovedForProfile("owner", null, null, 2)).thenReturn(List.of(
        Map.of("id", "m1", "createdAt", "2026-05-26T10:00:00Z", "bucketName", "approved", "reviewVersion", "pinned", "objectKey", "shown"),
        Map.of("id", "m2", "createdAt", "2026-05-26T09:00:00Z", "bucketName", "approved", "reviewVersion", "pinned", "objectKey", "lookahead")));
    when(storage.presignedGet("approved", "shown", "pinned")).thenReturn(new StorageService.PresignedGetTicket("url", "expires"));
    MediaService service = new MediaService(repository, properties(), storage, mock(MediaMutationService.class),
        mock(MediaAccessPolicy.class), mock(AuditService.class));

    MediaService.MediaPage<MediaService.PublicMediaRecord> page = service.listProfileMedia(mock(com.illamhelp.api.common.AuthenticatedUser.class), "member", 1, null);

    assertThat(page.items()).hasSize(1);
    assertThat(page.nextCursor()).isNotNull();
    verify(storage).presignedGet("approved", "shown", "pinned");
    verify(storage, never()).presignedGet("approved", "lookahead", "pinned");
  }

  @Test
  void boundsPrivateMediaArrayResponses() {
    MediaAssetRepository repository = mock(MediaAssetRepository.class);
    when(repository.listMine("u", null, null, 51)).thenReturn(List.of(Map.of("id", "m", "createdAt", "2026-05-26T10:00:00Z")));
    MediaService service = new MediaService(repository, properties(), mock(StorageService.class), mock(MediaMutationService.class),
        mock(MediaAccessPolicy.class), mock(AuditService.class));

    assertThat(service.listMine("u", null, null).items()).hasSize(1);
    verify(repository).listMine("u", null, null, 51);
  }

  @Test
  void completingVerifiedUploadEmitsVerifiedOutboxEvent() {
    MediaAssetRepository repository = mock(MediaAssetRepository.class);
    StorageService storage = mock(StorageService.class);
    MediaMutationService mutations = mock(MediaMutationService.class);
    when(repository.findOwnedAsset("u", "m")).thenReturn(Map.of("state", "uploaded", "bucketName", "quarantine",
        "objectKey", "u/m", "contentType", "image/jpeg", "fileSizeBytes", 512L, "checksumSha256", "hash"));
    when(storage.headObject("quarantine", "u/m"))
        .thenReturn(new StorageService.UploadedObject("image/jpeg", 512L, "hash", "\"ABC\""));
    when(mutations.recordVerifiedCompletion("u", "m", "abc")).thenReturn(MediaService.mediaAssetRecord(
        Map.of("id", "m", "state", "scanning")));
    MediaService service = new MediaService(repository, properties(), storage, mutations, mock(MediaAccessPolicy.class), mock(AuditService.class));

    assertThat(service.complete("u", "m", "abc").state()).isEqualTo("scanning");
    verify(mutations).recordVerifiedCompletion("u", "m", "abc");
  }

  @Test
  void rejectsCompletionWhenStoredChecksumDoesNotMatchUploadTicket() {
    MediaAssetRepository repository = mock(MediaAssetRepository.class);
    StorageService storage = mock(StorageService.class);
    MediaMutationService mutations = mock(MediaMutationService.class);
    when(repository.findOwnedAsset("u", "m")).thenReturn(Map.of("state", "uploaded", "bucketName", "quarantine",
        "objectKey", "u/m", "contentType", "image/jpeg", "fileSizeBytes", 512L, "checksumSha256", "expected"));
    when(storage.headObject("quarantine", "u/m"))
        .thenReturn(new StorageService.UploadedObject("image/jpeg", 512L, "wrong", "abc"));
    MediaService service = new MediaService(repository, properties(), storage, mutations, mock(MediaAccessPolicy.class), mock(AuditService.class));

    assertThatThrownBy(() -> service.complete("u", "m", "abc"))
        .isInstanceOf(ApiException.class)
        .hasMessage("Uploaded object checksum metadata mismatch");
    verifyNoInteractions(mutations);
  }

  @Test
  void transactionalMediaMutationWritesAssetAuditAndOutboxTogether() {
    MediaAssetRepository repository = mock(MediaAssetRepository.class);
    AuditService audit = mock(AuditService.class);
    InternalEventsService events = mock(InternalEventsService.class);
    MediaMutationService service = new MediaMutationService(repository, audit, events);
    when(repository.lockUploadOwner("u")).thenReturn("u");
    when(repository.completeUpload("u", "m", "etag")).thenReturn(Map.of("id", "m", "state", "scanning"));

    service.recordUploadTicket("u", "m", "u", null, "profile", "image", "quarantine", "u/m", "image/jpeg", 512L, "hash");
    assertThat(service.recordVerifiedCompletion("u", "m", "etag").state()).isEqualTo("scanning");

    verify(repository).insertAsset("m", "u", "u", null, "profile", "image", "quarantine", "u/m", "image/jpeg", 512L, "hash");
    verify(repository).enqueueTechnicalValidation("m", "{\"source\":\"verified_upload\"}");
    verify(events).mediaUploadTicketIssued("u", "m");
    verify(events).mediaUploadCompleted("u", "m");
  }

  @Test
  void adminControllerDelegatesModerationCalls() {
    AdminMediaController controller = new AdminMediaController();
    assertThatThrownBy(() -> controller.blockedList("media"))
        .isInstanceOf(ApiException.class)
        .hasMessage("Admin media REST APIs have moved to gRPC");
    assertThatThrownBy(() -> controller.blockedMutation("media"))
        .isInstanceOf(ApiException.class)
        .hasMessage("Admin media REST APIs have moved to gRPC");
  }
}
