package com.illamhelp.api.jobs;

import static com.illamhelp.api.TestFixtures.jwt;
import static com.illamhelp.api.TestFixtures.properties;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.illamhelp.api.audit.AuditService;
import com.illamhelp.api.common.ApiException;
import com.illamhelp.api.notifications.NotificationService;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;

class JobsTests {
  @Test
  void controllerDelegatesActorAcrossJobActions() {
    JobsService service = mock(JobsService.class);
    JobsController controller = new JobsController(service, com.illamhelp.api.TestFixtures.directCommands(), mock(ApplicantRoster.class));
    controller.accept(jwt("u"), "a", "key");
    controller.start(jwt("u"), "j", "key");
    controller.reject(jwt("u"), "a-reject", new JobsService.ReasonRequest("budget"), "key");
    var assignment = java.util.UUID.randomUUID();
    controller.revokeAssignment(jwt("u"), "j-revoke", new JobsService.RevokeAssignmentRequest(assignment, "availability"), "key");
    controller.cancel(jwt("u"), "j", new JobsService.CancelBookingRequest(assignment, "reschedule"), "key");
    verify(service).acceptApplication("a", "u");
    verify(service).startBooking("j", "u");
    verify(service).rejectApplication("a-reject", "u", "budget");
    verify(service).revokeAssignment("j-revoke", "u", assignment.toString(), "availability");
    verify(service).cancelBooking("j", "u", assignment.toString(), "reschedule");
  }

  @Test
  void createsAndPublicizesJobOwner() {
    JobRepository repository = mock(JobRepository.class);
    AuditService audit = mock(AuditService.class);
    JobsSearchService search = mock(JobsSearchService.class);
    JobsService service = new JobsService(repository, audit, mock(NotificationService.class), search, properties());
    var request = new JobsService.CreateJobRequest("care", "Help needed", "Detailed job work", "Doha", "Doha", "public", 25.28, 51.53);
    when(repository.createJob("owner", "care", "Help needed", "Detailed job work", "Doha", "Doha", "public", 25.28, 51.53))
        .thenReturn(Map.of("id", "j", "seekerUserId", "owner", "seekerRating", 5.0));
    when(repository.findPublicUserId("owner")).thenReturn("member_owner");

    var created = service.create("owner", request);
    assertThat(created.seekerUserId()).isEqualTo("member_owner");
    assertThat(created.seekerRating()).isNull();
    verifyNoInteractions(search);
    verify(audit).logEvent("owner", null, "job_created", null, Map.of("jobId", "j"));
  }

  @Test
  void positiveRatingThresholdsRequireEvidenceAndCannotBypassInputValidation() {
    JobRepository repository = mock(JobRepository.class);
    JobsSearchService search = mock(JobsSearchService.class);
    JobsService service = new JobsService(repository, mock(AuditService.class), mock(NotificationService.class), search, properties());
    for (double rating : List.of(0.01, 1.0, 5.0)) {
      assertThat(service.search("actor", new JobsService.SearchJobsRequest(
          "Plumber", null, null, rating, "posted", "public", null, null, null, 50))).isEmpty();
    }
    assertThatThrownBy(() -> service.search("actor", new JobsService.SearchJobsRequest(
        null, null, null, 1.0, null, null, null, null, null, 51))).isInstanceOf(ApiException.class);
    verifyNoInteractions(repository, search);
  }

  @Test
  void passesFullDiscoveryFiltersToJpaFallback() {
    JobRepository repository = mock(JobRepository.class);
    JobsSearchService search = mock(JobsSearchService.class);
    when(search.searchJobIds(any())).thenReturn(new JobsSearchService.SearchResult(true, List.of("job-one", "job-two")));
    JobsService service = new JobsService(repository, mock(AuditService.class), mock(NotificationService.class), search, properties());
    when(repository.searchVisible(org.mockito.AdditionalMatchers.aryEq(new String[]{"job-one","job-two"}), org.mockito.ArgumentMatchers.eq("actor"),
        org.mockito.ArgumentMatchers.eq("%plumber%"), org.mockito.ArgumentMatchers.eq("plumber"), org.mockito.ArgumentMatchers.eq("%care%"),
        org.mockito.ArgumentMatchers.eq("%doha%"), org.mockito.ArgumentMatchers.eq(0.0),
        org.mockito.ArgumentMatchers.eq("posted,accepted"), org.mockito.ArgumentMatchers.eq("public"),
        org.mockito.ArgumentMatchers.eq(25.28), org.mockito.ArgumentMatchers.eq(51.53),
        org.mockito.ArgumentMatchers.eq(10.0), org.mockito.ArgumentMatchers.eq(50))).thenReturn(List.of());

    assertThat(service.search("actor", new JobsService.SearchJobsRequest(
        "Plumber", "CARE", "Doha", 0.0, "posted,accepted", "public", 25.28, 51.53, 10.0, 50))).isEmpty();

    verify(repository).searchVisible(org.mockito.AdditionalMatchers.aryEq(new String[]{"job-one","job-two"}), org.mockito.ArgumentMatchers.eq("actor"),
        org.mockito.ArgumentMatchers.eq("%plumber%"), org.mockito.ArgumentMatchers.eq("plumber"), org.mockito.ArgumentMatchers.eq("%care%"),
        org.mockito.ArgumentMatchers.eq("%doha%"), org.mockito.ArgumentMatchers.eq(0.0),
        org.mockito.ArgumentMatchers.eq("posted,accepted"), org.mockito.ArgumentMatchers.eq("public"),
        org.mockito.ArgumentMatchers.eq(25.28), org.mockito.ArgumentMatchers.eq(51.53),
        org.mockito.ArgumentMatchers.eq(10.0), org.mockito.ArgumentMatchers.eq(50));
  }

  @Test
  void defaultsSearchToPostedJobsAndRejectsPartialCoordinates() {
    JobRepository repository = mock(JobRepository.class);
    JobsSearchService search = mock(JobsSearchService.class);
    JobsService service = new JobsService(repository, mock(AuditService.class), mock(NotificationService.class), search, properties());
    when(repository.searchVisible(null, "actor", null, null, null, null, null, "posted", null, null, null, null, 20))
        .thenReturn(List.of());

    assertThat(service.search("actor", new JobsService.SearchJobsRequest(
        null, null, null, null, null, null, null, null, null, null))).isEmpty();
    verify(repository).searchVisible(null, "actor", null, null, null, null, null, "posted", null, null, null, null, 20);
    assertThatThrownBy(() -> service.search("actor", new JobsService.SearchJobsRequest(
        null, null, null, null, null, null, 25.28, null, null, null)))
        .isInstanceOf(ApiException.class)
        .hasMessage("Latitude, longitude, and radiusKm must be provided together for geo search");
  }

  @Test
  void emptyOrUnavailableKeywordIndexCannotExcludeSqlMatches() {
    var repository = mock(JobRepository.class);
    var search = mock(JobsSearchService.class);
    var service = new JobsService(repository, mock(AuditService.class), mock(NotificationService.class), search, properties());
    when(repository.searchVisible(null, "actor", "%tap%", "tap", null, null, null, "posted", "public", null, null, null, 1))
        .thenReturn(List.of(Map.of("id", "match", "seekerUserId", "owner", "seekerPublicUserId", "poster")));
    for (boolean available : List.of(true, false)) {
      when(search.searchJobIds(any())).thenReturn(new JobsSearchService.SearchResult(available, List.of()));
      assertThat(service.search("actor", new JobsService.SearchJobsRequest(
          "tap", null, null, null, null, "public", null, null, null, 1)))
          .extracting(JobsService.JobRecord::id).containsExactly("match");
    }
    verify(search, org.mockito.Mockito.times(2)).searchJobIds(new JobsSearchService.SearchCriteria("tap", null, null, 1));
  }

  @Test
  void filterOnlySearchDoesNotDependOnIndexMembership() {
    JobRepository repository = mock(JobRepository.class);
    JobsSearchService search = mock(JobsSearchService.class);
    JobsService service = new JobsService(repository, mock(AuditService.class), mock(NotificationService.class), search, properties());

    assertThat(service.search("actor", new JobsService.SearchJobsRequest(
        null, null, null, null, null, "public", null, null, null, null))).isEmpty();
    assertThat(service.search("actor", new JobsService.SearchJobsRequest(
        null, null, null, 0.0, null, "public", null, null, null, null))).isEmpty();
    verifyNoInteractions(search);
    for (Double minimum : new Double[]{null, 0.0}) {
      verify(repository).searchVisible(null, "actor", null, null, null, null, minimum,
          "posted", "public", null, null, null, 20);
    }
  }

  @Test
  void rejectsJobCoordinatesUnlessLatitudeAndLongitudeArePaired() {
    JobRepository repository = mock(JobRepository.class);
    JobsService service = new JobsService(repository, mock(AuditService.class), mock(NotificationService.class), mock(JobsSearchService.class), properties());
    var request = new JobsService.CreateJobRequest("care", "Help needed", "Detailed job work", "Doha", "Doha", "public", 25.28, null);

    assertThatThrownBy(() -> service.create("owner", request))
        .isInstanceOf(ApiException.class)
        .hasMessage("locationLatitude and locationLongitude must be provided together");
    verify(repository, never()).createJob(any(), any(), any(), any(), any(), any(), any(), any(), any());
  }

  @Test
  void verificationFailureBlocksSelectionAndStartWithoutSideEffects() {
    var repository = mock(JobRepository.class);
    var audit = mock(AuditService.class);
    var notifications = mock(NotificationService.class);
    var service = new JobsService(repository, audit, notifications, mock(JobsSearchService.class), properties());
    when(repository.lockApplicant("a", "owner")).thenReturn("p");
    when(repository.applicationWithJob("a")).thenReturn(Map.of("job_id", "j", "provider_user_id", "p",
        "seeker_user_id", "owner", "status", "shortlisted", "job_status", "posted"));
    when(repository.lockAssignedWorker("j", "p")).thenReturn("p");
    when(repository.jobState("j")).thenReturn(Map.of("status", "accepted",
        "seeker_user_id", "owner", "assigned_provider_user_id", "p"));
    assertThatThrownBy(() -> service.acceptApplication("a", "owner"))
        .isInstanceOfSatisfying(ApiException.class, e -> assertThat(e.code()).isEqualTo("APPLICANT_NOT_ELIGIBLE"));
    assertThatThrownBy(() -> service.startBooking("j", "p"))
        .isInstanceOfSatisfying(ApiException.class, e -> assertThat(e.code()).isEqualTo("WORKER_VERIFICATION_REQUIRED"));
    verify(repository, never()).acceptAuthorized(any(), any());
    verify(repository, never()).transitionJobStatus(any(), any(), any());
    verifyNoInteractions(audit, notifications);
  }

  @Test
  void acceptsApplicationAndAssignsProvider() {
    JobRepository repository = mock(JobRepository.class);
    NotificationService notifications = mock(NotificationService.class);
    JobsService service = new JobsService(repository, mock(AuditService.class), notifications, mock(JobsSearchService.class), properties());
    when(repository.lockApplicant("a", "owner")).thenReturn("p");
    when(repository.applicationWithJob("a")).thenReturn(Map.of("job_id", "j", "provider_user_id", "p",
        "seeker_user_id", "owner", "status", "applied", "job_status", "posted"));
    when(repository.workerEligible("p")).thenReturn(true);
    when(repository.acceptAuthorized("a", "owner")).thenReturn(Map.of("providerUserId", "p"));
    when(repository.findPublicUserId("p")).thenReturn("provider");

    assertThat(service.acceptApplication("a", "owner").providerUserId()).isEqualTo("provider");
    verify(repository).resolvePendingApplications("j", false);
    verify(repository).acceptAuthorized("a", "owner");
    verify(notifications, org.mockito.Mockito.times(2)).create(any(), any(), any(), any(), any());
  }

  @Test
  void createsApplicationOnlyAfterEligibilityCheck() {
    JobRepository repository = mock(JobRepository.class);
    AuditService audit = mock(AuditService.class);
    NotificationService notifications = mock(NotificationService.class);
    JobsService service = new JobsService(repository, audit, notifications, mock(JobsSearchService.class), properties());
    when(repository.applicationEligibility("provider", "job")).thenReturn(Map.of(
        "seeker_user_id", "owner", "status", "posted", "visibility", "public"));
    when(repository.applyAuthorized("provider", "job", "Available")).thenReturn(Map.of(
        "id", "application", "providerUserId", "provider"));
    when(repository.findPublicUserId("provider")).thenReturn("member_provider");

    assertThat(service.apply("provider", "job", new JobsService.ApplyJobRequest("Available")).providerUserId())
        .isEqualTo("member_provider");
    verify(audit).logEvent("provider", "owner", "job_application_submitted", null,
        Map.of("jobId", "job", "applicationId", "application"));
    verify(notifications).create("owner", "job_application_received", "New application received",
        "A provider applied to your job.", Map.of("jobId", "job", "applicationId", "application"));
  }

  @Test
  void rejectedApplicationEligibilityCreatesNoSideEffects() {
    JobRepository repository = mock(JobRepository.class);
    AuditService audit = mock(AuditService.class);
    NotificationService notifications = mock(NotificationService.class);
    JobsService service = new JobsService(repository, audit, notifications, mock(JobsSearchService.class), properties());

    assertThatThrownBy(() -> service.apply("provider", "private-job", new JobsService.ApplyJobRequest("No access")))
        .isInstanceOf(ApiException.class)
        .hasMessage("Job not found");
    verify(repository, never()).applyAuthorized(any(), any(), any());
    verifyNoInteractions(audit, notifications);

    when(repository.applicationEligibility("owner", "job")).thenReturn(Map.of(
        "seeker_user_id", "owner", "status", "posted", "visibility", "public"));
    assertThatThrownBy(() -> service.apply("owner", "job", null))
        .isInstanceOf(ApiException.class)
        .hasMessage("Job owner cannot apply to their own job");
    verify(repository, never()).applyAuthorized(any(), any(), any());

    when(repository.applicationEligibility("provider", "closed-job")).thenReturn(Map.of(
        "seeker_user_id", "owner", "status", "closed", "visibility", "public"));
    assertThatThrownBy(() -> service.apply("provider", "closed-job", null))
        .isInstanceOf(ApiException.class)
        .hasMessage("Job is no longer open for applications");
    verify(repository, never()).applyAuthorized(any(), any(), any());
  }

  @Test
  void rejectsBookingStartFromIncorrectState() {
    JobRepository repository = mock(JobRepository.class);
    when(repository.jobState("j")).thenReturn(Map.of("status", "posted", "assigned_provider_user_id", "provider"));
    JobsService service = new JobsService(repository, mock(AuditService.class), mock(NotificationService.class), mock(JobsSearchService.class), properties());

    assertThatThrownBy(() -> service.startBooking("j", "provider")).isInstanceOf(ApiException.class);
  }

  @Test
  void concurrentAcceptanceFailureProducesNoNotifications() {
    JobRepository repository = mock(JobRepository.class);
    NotificationService notifications = mock(NotificationService.class);
    AuditService audit = mock(AuditService.class);
    JobsService service = new JobsService(repository, audit, notifications, mock(JobsSearchService.class), properties());
    when(repository.lockApplicant("a", "owner")).thenReturn("p");
    when(repository.applicationWithJob("a")).thenReturn(Map.of("job_id", "j", "provider_user_id", "p",
        "seeker_user_id", "owner", "status", "applied", "job_status", "posted"));
    when(repository.workerEligible("p")).thenReturn(true);
    when(repository.acceptAuthorized("a", "owner")).thenReturn(Map.of());

    assertThatThrownBy(() -> service.acceptApplication("a", "owner"))
        .isInstanceOf(ApiException.class)
        .hasMessage("Job is no longer open for acceptance");
    verifyNoInteractions(audit, notifications);
    verify(repository, never()).resolvePendingApplications(any(), org.mockito.ArgumentMatchers.anyBoolean());
  }

  @Test
  void rejectionRecordsReasonAndCannotRejectAnAcceptedApplication() {
    JobRepository repository = mock(JobRepository.class);
    AuditService audit = mock(AuditService.class);
    JobsService service = new JobsService(repository, audit, mock(NotificationService.class),
        mock(JobsSearchService.class), properties());
    when(repository.applicationWithJob("a")).thenReturn(Map.of("job_id", "j", "provider_user_id", "p",
        "seeker_user_id", "owner", "status", "applied", "job_status", "posted"));
    when(repository.setApplicationStatus("a", "rejected")).thenReturn(Map.of("providerUserId", "p"));
    when(repository.findPublicUserId("p")).thenReturn("provider");

    assertThat(service.rejectApplication("a", "owner", "  quote is too high  ").providerUserId())
        .isEqualTo("provider");
    verify(audit).logEvent("owner", "p", "job_application_rejected", null,
        Map.of("jobId", "j", "applicationId", "a", "reason", "quote is too high"));

    when(repository.applicationWithJob("accepted")).thenReturn(Map.of("job_id", "j", "provider_user_id", "p",
        "seeker_user_id", "owner", "status", "accepted"));
    assertThatThrownBy(() -> service.rejectApplication("accepted", "owner", null))
        .isInstanceOf(ApiException.class)
        .hasMessage("Accepted application cannot be rejected directly");
  }

  @Test
  void revokeAssignmentHonorsConfiguredWindowAndRecordsReason() {
    JobRepository repository = mock(JobRepository.class);
    AuditService audit = mock(AuditService.class);
    NotificationService notifications = mock(NotificationService.class);
    JobsService service = new JobsService(repository, audit, notifications, mock(JobsSearchService.class), properties());
    when(repository.jobState("j")).thenReturn(Map.of("status", "accepted", "seeker_user_id", "owner",
        "assigned_provider_user_id", "provider", "accepted_application_id", "application"));
    when(repository.revokeWithinWindow("application", 30)).thenReturn(1);
    when(repository.reopenJob("j")).thenReturn(Map.of("seekerUserId", "owner"));
    when(repository.findPublicUserId("owner")).thenReturn("seeker");

    assertThat(service.revokeAssignment("j", "owner", "application", " another provider ").seekerUserId())
        .isEqualTo("seeker");
    verify(repository).revokeWithinWindow("application", 30);
    verify(audit).logEvent("owner", "provider", "job_assignment_revoked", null,
        Map.of("jobId", "j", "revokedApplicationId", "application", "reason", "another provider"));
    verify(notifications, org.mockito.Mockito.times(2)).create(any(), any(), any(), any(), any());

    when(repository.revokeWithinWindow("application", 30)).thenReturn(0);
    assertThatThrownBy(() -> service.revokeAssignment("j", "owner", "application", null))
        .isInstanceOf(ApiException.class)
        .hasMessage("The deadline to revoke this assignment has passed. Refresh the job.");
  }

  @Test
  void bookingLifecycleTransitionsNotifyAndAuditTheParticipants() {
    JobRepository repository = mock(JobRepository.class);
    AuditService audit = mock(AuditService.class);
    NotificationService notifications = mock(NotificationService.class);
    JobsService service = new JobsService(repository, audit, notifications, mock(JobsSearchService.class), properties());
    when(repository.lockAssignedWorker(any(), any())).thenReturn("provider");
    when(repository.workerEligible("provider")).thenReturn(true);
    when(repository.jobState("j"))
        .thenReturn(Map.of("status", "accepted", "seeker_user_id", "owner", "assigned_provider_user_id", "provider"))
        .thenReturn(Map.of("status", "in_progress", "seeker_user_id", "owner", "assigned_provider_user_id", "provider"))
        .thenReturn(Map.of("status", "completed", "seeker_user_id", "owner", "assigned_provider_user_id", "provider"))
        .thenReturn(Map.of("status", "payment_done", "seeker_user_id", "owner", "assigned_provider_user_id", "provider"))
        .thenReturn(Map.of("status", "payment_received", "seeker_user_id", "owner", "assigned_provider_user_id", "provider"));
    when(repository.transitionJobStatus(any(), any(), any())).thenAnswer(invocation ->
        Map.of("id", "j", "status", invocation.getArgument(2), "seekerPublicUserId", "owner", "assignedProviderUserId", "provider",
            "assignedProviderPublicUserId", "provider"));

    assertThat(service.startBooking("j", "provider").status()).isEqualTo("in_progress");
    assertThat(service.completeBooking("j", "owner").status()).isEqualTo("completed");
    assertThat(service.markPaymentDone("j", "owner").status()).isEqualTo("payment_done");
    assertThat(service.markPaymentReceived("j", "provider").status()).isEqualTo("payment_received");
    assertThat(service.closeBooking("j", "owner").status()).isEqualTo("closed");

    verify(repository).transitionJobStatus("j", "accepted", "in_progress");
    verify(repository).transitionJobStatus("j", "in_progress", "completed");
    verify(repository).transitionJobStatus("j", "completed", "payment_done");
    verify(repository).transitionJobStatus("j", "payment_done", "payment_received");
    verify(repository).transitionJobStatus("j", "payment_received", "closed");
    verify(notifications).create("owner", "job_booking_started", "Booking started",
        "Your assigned provider started the booking.", Map.of("jobId", "j"));
    verify(audit).logEvent("provider", "owner", "booking_payment_received", null, Map.of("jobId", "j"));
  }

  @Test
  void providerCanCancelAssignedBookingAndOwnerIsNotified() {
    JobRepository repository = mock(JobRepository.class);
    AuditService audit = mock(AuditService.class);
    NotificationService notifications = mock(NotificationService.class);
    JobsService service = new JobsService(repository, audit, notifications, mock(JobsSearchService.class), properties());
    when(repository.jobState("j")).thenReturn(Map.of("status", "in_progress", "seeker_user_id", "owner",
        "assigned_provider_user_id", "provider", "accepted_application_id", "application"));
    when(repository.transitionJobStatus("j", "in_progress", "cancelled")).thenReturn(
        Map.of("status", "cancelled", "seekerPublicUserId", "owner", "assignedProviderPublicUserId", "provider"));

    assertThat(service.cancelBooking("j", "provider", "application", "Unable to attend").status()).isEqualTo("cancelled");

    verify(repository).updateAcceptedApplicationStatus("application", "withdrawn");
    verify(audit).logEvent("provider", "owner", "booking_cancelled", null,
        Map.of("jobId", "j", "acceptedApplicationId", "application", "reason", "Unable to attend"));
    verify(notifications).create("owner", "job_booking_cancelled", "Booking cancelled",
        "A booking was cancelled.", Map.of("jobId", "j"));
  }

  @Test
  void ownerCanCancelUnassignedPostedJobWithoutInvalidAuditTarget() {
    JobRepository repository = mock(JobRepository.class);
    AuditService audit = mock(AuditService.class);
    NotificationService notifications = mock(NotificationService.class);
    JobsService service = new JobsService(repository, audit, notifications, mock(JobsSearchService.class), properties());
    Map<String, Object> posted = new java.util.HashMap<>();
    posted.put("status", "posted");
    posted.put("seeker_user_id", "owner");
    posted.put("assigned_provider_user_id", null);
    posted.put("accepted_application_id", null);
    when(repository.jobState("j")).thenReturn(posted);
    when(repository.transitionJobStatus("j", "posted", "cancelled")).thenReturn(
        Map.of("status", "cancelled", "seekerPublicUserId", "owner"));

    assertThat(service.cancelBooking("j", "owner", null, "Schedule changed").status()).isEqualTo("cancelled");

    Map<String, Object> metadata = new java.util.LinkedHashMap<>();
    metadata.put("jobId", "j");
    metadata.put("acceptedApplicationId", null);
    metadata.put("reason", "Schedule changed");
    verify(audit).logEvent("owner", null, "booking_cancelled", null, metadata);
    verifyNoInteractions(notifications);
  }

  @Test
  void withdrawalUpdatesPendingApplicationAndRejectsWrongActor() {
    JobRepository repository = mock(JobRepository.class);
    AuditService audit = mock(AuditService.class);
    JobsService service = new JobsService(repository, audit, mock(NotificationService.class),
        mock(JobsSearchService.class), properties());
    when(repository.applicationWithJob("a")).thenReturn(Map.of("job_id", "j", "provider_user_id", "provider",
        "seeker_user_id", "owner", "status", "applied"));
    when(repository.setApplicationStatus("a", "withdrawn")).thenReturn(Map.of(
        "providerPublicUserId", "member_provider", "status", "withdrawn"));

    JobsService.ApplicationRecord withdrawn = service.withdrawApplication("a", "provider");
    assertThat(withdrawn.providerUserId()).isEqualTo("member_provider");
    assertThat(withdrawn.status()).isEqualTo("withdrawn");
    verify(audit).logEvent("provider", "owner", "job_application_withdrawn", null,
        Map.of("jobId", "j", "applicationId", "a"));

    assertThatThrownBy(() -> service.withdrawApplication("a", "other"))
        .isInstanceOf(ApiException.class)
        .hasMessage("Only applicant can withdraw this application");
  }
}
