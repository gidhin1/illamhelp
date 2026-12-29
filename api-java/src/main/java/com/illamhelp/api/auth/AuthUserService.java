package com.illamhelp.api.auth;

import com.illamhelp.api.common.ApiException;
import com.illamhelp.api.common.CurrentUser;
import com.illamhelp.api.common.MemberId;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class AuthUserService {
  private final UserRepository userRepository;

  private final MemberOnboarding onboarding;

  public AuthUserService(UserRepository userRepository, MemberOnboarding onboarding) {
    this.onboarding = onboarding;
    this.userRepository = userRepository;
  }

  void requireVerificationSubject(String subject) {
    onboarding.requireEligibleIdentity(subject);
  }

  @Transactional
  public String signInUsername(String userId, List<String> roles, String publicUserId, String verifiedEmail) {
    UUID subject = UUID.fromString(userId);
    userRepository.lockIdentity(subject);
    if (userRepository.isDeleted(subject)) throw new ApiException(HttpStatus.UNAUTHORIZED, "This account was deleted.");
    String role = CurrentUser.staffRole(roles);
    if (role == null) {
      onboarding.confirmPending(subject, verifiedEmail);
      // A password alone must never provision a member after interrupted setup.
      if (!userRepository.activeMember(subject, LegalPolicyVersions.TERMS, LegalPolicyVersions.PRIVACY_POLICY)) {
        throw new ApiException(HttpStatus.FORBIDDEN,
            "Finish account setup through member sign-in or contact support.", "REGISTRATION_INCOMPLETE");
      }
      return getUsernameByUserId(userId).orElseThrow();
    }
    // Only first sign-in can provision staff. A later MFA grant cannot undo
    // a local withdrawal, switch roles or promote an existing member.
    var existing = userRepository.lockMember(subject);
    if (existing.isPresent()) {
      if (role.equals(existing.get().getRole())) return existing.get().getUsername();
    } else {
      String username = normalizePublicUserId(publicUserId, userId);
      if (userRepository.createStaffIfAbsent(subject, role, username) == 1) return username;
    }
    throw staffAccessUnavailable();
  }

  static ApiException staffAccessUnavailable() {
    return new ApiException(HttpStatus.FORBIDDEN, "Staff access is unavailable. Contact your administrator.",
        "STAFF_ACCESS_UNAVAILABLE");
  }

  public void requireActiveSession(String userId, List<String> roles) {
    UUID subject = UUID.fromString(userId);
    String staffRole = CurrentUser.staffRole(roles);
    boolean active = staffRole == null
        ? userRepository.activeMember(subject, LegalPolicyVersions.TERMS, LegalPolicyVersions.PRIVACY_POLICY)
        : userRepository.activeStaff(subject, staffRole);
    if (!active && staffRole != null) throw staffAccessUnavailable();
    if (!active) throw new ApiException(HttpStatus.FORBIDDEN, "This account cannot renew its session.");
  }

  public Optional<String> getUsernameByUserId(String userId) {
    return userRepository.findById(UUID.fromString(userId)).map(UserEntity::getUsername);
  }

  private String normalizePublicUserId(String value, String userId) {
    String raw = value == null ? "" : value.trim();
    if (MemberId.valid(raw)) {
      return raw.toLowerCase(java.util.Locale.ROOT);
    }
    return "member_" + userId.replace("-", "").substring(0, Math.min(10, userId.length()));
  }
}
