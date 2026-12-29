package com.illamhelp.api.profiles;

import static com.illamhelp.api.TestFixtures.jwt;
import static com.illamhelp.api.TestFixtures.properties;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.illamhelp.api.audit.AuditService;
import com.illamhelp.api.auth.StaffDecisionGuard;
import com.illamhelp.api.common.ApiException;
import com.illamhelp.api.common.AuthenticatedUser;
import com.illamhelp.api.common.ScopedListCursor;
import com.illamhelp.api.config.AppProperties;
import com.illamhelp.api.consent.ConsentService;
import com.illamhelp.api.notifications.NotificationService;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.http.HttpStatus;
import tools.jackson.databind.node.NullNode;

class ProfileTests {
  private static final AuthenticatedUser ADMIN = new AuthenticatedUser("admin", "admin", List.of("admin"), "both", "admin");

  private ProfilesService service(ProfileRepository repository, ConsentService consent) {
    var config = properties();
    return new ProfilesService(repository, consent, config, new ScopedListCursor(config));
  }

  @Test
  void controllerDelegatesProfileAndVerificationActions() {
    ProfilesService profiles = mock(ProfilesService.class);
    VerificationService verification = mock(VerificationService.class);
    ProfilesController controller = new ProfilesController(profiles, verification, mock(AuditService.class), properties());
    var update = new ProfilesService.UpdateProfileRequest("First", null, null, null, null, null, null, null, null,
        UUID.randomUUID().toString(), List.of("area"), null);
    controller.me(jwt("u"));
    controller.dashboard(jwt("u"));
    controller.updateMe(update, jwt("u"));
    controller.submitVerification(new ProfilesController.SubmitVerificationRequest("identity", List.of("m"), null), jwt("u"));
    verify(profiles).getOwnProfile("u");
    verify(profiles).dashboard("u");
    verify(profiles).updateOwnProfile("u", update);
    verify(verification).submit("u", new VerificationService.SubmitVerificationInput("identity", List.of("m"), null));
  }

  @Test
  void registrationEncryptsPiiAndMasksContact() {
    ProfileRepository repository = mock(ProfileRepository.class);
    ProfilesService service = service(repository, mock(ConsentService.class));

    service.upsertFromRegistration("u", " First ", " Last ", "me@example.com", "+974 5555 1234");

    verify(repository).updateMaskedContact("u", "m***@example.com", "****1234");
    verify(repository).upsertRegistrationProfile(eq("u"), eq("First"), eq("Last"), any(byte[].class), any(byte[].class));
  }

  @Test
  void encryptedRegistrationPiiRoundTripsOnlyForTheOwner() {
    ProfileRepository repository = mock(ProfileRepository.class);
    ProfilesService service = service(repository, mock(ConsentService.class));
    ArgumentCaptor<byte[]> email = ArgumentCaptor.forClass(byte[].class);
    ArgumentCaptor<byte[]> phone = ArgumentCaptor.forClass(byte[].class);

    service.upsertFromRegistration("u", "First", "Last", "me@example.com", "+974 5555 1234");
    verify(repository).upsertRegistrationProfile(eq("u"), eq("First"), eq("Last"), email.capture(), phone.capture());
    ProfileRepository.ProfileRow row = mock(ProfileRepository.ProfileRow.class);
    mockDefaultProfileRow(row);
    when(row.getPiiEmailEncrypted()).thenReturn(email.getValue());
    when(row.getPiiPhoneEncrypted()).thenReturn(phone.getValue());
    when(repository.profileRow("u")).thenReturn(row);

    ProfilesService.ProfileContact contact = service.getOwnProfile("u").contact();

    assertThat(contact.email()).isEqualTo("me@example.com");
    assertThat(contact.phone()).isEqualTo("+974 5555 1234");
  }

  @Test
  void returnsOwnProfileAndRejectsMissingProfile() {
    ProfileRepository repository = mock(ProfileRepository.class);
    ProfilesService service = service(repository, mock(ConsentService.class));
    ProfileRepository.ProfileRow ownRow = profileRow();
    when(repository.profileRow("u")).thenReturn(ownRow);

    ProfilesService.ProfileRecord profile = service.getOwnProfile("u");

    assertThat(profile.userId()).isEqualTo("member");
    assertThat(profile.firstName()).isEqualTo("First");
    assertThat(profile.contact().email()).isEqualTo("email@example.com");
    ProfileRepository.ProfileRow missingRow = mockMissingProfileRow();
    when(repository.profileRow("missing")).thenReturn(missingRow);
    assertThatThrownBy(() -> service.getOwnProfile("missing")).isInstanceOf(ApiException.class);
  }

  @Test
  void viewerReceivesOnlyConsentGrantedContactFields() {
    ProfileRepository repository = mock(ProfileRepository.class);
    ConsentService consent = mock(ConsentService.class);
    ProfilesService service = service(repository, consent);
    when(repository.findInternalUserIdByUsername("member")).thenReturn("owner");
    ProfileRepository.ProfileRow ownerRow = profileRow();
    when(repository.profileRow("owner")).thenReturn(ownerRow);
    var fields = List.of("email", "phone", "alternate_phone", "full_address");
    when(consent.allowedFields("viewer", "owner", fields)).thenReturn(java.util.Set.of("email"));

    ProfilesService.ProfileContact contact = service.getProfileForViewer("member", "viewer").contact();

    assertThat(contact.email()).isEqualTo("email@example.com");
    assertThat(contact.phone()).isNull();
    verify(consent).allowedFields("viewer", "owner", fields);
  }

  @Test
  void malformedEncryptedContactIsNotExposed() {
    ProfileRepository repository = mock(ProfileRepository.class);
    ProfilesService service = service(repository, mock(ConsentService.class));
    ProfileRepository.ProfileRow row = profileRow();
    when(row.getPiiEmailEncrypted()).thenReturn("unprotected@example.com".getBytes());
    when(repository.profileRow("u")).thenReturn(row);

    assertThatThrownBy(() -> service.getOwnProfile("u"))
        .isInstanceOfSatisfying(ApiException.class, error -> {
          assertThat(error.status()).isEqualTo(HttpStatus.SERVICE_UNAVAILABLE);
          assertThat(error.getMessage()).doesNotContain("unprotected@example.com");
        });
  }

  @Test
  void wrongKeyFailsClosedForProtectedFieldsWithoutReadingThemForStrangers() {
    ProfileRepository repository = mock(ProfileRepository.class);
    var config = mock(AppProperties.class);
    when(config.profilePiiEncryptionKey()).thenReturn("different-encryption-key");
    ProfilesService service = new ProfilesService(repository, mock(ConsentService.class), config, new ScopedListCursor(config));
    var row = profileRow();
    when(repository.profileRow("u")).thenReturn(row);
    when(repository.findInternalUserIdByUsername("member")).thenReturn("u");

    assertThatThrownBy(() -> service.getOwnProfile("u"))
        .isInstanceOfSatisfying(ApiException.class, error -> {
          assertThat(error.status()).isEqualTo(HttpStatus.SERVICE_UNAVAILABLE);
          assertThat(error.getMessage()).doesNotContain("email@example.com", "different-encryption-key");
        });
    var stranger = service.getProfileForViewer("member", "other");
    assertThat(stranger.contact().email()).isNull();
    assertThat(stranger.editToken()).isNull();
  }

  @Test
  void expiredSharingReviewCannotAuthorizeAnEditEvenWhenTheProfileIsUnchanged() {
    var repository = mock(ProfileRepository.class);
    var consent = mock(ConsentService.class);
    var row = profileRow();
    String editToken = UUID.randomUUID().toString();
    when(row.getEditToken()).thenReturn(editToken);
    when(repository.editToken("u")).thenReturn(editToken);
    when(repository.profileRow("u")).thenReturn(row);
    var recipient = mock(ProfileRepository.SharingRow.class);
    when(recipient.getUsername()).thenReturn("recipient");
    when(recipient.getGrantedFields()).thenReturn(new String[]{"phone"});
    when(repository.sharingRecipients("u", new String[]{"phone"}, null, 51)).thenReturn(List.of(recipient));

    var config = properties();
    var start = Instant.parse("2026-11-01T10:00:00Z");
    var issued = new ScopedListCursor(config.profilePiiEncryptionKey(), Clock.fixed(start, ZoneOffset.UTC));
    var review = new ProfilesService(repository, consent, config, issued).sharingImpact("u", "phone", null);
    assertThat(review.items()).hasSize(1);
    assertThat(review.sharingToken()).isNotBlank();
    var expiry = start.plusSeconds(ScopedListCursor.TTL_SECONDS);
    var expired = new ScopedListCursor(config.profilePiiEncryptionKey(), Clock.fixed(expiry, ZoneOffset.UTC));
    var service = new ProfilesService(repository, consent, config, expired);
    var patch = new ProfilesService.UpdateProfileRequest(null, null, null, null, null, null, "+910000005678",
        null, null, editToken, null, review.sharingToken());
    assertThatThrownBy(() -> service.updateOwnProfile("u", patch))
        .isInstanceOfSatisfying(ApiException.class, error -> {
          assertThat(error.status()).isEqualTo(HttpStatus.CONFLICT);
          assertThat(error.code()).isEqualTo("SHARING_REVIEW_REQUIRED");
        });
  }

  @Test
  void verificationSubmitsAndApprovesValidRequest() {
    VerificationRequestRepository repository = mock(VerificationRequestRepository.class);
    AuditService audit = mock(AuditService.class);
    ProfilesService profiles = mock(ProfilesService.class);
    NotificationService notifications = mock(NotificationService.class);
    VerificationService service = new VerificationService(repository, audit, profiles, notifications,
        new com.illamhelp.api.common.ScopedListCursor("fixture", java.time.Clock.systemUTC()),
        mock(VerificationEvidence.class), org.springframework.transaction.support.TransactionOperations.withoutTransaction(),
        mock(StaffDecisionGuard.class));
    VerificationRequestRepository.VerificationRecordRow inserted = verificationRecordRow("r", "u", "identity", "pending", "2026-05-26T10:00:00Z");
    when(repository.lockVerificationDocumentSizes(eq("u"), any(String[].class))).thenReturn(List.of(64L));
    when(repository.insertRequest(org.mockito.ArgumentMatchers.eq("u"), any(String[].class), org.mockito.ArgumentMatchers.eq("identity"),
        org.mockito.ArgumentMatchers.isNull()))
        .thenReturn(inserted);
    VerificationService.VerificationRecord submitted =
        service.submit("u", new VerificationService.SubmitVerificationInput("identity", List.of("m"), null));
    assertThat(submitted.id()).isEqualTo("r");

    VerificationRequestRepository.ReviewTargetRow pendingTarget = reviewTarget("r", "u", "pending");
    when(repository.findReviewTarget("r", "admin", "assignment")).thenReturn(pendingTarget);
    VerificationRequestRepository.VerificationRecordRow approvedRow =
        verificationRecordRow("r", "u", "identity", "approved", "2026-05-26T10:00:00Z");
    when(repository.reviewUpdate("r", "admin", "approved", null, null, "assignment", "[]"))
        .thenReturn(approvedRow);
    VerificationService.VerificationRecord reviewed =
        service.review("r", ADMIN, new VerificationService.ReviewVerificationInput("approved", null, "assignment", null));
    assertThat(reviewed.status()).isEqualTo("approved");
    verify(profiles).setVerified("u", true);
    verify(notifications).create(org.mockito.ArgumentMatchers.eq("u"), org.mockito.ArgumentMatchers.eq("verification_approved"),
        any(), any(), any());
  }

  @Test
  void verificationRejectionDoesNotEmitPrimaryConversion() {
    VerificationRequestRepository repository = mock(VerificationRequestRepository.class);
    NotificationService notifications = mock(NotificationService.class);
    VerificationService service = new VerificationService(repository, mock(AuditService.class),
        mock(ProfilesService.class), notifications,
        new com.illamhelp.api.common.ScopedListCursor("fixture", java.time.Clock.systemUTC()),
        mock(VerificationEvidence.class), org.springframework.transaction.support.TransactionOperations.withoutTransaction(),
        mock(StaffDecisionGuard.class));
    VerificationRequestRepository.ReviewTargetRow reviewTarget = reviewTarget("r", "u", "pending");
    VerificationRequestRepository.VerificationRecordRow rejectedRow =
        verificationRecordRow("r", "u", "identity", "rejected", "2026-05-26T10:00:00Z");
    when(repository.findReviewTarget("r", "admin", "assignment")).thenReturn(reviewTarget);
    when(repository.reviewUpdate("r", "admin", "rejected", "Resend ID", "[]", "assignment", "[]")).thenReturn(rejectedRow);

    var result = service.review("r", ADMIN, new VerificationService.ReviewVerificationInput("rejected", " Resend ID ", "assignment", null));
    assertThat(result.status()).isEqualTo("rejected");
  }

  @Test
  void verificationReturnsNullBeforeFirstSubmission() {
    VerificationRequestRepository repository = mock(VerificationRequestRepository.class);
    VerificationService service = new VerificationService(repository, mock(AuditService.class),
        mock(ProfilesService.class), mock(NotificationService.class),
        new com.illamhelp.api.common.ScopedListCursor("fixture", java.time.Clock.systemUTC()),
        mock(VerificationEvidence.class), org.springframework.transaction.support.TransactionOperations.withoutTransaction(),
        mock(StaffDecisionGuard.class));
    when(repository.latestForUser("u")).thenReturn(null);

    assertThat(service.getMyVerification("u")).isNull();
  }

  @Test
  void verificationAdminListUsesBoundedCursorPage() {
    VerificationRequestRepository repository = mock(VerificationRequestRepository.class);
    VerificationService service = new VerificationService(repository, mock(AuditService.class),
        mock(ProfilesService.class), mock(NotificationService.class),
        new com.illamhelp.api.common.ScopedListCursor("fixture", java.time.Clock.systemUTC()),
        mock(VerificationEvidence.class), org.springframework.transaction.support.TransactionOperations.withoutTransaction(),
        mock(StaffDecisionGuard.class));
    VerificationRequestRepository.VerificationRecordRow row1 =
        verificationRecordRow(java.util.UUID.randomUUID().toString(), "u1", "identity", "pending", "2026-05-26T10:00:00Z");
    VerificationRequestRepository.VerificationRecordRow row2 =
        verificationRecordRow("r2", "u2", "identity", "pending", "2026-05-26T09:00:00Z");
    when(repository.listForAdmin("pending", "", true, null, null, 2, "admin")).thenReturn(List.of(row1, row2));

    VerificationService.VerificationPage page = service.listForAdmin(ADMIN, "pending", 1, null, null, true);

    assertThat(page.items()).hasSize(1);
    assertThat(page.nextCursor()).isNotNull();
    verify(repository).listForAdmin("pending", "", true, null, null, 2, "admin");
  }

  @Test
  void verificationReviewRejectsMissingOrConcurrentlyCompletedRequest() {
    VerificationRequestRepository repository = mock(VerificationRequestRepository.class);
    NotificationService notifications = mock(NotificationService.class);
    VerificationService service = new VerificationService(repository, mock(AuditService.class),
        mock(ProfilesService.class), notifications,
        new com.illamhelp.api.common.ScopedListCursor("fixture", java.time.Clock.systemUTC()),
        mock(VerificationEvidence.class), org.springframework.transaction.support.TransactionOperations.withoutTransaction(),
        mock(StaffDecisionGuard.class));

    assertThatThrownBy(() -> service.review("missing", ADMIN, new VerificationService.ReviewVerificationInput("approved", null, "assignment", null)))
        .isInstanceOf(ApiException.class).hasMessage("Verification request not found");

    var decided = reviewTarget("done", "u", "approved");
    when(repository.findReviewTarget("done", "admin", "assignment")).thenReturn(decided);
    assertThatThrownBy(() -> service.review("done", ADMIN, new VerificationService.ReviewVerificationInput("rejected", null, "assignment", null)))
        .isInstanceOfSatisfying(ApiException.class, error -> assertThat(error.status()).isEqualTo(HttpStatus.CONFLICT));

    VerificationRequestRepository.ReviewTargetRow pendingTarget = reviewTarget("r", "u", "pending");
    when(repository.findReviewTarget("r", "admin", "assignment")).thenReturn(pendingTarget);
    when(repository.reviewUpdate("r", "admin", "approved", null, null, "assignment", "[]")).thenReturn(null);
    assertThatThrownBy(() -> service.review("r", ADMIN, new VerificationService.ReviewVerificationInput("approved", null, "assignment", null)))
        .isInstanceOf(ApiException.class).hasMessage("This request or its documents changed. Refresh and review again.");
    org.mockito.Mockito.verifyNoInteractions(notifications);
  }

  @Test
  void controllerSerializesMissingVerificationAsJsonNull() {
    ProfilesService profiles = mock(ProfilesService.class);
    VerificationService verification = mock(VerificationService.class);
    when(verification.getMyVerification("u")).thenReturn(null);

    Object response = new ProfilesController(profiles, verification, mock(AuditService.class), properties()).myVerification(jwt("u"));

    assertThat(response).isEqualTo(NullNode.getInstance());
  }

  private ProfileRepository.ProfileRow profileRow() {
    ProfileRepository.ProfileRow row = mock(ProfileRepository.ProfileRow.class);
    mockDefaultProfileRow(row);
    ProfileRepository repository = mock(ProfileRepository.class);
    var email = ArgumentCaptor.forClass(byte[].class);
    var phone = ArgumentCaptor.forClass(byte[].class);
    service(repository, mock(ConsentService.class))
        .upsertFromRegistration("u", "First", "Last", "email@example.com", "5555");
    verify(repository).upsertRegistrationProfile(eq("u"), eq("First"), eq("Last"), email.capture(), phone.capture());
    when(row.getPiiEmailEncrypted()).thenReturn(email.getValue());
    when(row.getPiiPhoneEncrypted()).thenReturn(phone.getValue());
    return row;
  }

  private ProfileRepository.ProfileRow mockMissingProfileRow() {
    ProfileRepository.ProfileRow row = mock(ProfileRepository.ProfileRow.class);
    when(row.getFirstName()).thenReturn(null);
    return row;
  }

  private void mockDefaultProfileRow(ProfileRepository.ProfileRow row) {
    when(row.getUserId()).thenReturn("u");
    when(row.getUsername()).thenReturn("member");
    when(row.getFirstName()).thenReturn("First");
    when(row.getLastName()).thenReturn("Last");
    when(row.getDisplayName()).thenReturn("First Last");
    when(row.getPiiAlternatePhoneEncrypted()).thenReturn(null);
    when(row.getPiiFullAddressEncrypted()).thenReturn(null);
  }

  private VerificationRequestRepository.ReviewTargetRow reviewTarget(String id, String userId, String status) {
    VerificationRequestRepository.ReviewTargetRow row = mock(VerificationRequestRepository.ReviewTargetRow.class);
    when(row.getId()).thenReturn(id);
    when(row.getUserId()).thenReturn(userId);
    when(row.getStatus()).thenReturn(status);
    return row;
  }

  private VerificationRequestRepository.VerificationRecordRow verificationRecordRow(
      String id, String userId, String documentType, String status, String createdAt) {
    VerificationRequestRepository.VerificationRecordRow row = mock(VerificationRequestRepository.VerificationRecordRow.class);
    when(row.getId()).thenReturn(id);
    when(row.getUserId()).thenReturn(userId);
    when(row.getDocumentMediaIds()).thenReturn(new String[]{"m"});
    when(row.getDocumentType()).thenReturn(documentType);
    when(row.getStatus()).thenReturn(status);
    when(row.getNotes()).thenReturn(null);
    when(row.getReviewerUserId()).thenReturn(null);
    when(row.getReviewerNotes()).thenReturn(null);
    when(row.getReviewedAt()).thenReturn(null);
    when(row.getCreatedAt()).thenReturn(createdAt);
    when(row.getUpdatedAt()).thenReturn(createdAt);
    return row;
  }
}
