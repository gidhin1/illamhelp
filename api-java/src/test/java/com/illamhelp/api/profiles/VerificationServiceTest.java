package com.illamhelp.api.profiles;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatExceptionOfType;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.verifyNoMoreInteractions;
import static org.mockito.Mockito.when;

import com.illamhelp.api.audit.AuditService;
import com.illamhelp.api.auth.StaffDecisionGuard;
import com.illamhelp.api.common.ApiException;
import com.illamhelp.api.common.AuthenticatedUser;
import com.illamhelp.api.notifications.NotificationService;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;

class VerificationServiceTest {
  private static final AuthenticatedUser REVIEWER =
      new AuthenticatedUser("reviewer", "reviewer", List.of("support"), "both", "reviewer");
  private final VerificationRequestRepository repository = mock(VerificationRequestRepository.class);
  private final AuditService audit = mock(AuditService.class);
  private final ProfilesService profiles = mock(ProfilesService.class);
  private final NotificationService notifications = mock(NotificationService.class);
  private final VerificationEvidence evidence = mock(VerificationEvidence.class);
  private final StaffDecisionGuard guard = mock(StaffDecisionGuard.class);
  private final VerificationService service = new VerificationService(repository, audit, profiles, notifications,
        new com.illamhelp.api.common.ScopedListCursor("fixture", java.time.Clock.systemUTC()),
        evidence, org.springframework.transaction.support.TransactionOperations.withoutTransaction(), guard);

  @Test
  void rejectsMediaThatIsNotAnEligibleDocumentForTheApplicant() {
    when(repository.lockVerificationDocumentSizes(eq("applicant"), any(String[].class))).thenReturn(List.of());

    assertThatExceptionOfType(ApiException.class).isThrownBy(() ->
        service.submit("applicant", new VerificationService.SubmitVerificationInput("identity", List.of("other-media"), null)))
        .satisfies(error -> assertThat(error.status()).isEqualTo(HttpStatus.BAD_REQUEST));

    verifyNoInteractions(audit, profiles, notifications);
  }

  @Test
  void accessLostDuringEvidenceCheckPreventsApprovalAndSideEffects() {
    stubPendingReview();
    org.mockito.Mockito.doNothing().doThrow(new ApiException(HttpStatus.FORBIDDEN, "Access changed.")).when(guard).requireDuty(REVIEWER, "verification");

    assertThatExceptionOfType(ApiException.class).isThrownBy(() ->
        service.review("request", REVIEWER, new VerificationService.ReviewVerificationInput("approved", null, "assignment", null)))
        .satisfies(error -> assertThat(error.status()).isEqualTo(HttpStatus.FORBIDDEN));

    var order = inOrder(repository, evidence, guard);
    order.verify(repository).findReviewTarget("request", "reviewer", "assignment");
    order.verify(evidence).approvalProof(any());
    order.verify(guard).requireDuty(REVIEWER, "verification");
    verifyNoMoreInteractions(repository);
    verifyNoInteractions(audit, profiles, notifications);
  }

  @Test
  void losingAConcurrentReviewDoesNotVerifyTheApplicantOrPublishSideEffects() {
    stubPendingReview();
    when(repository.reviewUpdate("request", "reviewer", "approved", "Checked evidence", null, "assignment", "[]")).thenReturn(null);

    assertThatExceptionOfType(ApiException.class).isThrownBy(() ->
        service.review("request", REVIEWER, new VerificationService.ReviewVerificationInput("approved", "Checked evidence", "assignment", null)))
        .satisfies(error -> assertThat(error.status()).isEqualTo(HttpStatus.CONFLICT));

    verifyNoInteractions(audit, profiles, notifications);
  }

  @Test
  void rejectionRecordsFeedbackAndNotifiesTheApplicantWithoutVerifyingThem() {
    stubPendingReview();
    var updated = mock(VerificationRequestRepository.VerificationRecordRow.class);
    when(updated.getStatus()).thenReturn("rejected");
    when(updated.getReviewerNotes()).thenReturn("Upload a current certificate.");
    when(repository.reviewUpdate("request", "reviewer", "rejected", "Upload a current certificate.", "[]", "assignment", "[]")).thenReturn(updated);

    var result = service.review("request", REVIEWER,
        new VerificationService.ReviewVerificationInput("rejected", "Upload a current certificate.", "assignment", null));

    verify(guard, org.mockito.Mockito.times(2)).requireDuty(REVIEWER, "verification");
    verifyNoInteractions(evidence);
    assertThat(result.status()).isEqualTo("rejected");
    assertThat(result.reviewerNotes()).isEqualTo("Upload a current certificate.");
    verify(audit).logEvent("reviewer", "applicant", "verification_request_rejected", null,
        Map.of("verificationRequestId", "request"));
    verify(notifications).create(eq("applicant"), eq("verification_rejected"), eq("Verification not approved"),
        any(String.class), eq(Map.of("verificationRequestId", "request", "decision", "rejected")));
    verifyNoInteractions(profiles);
  }

  @Test
  void approvalVerifiesTheApplicantAndRecordsTheOperationalDecision() {
    stubPendingReview();
    var updated = mock(VerificationRequestRepository.VerificationRecordRow.class);
    when(updated.getStatus()).thenReturn("approved");
    when(repository.reviewUpdate("request", "reviewer", "approved", null, null, "assignment", "[]")).thenReturn(updated);

    assertThat(service.review("request", REVIEWER, new VerificationService.ReviewVerificationInput("approved", null, "assignment", null)).status())
        .isEqualTo("approved");

    verify(profiles).setVerified("applicant", true);
    verify(notifications).create(eq("applicant"), eq("verification_approved"), eq("Your profile is verified"),
        any(String.class), eq(Map.of("verificationRequestId", "request", "decision", "approved")));
  }

  private void stubPendingReview() {
    var target = mock(VerificationRequestRepository.ReviewTargetRow.class);
    when(target.getUserId()).thenReturn("applicant");
    when(target.getStatus()).thenReturn("pending");
    when(repository.findReviewTarget("request", "reviewer", "assignment")).thenReturn(target);
  }
}
