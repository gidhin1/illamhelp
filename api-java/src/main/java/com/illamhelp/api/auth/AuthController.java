package com.illamhelp.api.auth;

import com.illamhelp.api.common.AuthenticatedUser;
import com.illamhelp.api.common.CurrentUser;
import com.illamhelp.api.common.MemberId;
import com.illamhelp.api.config.AppProperties;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import org.springframework.http.HttpStatus;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

@RestController
public class AuthController {
  private final KeycloakAuthService authService;
  private final MemberOnboarding onboarding;
  private final PolicyAcceptanceService policyAcceptanceService;
  private final AuthUserService authUserService;
  private final AppProperties properties;

  public AuthController(KeycloakAuthService authService, MemberOnboarding onboarding,
      PolicyAcceptanceService policyAcceptanceService, AuthUserService authUserService, AppProperties properties) {
    this.authService = authService;
    this.onboarding = onboarding;
    this.policyAcceptanceService = policyAcceptanceService;
    this.authUserService = authUserService;
    this.properties = properties;
  }

  @PostMapping("/auth/login")
  @ResponseStatus(HttpStatus.CREATED)
  public KeycloakAuthService.AuthSession login(@Valid @RequestBody LoginRequest request) {
    return authService.login(request.username(), request.password(), request.otp());
  }

  @PostMapping("/auth/register")
  @ResponseStatus(HttpStatus.ACCEPTED)
  public VerificationNotice register(@Valid @RequestBody RegisterRequest request) {
    policyAcceptanceService.validateRegistrationAcceptance(request);
    String subject = authService.register(request);
    try {
      onboarding.completeRegistration(subject, request);
    } catch (org.springframework.dao.DataAccessException | org.springframework.transaction.TransactionException interrupted) {
      // A database acknowledgement can be lost after commit. Never delete the issuer account here.
      throw KeycloakAuthService.registrationUnconfirmed();
    }
    authService.sendVerification(subject);
    return new VerificationNotice("EMAIL_VERIFICATION_REQUIRED");
  }

  @PostMapping("/auth/member-email-verification")
  @ResponseStatus(HttpStatus.ACCEPTED)
  public VerificationNotice verification(@AuthenticationPrincipal Jwt token) {
    authService.sendVerification(onboarding.verificationSubject(token));
    return new VerificationNotice("EMAIL_VERIFICATION_REQUIRED");
  }

  @PostMapping("/auth/refresh")
  @ResponseStatus(HttpStatus.CREATED)
  public KeycloakAuthService.AuthSession refresh(@Valid @RequestBody RefreshRequest request) {
    return authService.refresh(request.refreshToken(), Boolean.TRUE.equals(request.staff()));
  }

  @PostMapping("/auth/logout")
  @ResponseStatus(HttpStatus.CREATED)
  public LogoutResponse logout(@Valid @RequestBody RefreshRequest request) {
    authService.logout(request.refreshToken(), Boolean.TRUE.equals(request.staff()));
    return new LogoutResponse(true);
  }

  @GetMapping("/auth/me")
  public AuthenticatedUser me(@AuthenticationPrincipal Jwt jwt) {
    onboarding.requireSession(jwt);
    AuthenticatedUser user = CurrentUser.fromJwt(jwt, properties.keycloakClientId());
    String publicUserId = authUserService.getUsernameByUserId(user.userId()).orElse(user.publicUserId());
    return new AuthenticatedUser(user.userId(), publicUserId, user.roles(), user.userType(), user.tokenSubject());
  }

  public record VerificationNotice(String code) {}

  public record LoginRequest(
      @NotBlank @Size(min = 3, max = 120) String username,
      @NotBlank @Size(min = 8, max = 128) String password,
      @Pattern(regexp = "[0-9]{6}") String otp) {
  }

  public record RefreshRequest(@NotBlank String refreshToken, Boolean staff) {
  }

  public record LogoutResponse(boolean success) {
  }

  public record RegisterRequest(
      @NotBlank @Size(min = MemberId.MIN, max = MemberId.MAX) @Pattern(regexp = MemberId.FORMAT) String username,
      @NotBlank @Size(min = 8, max = 128)
          @Pattern(regexp = "^(?=.*[a-z])(?=.*[A-Z])(?=.*\\d).+$",
              message = "must include at least one uppercase letter, one lowercase letter, and one number") String password,
      @NotBlank @Size(min = 2, max = 80) String firstName,
      @Size(max = 80) String lastName,
      @NotBlank @Email @Size(max = 120) String email,
      @Size(min = 8, max = 20) @Pattern(regexp = "^[+0-9][0-9\\s-]{7,19}$") String phone,
      String userType,
      @NotBlank String acceptedTermsVersion,
      @NotBlank String acceptedPrivacyPolicyVersion,
      @NotBlank String acceptedLegalAt,
      @NotBlank String acceptanceSource
  ) {
  }
}
