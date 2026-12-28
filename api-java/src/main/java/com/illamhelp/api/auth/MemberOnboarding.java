package com.illamhelp.api.auth;

import com.illamhelp.api.common.ApiException;
import com.illamhelp.api.common.AuthenticatedUser;
import com.illamhelp.api.common.CurrentUser;
import com.illamhelp.api.common.MemberId;
import com.illamhelp.api.config.AppProperties;
import com.illamhelp.api.profiles.ProfileRepository;
import com.illamhelp.api.profiles.ProfilesService;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class MemberOnboarding {
  public static final String STAFF_CLIENT = "illamhelp-staff";
  private static final Map<String, String> CLIENTS = Map.of(
      "illamhelp-member-web", "web",
      "illamhelp-member-android", "mobile",
      "illamhelp-member-ios", "mobile");

  private final AppProperties properties;
  private final UserRepository users;
  private final ProfileRepository profiles;
  private final ProfilesService profileService;
  private final PolicyAcceptanceService policies;

  public MemberOnboarding(AppProperties properties, UserRepository users, ProfileRepository profiles,
      ProfilesService profileService, PolicyAcceptanceService policies) {
    this.properties = properties;
    this.users = users;
    this.profiles = profiles;
    this.profileService = profileService;
    this.policies = policies;
  }

  public static boolean isMemberClient(Jwt token) {
    String client = token.getClaimAsString("azp");
    return client != null && CLIENTS.containsKey(client);
  }

  public AuthenticatedUser currentUser(Jwt token) {
    return CurrentUser.fromJwt(token, properties.keycloakClientId());
  }

  public boolean allowsApiAccess(Jwt token) {
    if (!acceptsClient(token, properties.keycloakClientId())) return false;
    try {
      UUID id = UUID.fromString(token.getSubject());
      String staffRole = CurrentUser.staffRole(currentUser(token).roles());
      if (STAFF_CLIENT.equals(token.getClaimAsString("azp"))) {
        return staffRole != null && users.activeStaff(id, staffRole);
      }
      return staffRole == null && users.activeMember(id, LegalPolicyVersions.TERMS, LegalPolicyVersions.PRIVACY_POLICY);
    } catch (ApiException | IllegalArgumentException | NullPointerException exception) {
      return false;
    }
  }

  public static boolean acceptsClient(Jwt token, String apiClientId) {
    if (!"Bearer".equals(token.getClaimAsString("typ"))) return false;
    return (isMemberClient(token) || STAFF_CLIENT.equals(token.getClaimAsString("azp")))
        ? token.getAudience() != null && token.getAudience().contains(apiClientId)
        : apiClientId.equals(token.getClaimAsString("azp"));
  }

  public Status status(Jwt token) {
    UUID id = requireMember(token);
    return new Status(isComplete(id), LegalPolicyVersions.TERMS, LegalPolicyVersions.PRIVACY_POLICY);
  }

  // The provider has already created and authenticated this subject. Commit all
  // local state together and never overwrite a competing hosted setup or deletion.
  @Transactional
  public void completeRegistration(String subject, AuthController.RegisterRequest request) {
    UUID id = UUID.fromString(subject);
    users.lockIdentity(id);
    if (users.isDeleted(id)) throw new ApiException(HttpStatus.FORBIDDEN, "This account was deleted.");
    if (users.createMemberIfAbsent(id, request.username().toLowerCase(Locale.ROOT)) != 1) {
      // This subject already exists at the issuer. Trying another ID could create a second account.
      throw new ApiException(HttpStatus.CONFLICT, "Account setup changed. Sign in to check your account.",
          "REGISTRATION_UNCONFIRMED");
    }
    profileService.upsertFromRegistration(subject, request.firstName(), request.lastName(), request.email(), request.phone());
    policies.recordRegistrationAcceptance(subject, request);
  }

  @Transactional
  public Status complete(Jwt token, Request request) {
    UUID id = requireMember(token);
    users.lockIdentity(id);
    if (users.isDeleted(id)) throw new ApiException(HttpStatus.FORBIDDEN, "This account was deleted.");
    policies.validatePolicyVersions(request.acceptedTermsVersion(), request.acceptedPrivacyPolicyVersion());
    if (!isComplete(id)) {
      users.createMemberIfAbsent(id, request.username().toLowerCase(Locale.ROOT));
      UserEntity member = users.lockMember(id)
          .orElseThrow(() -> new ApiException(HttpStatus.CONFLICT, "That username is taken. Try another."));
      rejectStaff(member.getRole());
      if (!profiles.existsByUserId(id)) {
        String email = token.getClaimAsString("email");
        if (email == null || email.isBlank() || email.length() > 120) {
          throw new ApiException(HttpStatus.FORBIDDEN, "We couldn’t use this account’s email. Sign out and check your account.");
        }
        if (!Boolean.TRUE.equals(token.getClaimAsBoolean("email_verified"))) {
          throw new ApiException(HttpStatus.FORBIDDEN, "Verify your email before creating your profile.",
              "EMAIL_VERIFICATION_REQUIRED");
        }
        profileService.upsertFromRegistration(id.toString(), request.firstName(), request.lastName(), email, null);
      }
      policies.recordMissingAcceptance(id, CLIENTS.get(token.getClaimAsString("azp")));
    }
    return new Status(true, LegalPolicyVersions.TERMS, LegalPolicyVersions.PRIVACY_POLICY);
  }

  private boolean isComplete(UUID id) {
    return profiles.existsByUserId(id) && policies.hasCurrentAcceptance(id);
  }

  private UUID requireMember(Jwt token) {
    if (!isMemberClient(token) || !"Bearer".equals(token.getClaimAsString("typ"))
        || token.getAudience() == null || !token.getAudience().contains(properties.keycloakClientId())) {
      throw new ApiException(HttpStatus.FORBIDDEN, "Sign in with the IllamHelp member app.");
    }
    UUID id;
    try {
      id = UUID.fromString(token.getSubject());
    } catch (IllegalArgumentException | NullPointerException exception) {
      throw new ApiException(HttpStatus.FORBIDDEN, "Invalid member identity. Sign in again.");
    }
    currentUser(token).roles().forEach(this::rejectStaff);
    if (users.isDeleted(id)) throw new ApiException(HttpStatus.FORBIDDEN, "This account was deleted.");
    users.findById(id).ifPresent(member -> rejectStaff(member.getRole()));
    return id;
  }

  private void rejectStaff(String role) {
    if ("admin".equals(role) || "support".equals(role)) {
      throw new ApiException(HttpStatus.FORBIDDEN, "Use the staff sign-in page.");
    }
  }

  public record Status(boolean complete, String termsVersion, String privacyPolicyVersion) {}

  public record Request(
      @NotBlank @Size(min = MemberId.MIN, max = MemberId.MAX) @Pattern(regexp = MemberId.FORMAT) String username,
      @NotBlank @Size(min = 2, max = 80) String firstName,
      @Size(max = 80) String lastName,
      @NotBlank String acceptedTermsVersion,
      @NotBlank String acceptedPrivacyPolicyVersion) {}
}
