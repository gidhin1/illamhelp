package com.illamhelp.api.jobs;

import com.illamhelp.api.common.ApiException;
import com.illamhelp.api.common.CurrentUser;
import com.illamhelp.api.common.CommandReceipts;
import jakarta.validation.Valid;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.ModelAttribute;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

@RestController
public class JobsController {
  private final JobsService jobsService;
  private final ApplicantRoster roster;

  private final CommandReceipts commands;

  public JobsController(JobsService jobsService, CommandReceipts commands, ApplicantRoster roster) {
    this.commands = commands;
    this.jobsService = jobsService;
    this.roster = roster;
  }

  @GetMapping("/jobs/{id}")
  public JobsService.JobRecord get(@AuthenticationPrincipal Jwt jwt, @PathVariable String id) {
    return jobsService.getVisibleJob(CurrentUser.fromJwt(jwt).userId(), jobId(id));
  }

  private static UUID jobId(String id) {
    UUID jobId;
    try {
      jobId = UUID.fromString(id);
    } catch (IllegalArgumentException invalidId) {
      throw new ApiException(HttpStatus.NOT_FOUND, "Job unavailable");
    }
    if (!jobId.toString().equalsIgnoreCase(id)) {
      throw new ApiException(HttpStatus.NOT_FOUND, "Job unavailable");
    }
    return jobId;
  }

  @GetMapping("/jobs/search")
  public List<JobsService.JobRecord> search(@AuthenticationPrincipal Jwt jwt,
      @Valid @ModelAttribute JobsService.SearchJobsRequest request) {
    return jobsService.search(CurrentUser.fromJwt(jwt).userId(), request);
  }

  @PostMapping("/jobs")
  @ResponseStatus(HttpStatus.CREATED)
  public JobsService.JobRecord create(@AuthenticationPrincipal Jwt jwt, @Valid @RequestBody JobsService.CreateJobRequest request,
      @RequestHeader("Idempotency-Key") String key) {
    String actor = CurrentUser.fromJwt(jwt).userId();
    return commands.run(actor, "jobs.post", key, null, request,
        () -> jobsService.create(actor, request), result -> jobsService.getVisibleJob(actor, UUID.fromString(result)));
  }

  @PostMapping("/jobs/{id}/apply")
  @ResponseStatus(HttpStatus.CREATED)
  public JobsService.ApplicationRecord apply(@AuthenticationPrincipal Jwt jwt, @PathVariable String id,
      @Valid @RequestBody(required = false) JobsService.ApplyJobRequest request,
      @RequestHeader("Idempotency-Key") String key) {
    String actor = CurrentUser.fromJwt(jwt).userId();
    return commands.run(actor, "jobs.apply", key, id, request == null ? null : request.message(),
        () -> jobsService.apply(actor, id, request), result -> jobsService.replayApplication(result, actor, "apply"));
  }

  @GetMapping("/jobs/{id}/applications")
  public ApplicantRoster.Page listApplications(@AuthenticationPrincipal Jwt jwt, @PathVariable String id,
      @ModelAttribute JobListsController.Paging page, @RequestParam(defaultValue = "false") boolean shortlistedOnly) {
    return roster.page(UUID.fromString(CurrentUser.fromJwt(jwt).userId()), jobId(id), page.limit(), page.cursor(), shortlistedOnly);
  }

  @PostMapping("/jobs/applications/{applicationId}/shortlist")
  @ResponseStatus(HttpStatus.CREATED)
  public JobsService.ApplicationRecord shortlist(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID applicationId,
      @RequestHeader("Idempotency-Key") String key) {
    return changeShortlist(CurrentUser.fromJwt(jwt).userId(), applicationId.toString(), key, true);
  }

  @PostMapping("/jobs/applications/{applicationId}/unshortlist")
  @ResponseStatus(HttpStatus.CREATED)
  public JobsService.ApplicationRecord unshortlist(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID applicationId,
      @RequestHeader("Idempotency-Key") String key) {
    return changeShortlist(CurrentUser.fromJwt(jwt).userId(), applicationId.toString(), key, false);
  }

  private JobsService.ApplicationRecord changeShortlist(String actor, String id, String key, boolean add) {
    return commands.run(actor, add ? "jobs.shortlist" : "jobs.unshortlist", key, id, null,
        () -> jobsService.changeShortlist(id, actor, add), result -> jobsService.replayShortlist(result, actor, add));
  }

  @PostMapping("/jobs/applications/{applicationId}/accept")
  @ResponseStatus(HttpStatus.CREATED)
  public JobsService.ApplicationRecord accept(@AuthenticationPrincipal Jwt jwt, @PathVariable String applicationId,
      @RequestHeader("Idempotency-Key") String key) {
    String actor = CurrentUser.fromJwt(jwt).userId();
    return commands.run(actor, "jobs.assign", key, applicationId, null,
        () -> jobsService.acceptApplication(applicationId, actor), result -> jobsService.replayApplication(result, actor, "assign"));
  }

  @PostMapping("/jobs/applications/{applicationId}/reject")
  @ResponseStatus(HttpStatus.CREATED)
  public JobsService.ApplicationRecord reject(@AuthenticationPrincipal Jwt jwt, @PathVariable String applicationId,
      @Valid @RequestBody(required = false) JobsService.ReasonRequest request,
      @RequestHeader("Idempotency-Key") String key) {
    String actor = CurrentUser.fromJwt(jwt).userId();
    return commands.run(actor, "jobs.reject", key, applicationId, reason(request),
        () -> jobsService.rejectApplication(applicationId, actor, reason(request)), result -> jobsService.replayApplication(result, actor, "reject"));
  }

  @PostMapping("/jobs/applications/{applicationId}/withdraw")
  @ResponseStatus(HttpStatus.CREATED)
  public JobsService.ApplicationRecord withdraw(@AuthenticationPrincipal Jwt jwt, @PathVariable String applicationId,
      @RequestHeader("Idempotency-Key") String key) {
    String actor = CurrentUser.fromJwt(jwt).userId();
    return commands.run(actor, "jobs.withdraw", key, applicationId, null,
        () -> jobsService.withdrawApplication(applicationId, actor), result -> jobsService.replayApplication(result, actor, "withdraw"));
  }

  @PostMapping("/jobs/{id}/booking/start")
  @ResponseStatus(HttpStatus.CREATED)
  public JobsService.JobRecord start(@AuthenticationPrincipal Jwt jwt, @PathVariable String id,
      @RequestHeader("Idempotency-Key") String key) {
    String actor = CurrentUser.fromJwt(jwt).userId();
    return commands.run(actor, "jobs.start", key, id, null,
        () -> jobsService.startBooking(id, actor), result -> jobsService.getVisibleJob(actor, UUID.fromString(result)));
  }

  @PostMapping("/jobs/{id}/booking/complete")
  @ResponseStatus(HttpStatus.CREATED)
  public JobsService.JobRecord complete(@AuthenticationPrincipal Jwt jwt, @PathVariable String id,
      @RequestHeader("Idempotency-Key") String key) {
    String actor = CurrentUser.fromJwt(jwt).userId();
    return commands.run(actor, "jobs.complete", key, id, null,
        () -> jobsService.completeBooking(id, actor), result -> jobsService.getVisibleJob(actor, UUID.fromString(result)));
  }

  @PostMapping("/jobs/{id}/booking/payment-done")
  @ResponseStatus(HttpStatus.CREATED)
  public JobsService.JobRecord paymentDone(@AuthenticationPrincipal Jwt jwt, @PathVariable String id,
      @RequestParam Map<String, String> params, @RequestBody(required = false) String body,
      @RequestHeader("Idempotency-Key") String key) {
    requireAcknowledgementOnly(params, body);
    String actor = CurrentUser.fromJwt(jwt).userId();
    return commands.run(actor, "jobs.payment-done", key, id, null,
        () -> jobsService.markPaymentDone(id, actor), result -> jobsService.getVisibleJob(actor, UUID.fromString(result)));
  }

  @PostMapping("/jobs/{id}/booking/payment-received")
  @ResponseStatus(HttpStatus.CREATED)
  public JobsService.JobRecord paymentReceived(@AuthenticationPrincipal Jwt jwt, @PathVariable String id,
      @RequestParam Map<String, String> params, @RequestBody(required = false) String body,
      @RequestHeader("Idempotency-Key") String key) {
    requireAcknowledgementOnly(params, body);
    String actor = CurrentUser.fromJwt(jwt).userId();
    return commands.run(actor, "jobs.payment-received", key, id, null,
        () -> jobsService.markPaymentReceived(id, actor), result -> jobsService.getVisibleJob(actor, UUID.fromString(result)));
  }

  private static void requireAcknowledgementOnly(Map<String, String> params, String body) {
    // A receipt for an empty acknowledgement must never also acknowledge a supplied amount.
    if (!params.isEmpty() || (body != null && !body.matches("[ \\t\\r\\n]*\\{[ \\t\\r\\n]*\\}[ \\t\\r\\n]*"))) {
      throw new ApiException(HttpStatus.BAD_REQUEST,
          "Confirm payment without sending an amount or other details.", "PAYMENT_ACKNOWLEDGEMENT_ONLY");
    }
  }

  @PostMapping("/jobs/{id}/booking/close")
  @ResponseStatus(HttpStatus.CREATED)
  public JobsService.JobRecord close(@AuthenticationPrincipal Jwt jwt, @PathVariable String id,
      @RequestHeader("Idempotency-Key") String key) {
    String actor = CurrentUser.fromJwt(jwt).userId();
    return commands.run(actor, "jobs.close", key, id, null,
        () -> jobsService.closeBooking(id, actor), result -> jobsService.getVisibleJob(actor, UUID.fromString(result)));
  }

  @PostMapping("/jobs/{id}/booking/revoke-assignment")
  @ResponseStatus(HttpStatus.CREATED)
  public JobsService.JobRecord revokeAssignment(@AuthenticationPrincipal Jwt jwt, @PathVariable String id,
      @Valid @RequestBody JobsService.RevokeAssignmentRequest request,
      @RequestHeader("Idempotency-Key") String key) {
    String actor = CurrentUser.fromJwt(jwt).userId();
    return commands.run(actor, "jobs.revoke", key, id, request,
        () -> jobsService.revokeAssignment(id, actor, request.applicationId().toString(), request.reason()),
        result -> jobsService.replayRevoke(result, actor));
  }

  @PostMapping("/jobs/{id}/booking/cancel")
  @ResponseStatus(HttpStatus.CREATED)
  public JobsService.JobRecord cancel(@AuthenticationPrincipal Jwt jwt, @PathVariable String id,
      @Valid @RequestBody(required = false) JobsService.CancelBookingRequest request,
      @RequestHeader("Idempotency-Key") String key) {
    String actor = CurrentUser.fromJwt(jwt).userId();
    var cancellation = request == null ? new JobsService.CancelBookingRequest(null, null) : request;
    String application = cancellation.applicationId() == null ? null : cancellation.applicationId().toString();
    return commands.run(actor, "jobs.cancel", key, id, cancellation,
        () -> jobsService.cancelBooking(id, actor, application, cancellation.reason()),
        result -> jobsService.getVisibleJob(actor, UUID.fromString(result)));
  }

  private String reason(JobsService.ReasonRequest request) {
    return request == null ? null : request.reason();
  }
}
