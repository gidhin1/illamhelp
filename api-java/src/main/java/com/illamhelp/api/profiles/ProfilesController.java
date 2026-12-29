package com.illamhelp.api.profiles;

import com.illamhelp.api.common.CurrentUser;
import com.illamhelp.api.config.AppProperties;
import com.illamhelp.api.audit.AuditService;
import java.util.Map;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.util.List;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.bind.annotation.ResponseStatus;
import tools.jackson.databind.node.NullNode;

@RestController
public class ProfilesController {
  private final AuditService audit;
  private final String apiClientId;
  private final ProfilesService profilesService;
  private final VerificationService verificationService;

  public ProfilesController(ProfilesService profilesService, VerificationService verificationService, AuditService audit,
      AppProperties properties) {
    this.audit = audit;
    this.apiClientId = properties.keycloakClientId();
    this.profilesService = profilesService;
    this.verificationService = verificationService;
  }

  @GetMapping("/profiles/me")
  public ProfilesService.ProfileRecord me(@AuthenticationPrincipal Jwt jwt) {
    return profilesService.getOwnProfile(CurrentUser.fromJwt(jwt, apiClientId).userId());
  }

  @GetMapping("/profiles/me/dashboard")
  public ProfilesService.DashboardResponse dashboard(@AuthenticationPrincipal Jwt jwt) {
    return profilesService.dashboard(CurrentUser.fromJwt(jwt, apiClientId).userId());
  }

  @GetMapping("/profiles/me/sharing-impact")
  public ProfilesService.SharingPage sharingImpact(@AuthenticationPrincipal Jwt jwt,
      @RequestParam String fields, @RequestParam(required = false) String cursor) {
    return profilesService.sharingImpact(CurrentUser.fromJwt(jwt, apiClientId).userId(), fields, cursor);
  }

  @PatchMapping("/profiles/me")
  public ProfilesService.ProfileRecord updateMe(
      @Valid @RequestBody ProfilesService.UpdateProfileRequest request,
      @AuthenticationPrincipal Jwt jwt) {
    return profilesService.updateOwnProfile(CurrentUser.fromJwt(jwt, apiClientId).userId(), request);
  }

  @PostMapping("/profiles/me/verification")
  @ResponseStatus(HttpStatus.CREATED)
  public VerificationService.VerificationRecord submitVerification(@Valid @RequestBody SubmitVerificationRequest request,
      @AuthenticationPrincipal Jwt jwt) {
    return verificationService.submit(CurrentUser.fromJwt(jwt, apiClientId).userId(),
        new VerificationService.SubmitVerificationInput(request.documentType(), request.documentMediaIds(), request.notes()));
  }

  @GetMapping("/profiles/me/verification")
  public Object myVerification(@AuthenticationPrincipal Jwt jwt) {
    VerificationService.VerificationRecord verification =
        verificationService.getMyVerification(CurrentUser.fromJwt(jwt, apiClientId).userId());
    return verification == null ? NullNode.getInstance() : verification;
  }

  @GetMapping("/profiles/{userId}")
  public ProfilesService.ProfileRecord byId(@PathVariable String userId, @AuthenticationPrincipal Jwt jwt) {
    var viewer = CurrentUser.fromJwt(jwt, apiClientId);
    var profile = profilesService.getProfileForViewer(userId, viewer.userId());
    if (viewer.roles().contains("admin") || viewer.roles().contains("support")) {
      audit.logEvent(viewer.userId(), profilesService.userIdForUsername(userId), "staff_profile_viewed", null, Map.of());
    }
    return profile;
  }

  public record SubmitVerificationRequest(
      @NotBlank @Size(max = 50) String documentType,
      @NotNull @Size(min = 1, max = VerificationService.MAX_DOCUMENTS) List<@NotBlank @Pattern(regexp = "(?i)^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$") String> documentMediaIds,
      @Size(max = 500) String notes) {
  }
}
