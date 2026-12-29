package com.illamhelp.api.jobs;

import com.illamhelp.api.common.ApiException;
import com.illamhelp.api.common.CommandReceipts;
import com.illamhelp.api.audit.AuditService;
import com.illamhelp.api.config.AppProperties;
import com.illamhelp.api.notifications.NotificationService;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.DecimalMax;
import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class JobsService {
  private static final Set<String> SEARCH_STATUSES = Set.of(
      "posted", "accepted", "in_progress", "completed", "payment_done", "payment_received", "closed", "cancelled");
  private static final Set<String> SEARCH_VISIBILITIES = Set.of("public", "connections_only");
  private final JobRepository jobRepository;
  private final AuditService auditService;
  private final NotificationService notificationService;
  private final JobsSearchService jobsSearchService;
  private final int assignmentRevokeWindowMinutes;

  public JobsService(JobRepository jobRepository, AuditService auditService, NotificationService notificationService,
      JobsSearchService jobsSearchService, AppProperties properties) {
    this.jobRepository = jobRepository;
    this.auditService = auditService;
    this.notificationService = notificationService;
    this.jobsSearchService = jobsSearchService;
    this.assignmentRevokeWindowMinutes = properties.jobAssignmentRevokeWindowMinutes();
  }

  public JobRecord getVisibleJob(String userId, UUID jobId) {
    return publicJobRecord(visibleJobRow(userId, jobId), userId);
  }

  private Map<String, Object> visibleJobRow(String userId, UUID jobId) {
    Map<String, Object> row = jobRepository.findVisibleJob(userId, jobId, assignmentRevokeWindowMinutes);
    if (row == null || row.isEmpty()) {
      throw new ApiException(HttpStatus.NOT_FOUND, "Job unavailable");
    }
    return row;
  }

  public List<JobRecord> search(String userId, SearchJobsRequest query) {
    String rawQuery = searchText(query.q(), 160, "q");
    String rawCategory = searchText(query.category(), 64, "category");
    String rawLocationText = searchText(query.locationText(), 160, "locationText");
    String q = likePattern(rawQuery);
    String category = likePattern(rawCategory);
    String locationText = likePattern(rawLocationText);
    Double minSeekerRating = decimal(query.minSeekerRating(), "minSeekerRating", 0, 5);
    String effectiveStatuses = Objects.requireNonNullElse(statuses(query.statuses()), "posted");
    String visibility = optionalText(query.visibility());
    if (visibility != null && !SEARCH_VISIBILITIES.contains(visibility)) {
      throw new ApiException(HttpStatus.BAD_REQUEST, "Check the job visibility filter.", "INVALID_INPUT");
    }
    Double latitude = decimal(query.latitude(), "latitude", -90, 90);
    Double longitude = decimal(query.longitude(), "longitude", -180, 180);
    Double radiusKm = decimal(query.radiusKm(), "radiusKm", 1, 100);
    if ((latitude != null || longitude != null || radiusKm != null)
        && (latitude == null || longitude == null || radiusKm == null)) {
      throw new ApiException(HttpStatus.BAD_REQUEST,
          "Latitude, longitude, and radiusKm must be provided together for geo search");
    }
    int limit = integer(query.limit(), 20, 1, 50, "limit");
    // No review source can rate a poster. Zero is only the filter value for an unrated owner.
    if (minSeekerRating != null && minSeekerRating > 0) return List.of();
    boolean canIncludePublic = !"connections_only".equals(visibility)
        && Arrays.asList(effectiveStatuses.split(",")).contains("posted");
    var indexed = !jobsSearchService.usePostgresRanking() && canIncludePublic
        ? jobsSearchService.searchJobIds(new JobsSearchService.SearchCriteria(rawQuery, rawCategory, rawLocationText, limit))
        : new JobsSearchService.SearchResult(false, List.of());

    // In mixed queries the public index only supplies ranking hints. SQL resolves the full audience.
    boolean onlyIndexCandidates = indexed.available() && "public".equals(visibility)
        && "posted".equals(effectiveStatuses) && rawQuery == null && rawLocationText == null
        && latitude == null;
    if (onlyIndexCandidates && indexed.ids().isEmpty()) return List.of();
    String[] preferredIds = indexed.available() ? indexed.ids().toArray(String[]::new) : null;
    return jobRepository.searchVisible(preferredIds, onlyIndexCandidates, userId, q, rawQuery, category, locationText, minSeekerRating,
        effectiveStatuses, visibility, latitude, longitude, radiusKm, limit)
        .stream().map(row -> publicJobRecord(row, userId)).toList();
  }

  public record SearchJobsRequest(
      String q,
      String category,
      String locationText,
      Double minSeekerRating,
      String statuses,
      String visibility,
      Double latitude,
      Double longitude,
      Double radiusKm,
      Integer limit) {
  }

  public record JobRecord(String id, String seekerUserId, String category, String title, String description,
      String locationText, Double locationLatitude, Double locationLongitude, Double seekerRating, String visibility,
      String status, String assignedProviderUserId, String acceptedApplicationId, String assignmentRevokeUntil,
      String serverNow, String createdAt, String updatedAt,
      @com.fasterxml.jackson.annotation.JsonInclude(com.fasterxml.jackson.annotation.JsonInclude.Include.NON_NULL)
      Boolean bookingPaused) implements CommandReceipts.Resource {
  }

  public record ApplicationRecord(String id, String jobId, String providerUserId, String status, String message,
      String createdAt, String updatedAt) implements CommandReceipts.Resource {
  }

  @Transactional
  public JobRecord create(String userId, CreateJobRequest request) {
    if ((request.locationLatitude() == null) != (request.locationLongitude() == null)) {
      throw new ApiException(HttpStatus.BAD_REQUEST,
          "locationLatitude and locationLongitude must be provided together");
    }
    Map<String, Object> job = jobRepository.createJob(userId, request.category(), request.title(), request.description(),
        request.locationText(), request.locationLabel(), request.visibility() == null ? "public" : request.visibility(),
        request.locationLatitude(), request.locationLongitude());
    auditService.logEvent(userId, null, "job_created", null, Map.of("jobId", String.valueOf(job.get("id"))));
    return publicJobRecord(job, userId);
  }

  @Transactional
  public ApplicationRecord apply(String userId, String jobId, ApplyJobRequest request) {
    Map<String, Object> eligibility = jobRepository.applicationEligibility(userId, jobId);
    if (eligibility == null || eligibility.isEmpty()) {
      throw new ApiException(HttpStatus.NOT_FOUND, "Job not found");
    }
    String seekerUserId = String.valueOf(eligibility.get("seeker_user_id"));
    if (userId.equals(seekerUserId)) {
      throw new ApiException(HttpStatus.BAD_REQUEST, "Job owner cannot apply to their own job");
    }
    if (!"posted".equals(String.valueOf(eligibility.get("status")))) {
      throw new ApiException(HttpStatus.CONFLICT, "Job is no longer open for applications");
    }
    Map<String, Object> application = jobRepository.applyAuthorized(userId, jobId, request == null ? null : request.message());
    if (application == null || application.isEmpty()) {
      var existing = jobRepository.ownApplication(jobId, userId);
      if (existing != null && !existing.isEmpty()) {
        var previous = applicationRecord(existing);
        if ("applied".equals(previous.status())) return previous;
        throw new ApiException(HttpStatus.CONFLICT, "Your application is final. Choose another job.");
      }
      throw new ApiException(HttpStatus.CONFLICT, "Job is no longer open for applications");
    }
    auditService.logEvent(userId, seekerUserId, "job_application_submitted", null,
        Map.of("jobId", jobId, "applicationId", String.valueOf(application.get("id"))));
    notificationService.create(seekerUserId, "job_application_received", "New application received",
        "A provider applied to your job.", Map.of("jobId", jobId, "applicationId", String.valueOf(application.get("id"))));
    return publicApplicationRecord(application);
  }

  public JobRecord replayRevoke(String id, String actor) {
    var current = visibleJobRow(actor, UUID.fromString(id));
    if (!actor.equals(string(current, "seekerUserId")) || !"posted".equals(string(current, "status"))) {
      throw new ApiException(HttpStatus.CONFLICT, "This job has changed. Refresh the job.", "COMMAND_SUPERSEDED");
    }
    return publicJobRecord(current, actor);
  }

  public ApplicationRecord replayApplication(String id, String actor, String action) {
    var row = jobRepository.applicationByParticipant(id, actor);
    if (row == null || row.isEmpty()) throw new ApiException(HttpStatus.NOT_FOUND, "Application unavailable");
    var result = publicApplicationRecord(row);
    if ((action.equals("apply") && List.of("withdrawn", "rejected", "cancelled").contains(result.status()))
        || (action.equals("assign") && !result.status().equals("accepted"))) {
      throw new ApiException(HttpStatus.CONFLICT, "This application is no longer active. Refresh the job.", "COMMAND_SUPERSEDED");
    }
    return result;
  }

  @Transactional
  public ApplicationRecord changeShortlist(String id, String actor, boolean add) {
    // Serialize against assignment, rejection, cancellation and withdrawal on this job.
    var application = applicationWithJob(id);
    if (!actor.equals(String.valueOf(application.get("seeker_user_id")))) {
      throw new ApiException(HttpStatus.FORBIDDEN, "Only the job owner can manage applicants.");
    }
    if (jobRepository.changeShortlist(id, actor, add ? "applied" : "shortlisted", add ? "shortlisted" : "applied") != 1) {
      throw new ApiException(HttpStatus.CONFLICT, "This application has changed. Refresh the applicant list.");
    }
    // The owner-scoped command receipt records the action. No peer event or staff timeline entry.
    return replayShortlist(id, actor, add);
  }

  public ApplicationRecord replayShortlist(String id, String actor, boolean add) {
    var result = jobRepository.shortlistResult(id, actor, add ? "shortlisted" : "applied");
    if (result == null || result.isEmpty()) {
      throw new ApiException(HttpStatus.CONFLICT, "Refresh the applicant list to see the current decision.", "COMMAND_SUPERSEDED");
    }
    return ownerApplicationRecord(result);
  }

  @Transactional
  public ApplicationRecord acceptApplication(String applicationId, String seekerUserId) {
    String lockedWorker = jobRepository.lockApplicant(applicationId, seekerUserId);
    Map<String, Object> application = applicationWithJob(applicationId);
    if (!seekerUserId.equals(String.valueOf(application.get("seeker_user_id")))) {
      throw new ApiException(HttpStatus.FORBIDDEN, "Only job owner can accept applications");
    }
    if (!List.of("applied", "shortlisted").contains(String.valueOf(application.get("status")))) {
      throw new ApiException(HttpStatus.CONFLICT, "Only active applications can be accepted");
    }
    if (!"posted".equals(String.valueOf(application.get("job_status")))) {
      throw new ApiException(HttpStatus.CONFLICT, "Job is no longer open for acceptance");
    }

    String jobId = String.valueOf(application.get("job_id"));
    String providerUserId = String.valueOf(application.get("provider_user_id"));
    if (!providerUserId.equals(lockedWorker)) {
      throw new ApiException(HttpStatus.CONFLICT, "Job is no longer open for acceptance");
    }
    if (!eligibleWorker(lockedWorker)) {
      throw new ApiException(HttpStatus.CONFLICT, "You can’t assign this applicant right now. Choose another applicant or try later.",
          "APPLICANT_NOT_ELIGIBLE");
    }
    Map<String, Object> accepted = jobRepository.acceptAuthorized(applicationId, seekerUserId);
    requireChanged(accepted, "Job is no longer open for acceptance");
    jobRepository.resolvePendingApplications(jobId, false);
    auditService.logEvent(seekerUserId, String.valueOf(application.get("provider_user_id")), "job_application_accepted", null,
        Map.of("jobId", String.valueOf(application.get("job_id")), "applicationId", applicationId));
    notificationService.create(String.valueOf(application.get("provider_user_id")), "job_application_accepted", "Application accepted!",
        "Your job application has been accepted.", Map.of("jobId", String.valueOf(application.get("job_id")), "applicationId", applicationId));
    notificationService.create(seekerUserId, "job_application_accepted", "Provider assigned",
        "You assigned a provider. Booking can start now.", Map.of("jobId", String.valueOf(application.get("job_id")), "applicationId", applicationId));
    return publicApplicationRecord(accepted);
  }

  @Transactional
  public ApplicationRecord rejectApplication(String applicationId, String seekerUserId, String reason) {
    Map<String, Object> application = applicationWithJob(applicationId);
    if (!seekerUserId.equals(String.valueOf(application.get("seeker_user_id")))) {
      throw new ApiException(HttpStatus.FORBIDDEN, "Only job owner can reject applications");
    }
    String status = String.valueOf(application.get("status"));
    if ("rejected".equals(status)) {
      return publicApplicationRecord(jobRepository.applicationById(applicationId));
    }
    if ("withdrawn".equals(status)) {
      throw new ApiException(HttpStatus.CONFLICT, "Cannot reject an application already withdrawn");
    }
    if ("accepted".equals(status)) {
      throw new ApiException(HttpStatus.CONFLICT, "Accepted application cannot be rejected directly");
    }
    if (!"posted".equals(String.valueOf(application.get("job_status")))) {
      throw new ApiException(HttpStatus.CONFLICT, "This job is no longer open. Refresh the job.");
    }
    Map<String, Object> updated = setApplicationStatus(applicationId, "rejected");
    requireChanged(updated, "Application is no longer active");
    auditService.logEvent(seekerUserId, String.valueOf(application.get("provider_user_id")), "job_application_rejected", null,
        eventMetadata("jobId", String.valueOf(application.get("job_id")), "applicationId", applicationId,
            "reason", normalizedReason(reason)));
    notificationService.create(String.valueOf(application.get("provider_user_id")), "job_application_rejected", "Application rejected",
        "Your job application was not selected.", Map.of("jobId", String.valueOf(application.get("job_id")), "applicationId", applicationId));
    return publicApplicationRecord(updated);
  }

  @Transactional
  public ApplicationRecord withdrawApplication(String applicationId, String providerUserId) {
    Map<String, Object> application = applicationWithJob(applicationId);
    if (!providerUserId.equals(String.valueOf(application.get("provider_user_id")))) {
      throw new ApiException(HttpStatus.BAD_REQUEST, "Only applicant can withdraw this application");
    }
    String status = String.valueOf(application.get("status"));
    if ("withdrawn".equals(status)) {
      return publicApplicationRecord(jobRepository.applicationById(applicationId));
    }
    if ("cancelled".equals(status)) {
      throw new ApiException(HttpStatus.CONFLICT, "The owner cancelled this job. Refresh your applications.");
    }
    if ("accepted".equals(status)) {
      throw new ApiException(HttpStatus.CONFLICT, "You’re assigned to this job. Use Cancel booking instead.");
    }
    if ("rejected".equals(status)) {
      throw new ApiException(HttpStatus.CONFLICT, "This application is no longer active. Refresh your applications.");
    }
    Map<String, Object> updated = setApplicationStatus(applicationId, "withdrawn");
    requireChanged(updated, "Application is no longer active");
    auditService.logEvent(providerUserId, String.valueOf(application.get("seeker_user_id")), "job_application_withdrawn", null,
        Map.of("jobId", String.valueOf(application.get("job_id")), "applicationId", applicationId));
    return publicApplicationRecord(updated);
  }

  private Map<String, Object> setApplicationStatus(String applicationId, String status) {
    return jobRepository.setApplicationStatus(applicationId, status);
  }

  @Transactional
  public JobRecord startBooking(String jobId, String actorUserId) {
    String lockedWorker = jobRepository.lockAssignedWorker(jobId, actorUserId);
    Map<String, Object> job = participantJob(jobId, actorUserId);
    if (!"accepted".equals(String.valueOf(job.get("status")))) {
      throw new ApiException(HttpStatus.CONFLICT, "This booking has changed. Refresh the job.");
    }
    if (!actorUserId.equals(String.valueOf(job.get("assigned_provider_user_id")))) {
      throw new ApiException(HttpStatus.BAD_REQUEST, "Only assigned provider can start this booking");
    }
    requireBookingProgress(job, lockedWorker);
    Map<String, Object> updated = setJobStatus(jobId, "accepted", "in_progress");
    auditService.logEvent(actorUserId, String.valueOf(job.get("seeker_user_id")), "booking_started", null, Map.of("jobId", jobId));
    notificationService.create(String.valueOf(job.get("seeker_user_id")), "job_booking_started", "Booking started",
        "Your assigned provider started the booking.", Map.of("jobId", jobId));
    return publicJobRecord(updated, actorUserId);
  }

  @Transactional
  public JobRecord completeBooking(String jobId, String actorUserId) {
    Map<String, Object> updated = ownerTransition(jobId, actorUserId, "in_progress", "completed", "Only in-progress jobs can be completed", "Only job owner can complete this booking");
    String provider = string(updated, "assignedProviderUserId");
    auditService.logEvent(actorUserId, provider, "booking_completed", null, Map.of("jobId", jobId));
    notificationService.create(provider, "job_booking_completed", "Work marked complete",
        "The owner marked the work complete. Payment is a separate step.", Map.of("jobId", jobId));
    return publicJobRecord(updated, actorUserId);
  }

  @Transactional
  public JobRecord markPaymentDone(String jobId, String actorUserId) {
    Map<String, Object> updated = ownerTransition(jobId, actorUserId, "completed", "payment_done", "Payment can be marked done only after job completion", "Only job owner can mark payment done");
    String provider = string(updated, "assignedProviderUserId");
    auditService.logEvent(actorUserId, provider, "booking_payment_marked_done", null, Map.of("jobId", jobId));
    notificationService.create(provider, "job_payment_done", "Owner marked payment as sent",
        "Check that you received the payment before confirming.", Map.of("jobId", jobId));
    return publicJobRecord(updated, actorUserId);
  }

  @Transactional
  public JobRecord markPaymentReceived(String jobId, String actorUserId) {
    String lockedWorker = jobRepository.lockAssignedWorker(jobId, actorUserId);
    Map<String, Object> job = participantJob(jobId, actorUserId);
    if (!"payment_done".equals(String.valueOf(job.get("status")))) {
      throw new ApiException(HttpStatus.CONFLICT, "Payment can be received only after owner marks payment done");
    }
    if (!actorUserId.equals(String.valueOf(job.get("assigned_provider_user_id")))) {
      throw new ApiException(HttpStatus.BAD_REQUEST, "Only assigned provider can mark payment received");
    }
    requireBookingProgress(job, lockedWorker);
    Map<String, Object> updated = setJobStatus(jobId, "payment_done", "payment_received");
    auditService.logEvent(actorUserId, String.valueOf(job.get("seeker_user_id")), "booking_payment_received", null, Map.of("jobId", jobId));
    notificationService.create(string(job, "seeker_user_id"), "job_payment_received", "Provider confirmed payment",
        "The provider confirmed receipt. You can now close the job.", Map.of("jobId", jobId));
    return publicJobRecord(updated, actorUserId);
  }

  @Transactional
  public JobRecord closeBooking(String jobId, String actorUserId) {
    Map<String, Object> updated = ownerTransition(jobId, actorUserId, "payment_received", "closed", "Job can be closed only after payment is received", "Only job owner can close this booking");
    String provider = string(updated, "assignedProviderUserId");
    auditService.logEvent(actorUserId, provider, "booking_closed", null, Map.of("jobId", jobId));
    notificationService.create(provider, "job_booking_closed", "Job closed",
        "The owner closed the job. You can still view it in Assigned to me.", Map.of("jobId", jobId));
    return publicJobRecord(updated, actorUserId);
  }

  @Transactional
  public JobRecord revokeAssignment(String jobId, String actorUserId, String applicationId, String reason) {
    jobRepository.lockAssignedWorker(jobId, actorUserId); // Serialize notices without requiring eligibility.
    Map<String, Object> job = participantJob(jobId, actorUserId);
    if (!actorUserId.equals(String.valueOf(job.get("seeker_user_id")))) {
      throw new ApiException(HttpStatus.FORBIDDEN, "Only the job owner can revoke an assignment.");
    }
    if (!"accepted".equals(string(job, "status")) || !applicationId.equals(string(job, "accepted_application_id"))
        || job.get("assigned_provider_user_id") == null) {
      throw new ApiException(HttpStatus.CONFLICT, "This assignment has changed. Refresh the job.");
    }
    if (jobRepository.revokeWithinWindow(applicationId, assignmentRevokeWindowMinutes) != 1) {
      throw new ApiException(HttpStatus.CONFLICT, "The deadline to revoke this assignment has passed. Refresh the job.",
          "ASSIGNMENT_REVOKE_EXPIRED");
    }
    Map<String, Object> updated = jobRepository.reopenJob(jobId);
    requireChanged(updated, "Assignment is no longer active");
    auditService.logEvent(actorUserId, String.valueOf(job.get("assigned_provider_user_id")), "job_assignment_revoked", null,
        eventMetadata("jobId", jobId, "revokedApplicationId", applicationId, "reason", normalizedReason(reason)));
    notificationService.create(string(job, "assigned_provider_user_id"), "job_assignment_revoked", "Assignment revoked",
        "The owner ended your assignment before work started. You can find other jobs in Discover.", Map.of("jobId", jobId));
    notificationService.create(actorUserId, "job_assignment_revoked", "Job reopened",
        "Wait for new applications before assigning this job again.", Map.of("jobId", jobId));
    return publicJobRecord(updated, actorUserId);
  }

  @Transactional
  public JobRecord cancelBooking(String jobId, String actorUserId, String applicationId, String reason) {
    jobRepository.lockAssignedWorker(jobId, actorUserId); // Serialize notices without requiring eligibility.
    Map<String, Object> job = participantJob(jobId, actorUserId);
    if (!Objects.equals(applicationId, string(job, "accepted_application_id"))) {
      throw new ApiException(HttpStatus.CONFLICT, "This assignment has changed. Refresh the job before cancelling.", "COMMAND_SUPERSEDED");
    }
    if ("cancelled".equals(String.valueOf(job.get("status")))) {
      return publicJobRecord(jobRepository.findIndexableJob(jobId), actorUserId);
    }
    if (!List.of("posted", "accepted", "in_progress").contains(String.valueOf(job.get("status")))) {
      throw new ApiException(HttpStatus.CONFLICT, "This job can no longer be cancelled. Refresh the job.", "COMMAND_SUPERSEDED");
    }
    if (job.get("accepted_application_id") != null) {
      String nextStatus = actorUserId.equals(String.valueOf(job.get("assigned_provider_user_id"))) ? "withdrawn" : "rejected";
      jobRepository.updateAcceptedApplicationStatus(String.valueOf(job.get("accepted_application_id")), nextStatus);
    }
    Map<String, Object> updated = setJobStatus(jobId, String.valueOf(job.get("status")), "cancelled");
    if ("posted".equals(string(job, "status"))) jobRepository.resolvePendingApplications(jobId, true);
    Object targetValue = actorUserId.equals(String.valueOf(job.get("seeker_user_id")))
        ? job.get("assigned_provider_user_id")
        : job.get("seeker_user_id");
    String target = targetValue == null ? null : String.valueOf(targetValue);
    auditService.logEvent(actorUserId, target, "booking_cancelled", null,
        eventMetadata("jobId", jobId, "acceptedApplicationId", job.get("accepted_application_id"),
            "reason", normalizedReason(reason)));
    if (target != null) {
      notificationService.create(target, "job_booking_cancelled", "Booking cancelled",
          "A booking was cancelled.", Map.of("jobId", jobId));
    }
    return publicJobRecord(updated, actorUserId);
  }

  private Map<String, Object> ownerTransition(String jobId, String actorUserId, String fromStatus, String toStatus, String stateMessage, String authMessage) {
    String lockedWorker = jobRepository.lockAssignedWorker(jobId, actorUserId);
    Map<String, Object> job = participantJob(jobId, actorUserId);
    if (!fromStatus.equals(String.valueOf(job.get("status")))) {
      throw new ApiException(HttpStatus.CONFLICT, stateMessage);
    }
    if (!actorUserId.equals(String.valueOf(job.get("seeker_user_id")))) {
      throw new ApiException(HttpStatus.BAD_REQUEST, authMessage);
    }
    requireBookingProgress(job, lockedWorker);
    return setJobStatus(jobId, fromStatus, toStatus);
  }

  private boolean eligibleWorker(String worker) {
    jobRepository.lockWorkerDocuments(worker);
    return jobRepository.workerEligible(worker);
  }

  private void requireBookingProgress(Map<String, Object> job, String lockedWorker) {
    if (lockedWorker == null || !lockedWorker.equals(string(job, "assigned_provider_user_id"))) {
      throw new ApiException(HttpStatus.CONFLICT, "This booking has changed. Refresh the job.");
    }
    if (eligibleWorker(lockedWorker)) return;
    if ("accepted".equals(string(job, "status"))) {
      throw new ApiException(HttpStatus.CONFLICT, "Open Verify and submit your Government ID for review before starting work.",
          "WORKER_VERIFICATION_REQUIRED");
    }
    throw new ApiException(HttpStatus.CONFLICT, "This booking is paused for staff review. Check the job again later.",
        "BOOKING_REVIEW_REQUIRED");
  }

  private Map<String, Object> setJobStatus(String jobId, String expectedStatus, String status) {
    Map<String, Object> updated = jobRepository.transitionJobStatus(jobId, expectedStatus, status);
    requireChanged(updated, "Job status changed before this operation completed");
    return updated;
  }

  private void requireChanged(Map<String, Object> changed, String message) {
    if (changed == null || changed.isEmpty()) {
      throw new ApiException(HttpStatus.CONFLICT, message);
    }
  }

  private Map<String, Object> participantJob(String jobId, String actor) {
    var job = jobRepository.jobState(jobId);
    if (job == null || !(actor.equals(string(job, "seeker_user_id")) || actor.equals(string(job, "assigned_provider_user_id")))) {
      throw new ApiException(HttpStatus.NOT_FOUND, "Job unavailable");
    }
    return job;
  }

  private Map<String, Object> applicationWithJob(String applicationId) {
    var application = jobRepository.applicationWithJob(applicationId);
    if (application == null || application.isEmpty()) {
      throw new ApiException(HttpStatus.NOT_FOUND, "Application unavailable");
    }
    return application;
  }

  private String normalizedReason(String reason) {
    return reason == null || reason.isBlank() ? null : reason.trim();
  }

  private Map<String, Object> eventMetadata(Object... entries) {
    Map<String, Object> metadata = new LinkedHashMap<>();
    for (int index = 0; index < entries.length; index += 2) {
      metadata.put(String.valueOf(entries[index]), entries[index + 1]);
    }
    return metadata;
  }

  private Map<String, Object> publicizeJob(Map<String, Object> job) {
    Map<String, Object> publicJob = new LinkedHashMap<>(job);
    publicJob.put("seekerUserId", job.containsKey("seekerPublicUserId")
        ? job.get("seekerPublicUserId") : publicUserId(job.get("seekerUserId")));
    publicJob.put("assignedProviderUserId", job.containsKey("assignedProviderPublicUserId")
        ? job.get("assignedProviderPublicUserId") : publicUserId(job.get("assignedProviderUserId")));
    publicJob.remove("seekerPublicUserId");
    publicJob.remove("assignedProviderPublicUserId");
    return publicJob;
  }

  private Map<String, Object> publicizeApplication(Map<String, Object> application) {
    Map<String, Object> publicApplication = new LinkedHashMap<>(application);
    publicApplication.put("providerUserId", application.containsKey("providerPublicUserId")
        ? application.get("providerPublicUserId") : publicUserId(application.get("providerUserId")));
    publicApplication.remove("providerPublicUserId");
    return publicApplication;
  }

  private JobRecord publicJobRecord(Map<String, Object> job, String actor) {
    var visible = publicizeJob(job);
    // An assignment never turns search results, ordinary reads or command replays into address disclosures.
    if (!actor.equals(string(job, "seekerUserId"))) {
      visible.put("locationText", Objects.toString(job.get("locationLabel"), ""));
      visible.put("locationLatitude", null);
      visible.put("locationLongitude", null);
    }
    return jobRecord(visible);
  }

  private ApplicationRecord publicApplicationRecord(Map<String, Object> application) {
    return applicationRecord(publicizeApplication(application));
  }

  static JobRecord jobRecord(Map<String, Object> job) {
    return new JobRecord(
        string(job, "id"),
        string(job, "seekerUserId"),
        string(job, "category"),
        string(job, "title"),
        string(job, "description"),
        string(job, "locationText"),
        doubleValue(job, "locationLatitude"),
        doubleValue(job, "locationLongitude"),
        null, // A worker's work history cannot establish a rating as a job owner.
        string(job, "visibility"),
        string(job, "status"),
        string(job, "assignedProviderUserId"),
        string(job, "acceptedApplicationId"),
        string(job, "assignmentRevokeUntil"),
        string(job, "serverNow"),
        string(job, "createdAt"),
        string(job, "updatedAt"),
        (Boolean) job.get("bookingPaused"));
  }

  static String applicantStatus(String status) {
    return "shortlisted".equals(status) ? "applied" : status;
  }

  static ApplicationRecord applicationRecord(Map<String, Object> application) {
    return applicationRecord(application, applicantStatus(string(application, "status")));
  }

  private static ApplicationRecord ownerApplicationRecord(Map<String, Object> application) {
    return applicationRecord(application, string(application, "status"));
  }

  private static ApplicationRecord applicationRecord(Map<String, Object> application, String status) {
    return new ApplicationRecord(
        string(application, "id"),
        string(application, "jobId"),
        string(application, "providerUserId"),
        status,
        string(application, "message"),
        string(application, "createdAt"),
        string(application, "updatedAt"));
  }

  private static String string(Map<String, Object> row, String key) {
    Object value = row.get(key);
    return value == null ? null : String.valueOf(value);
  }

  private static Double doubleValue(Map<String, Object> row, String key) {
    Object value = row.get(key);
    if (value == null) {
      return null;
    }
    return value instanceof Number number ? number.doubleValue() : Double.valueOf(String.valueOf(value));
  }

  private String publicUserId(Object userId) {
    if (userId == null) {
      return null;
    }
    return jobRepository.findPublicUserId(String.valueOf(userId));
  }

  private String searchText(Object value, int maxLength, String field) {
    String normalized = optionalText(value);
    if (normalized == null) {
      return null;
    }
    if (normalized.length() > maxLength) {
      throw new ApiException(HttpStatus.BAD_REQUEST, field + " is too long");
    }
    return normalized;
  }

  private String likePattern(String value) {
    return value == null ? null : "%" + value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%";
  }

  private String optionalText(Object value) {
    if (value == null) {
      return null;
    }
    String normalized = String.valueOf(value).trim();
    return normalized.isEmpty() ? null : normalized.toLowerCase();
  }

  private String statuses(Object value) {
    String normalized = optionalText(value);
    if (normalized == null) {
      return null;
    }
    List<String> statuses = Arrays.stream(normalized.split(","))
        .map(String::trim)
        .filter(item -> !item.isBlank())
        .toList();
    if (!SEARCH_STATUSES.containsAll(statuses)) {
      throw new ApiException(HttpStatus.BAD_REQUEST, "Check the job status filter.", "INVALID_INPUT");
    }
    return statuses.isEmpty() ? null : String.join(",", statuses);
  }

  private Double decimal(Object value, String field, double minimum, double maximum) {
    String normalized = optionalText(value);
    if (normalized == null) {
      return null;
    }
    try {
      double parsed = Double.parseDouble(normalized);
      if (!Double.isFinite(parsed) || parsed < minimum || parsed > maximum) {
        throw new ApiException(HttpStatus.BAD_REQUEST, field + " is outside the allowed range");
      }
      return parsed;
    } catch (NumberFormatException exception) {
      throw new ApiException(HttpStatus.BAD_REQUEST, field + " must be a number");
    }
  }

  private int integer(Object value, int fallback, int minimum, int maximum, String field) {
    String normalized = optionalText(value);
    if (normalized == null) {
      return fallback;
    }
    try {
      int parsed = Integer.parseInt(normalized);
      if (parsed < minimum || parsed > maximum) {
        throw new ApiException(HttpStatus.BAD_REQUEST, field + " is outside the allowed range");
      }
      return parsed;
    } catch (NumberFormatException exception) {
      throw new ApiException(HttpStatus.BAD_REQUEST, field + " must be an integer");
    }
  }

  public record CreateJobRequest(
      @NotBlank @Size(min = 2, max = 64) String category,
      @NotBlank @Size(min = 4, max = 120) String title,
      @NotBlank @Size(min = 10, max = 1000) String description,
      @NotBlank @Size(min = 2, max = 160) String locationText,
      @Size(max = 160) String locationLabel,
      @NotBlank @Pattern(regexp = "public|connections_only") String visibility,
      @DecimalMin("-90.0") @DecimalMax("90.0") Double locationLatitude,
      @DecimalMin("-180.0") @DecimalMax("180.0") Double locationLongitude) {
  }

  public record ApplyJobRequest(@Size(min = 4, max = 500) String message) {
  }

  public record ReasonRequest(@Size(min = 2, max = 240) String reason) {
  }

  public record CancelBookingRequest(UUID applicationId, @Size(min = 2, max = 240) String reason) {
  }

  public record RevokeAssignmentRequest(@NotNull UUID applicationId, @Size(min = 2, max = 240) String reason) {
  }
}
