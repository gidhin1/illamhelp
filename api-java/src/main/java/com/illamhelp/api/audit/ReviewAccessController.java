package com.illamhelp.api.audit;

import com.illamhelp.api.auth.StaffDecisionGuard;
import com.illamhelp.api.common.CurrentUser;
import com.illamhelp.api.config.AppProperties;
import com.illamhelp.api.profiles.VerificationAssignments;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.ModelAttribute;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;

@RestController
@PreAuthorize("hasAnyRole('admin','support')")
public class ReviewAccessController {
  private static final String UUID_PATTERN =
      "(?i)^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$";
  private final StaffDecisionGuard guard;
  private final VerificationAssignments assignments;
  private final String apiClientId;

  public ReviewAccessController(StaffDecisionGuard guard, VerificationAssignments assignments, AppProperties properties) {
    this.guard = guard;
    this.assignments = assignments;
    this.apiClientId = properties.keycloakClientId();
  }

  @GetMapping("/admin/oversight/review-access")
  public ReviewAccess access(@AuthenticationPrincipal Jwt jwt) {
    var duties = guard.reviewDuties(CurrentUser.fromJwt(jwt, apiClientId));
    return new ReviewAccess(duties.contains("moderation"), duties.contains("verification"), duties.contains("assignment"), duties.contains("badge"),
        duties.contains("safety_lead"), duties.contains("safety"));
  }

  @GetMapping("/admin/oversight/assignments")
  public VerificationAssignments.AssignmentPage list(@Valid @ModelAttribute AssignmentListRequest request,
      @AuthenticationPrincipal Jwt jwt) {
    return assignments.list(CurrentUser.fromJwt(jwt, apiClientId), request.limit() == null ? 50 : request.limit(),
        request.cursor());
  }

  @PostMapping("/admin/oversight/assignments/{id}")
  public VerificationAssignments.AssignmentItem assign(@PathVariable @Pattern(regexp = UUID_PATTERN) String id,
      @Valid @RequestBody AssignVerifierRequest request, @AuthenticationPrincipal Jwt jwt) {
    return assignments.assign(CurrentUser.fromJwt(jwt, apiClientId), id, request.verifier().strip(), request.revision());
  }

  public record ReviewAccess(boolean moderation, boolean verification, boolean assignment, boolean badge,
                             boolean safetyLead, boolean safety) {}

  public record AssignmentListRequest(@Min(1) @Max(100) Integer limit, String cursor) {}

  public record AssignVerifierRequest(
      @NotBlank @Size(max = 120) @Pattern(regexp = "[^\\p{Cs}\\p{Cc}]+") String verifier,
      @NotBlank @Pattern(regexp = UUID_PATTERN) String revision) {}
}
