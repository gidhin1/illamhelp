package com.illamhelp.api.auth;

import com.illamhelp.api.common.ApiException;
import com.illamhelp.api.common.CurrentUser;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class AuthUserService {
  private final UserRepository userRepository;

  public AuthUserService(UserRepository userRepository) {
    this.userRepository = userRepository;
  }

  @Transactional
  public String signInUsername(String userId, List<String> roles, String publicUserId) {
    UUID subject = UUID.fromString(userId);
    userRepository.lockIdentity(subject);
    if (userRepository.isDeleted(subject)) throw new ApiException(HttpStatus.UNAUTHORIZED, "This account was deleted.");
    String role = CurrentUser.staffRole(roles);
    if (role == null) {
      // A password alone must never provision a member after interrupted setup.
      if (!userRepository.activeMember(subject, LegalPolicyVersions.TERMS, LegalPolicyVersions.PRIVACY_POLICY)) {
        throw new ApiException(HttpStatus.FORBIDDEN,
            "Finish account setup through member sign-in or contact support.", "REGISTRATION_INCOMPLETE");
      }
      return getUsernameByUserId(userId).orElseThrow();
    }
    String username = normalizePublicUserId(getUsernameByUserId(userId).orElse(publicUserId), userId);
    userRepository.upsertFromToken(userId, role, username);
    return username;
  }

  public void requireActiveSession(String userId, List<String> roles) {
    UUID subject = UUID.fromString(userId);
    String staffRole = CurrentUser.staffRole(roles);
    boolean active = staffRole == null
        ? userRepository.activeMember(subject, LegalPolicyVersions.TERMS, LegalPolicyVersions.PRIVACY_POLICY)
        : userRepository.activeStaff(subject, staffRole);
    if (!active) throw new ApiException(HttpStatus.FORBIDDEN, "This account cannot renew its session.");
  }

  public Optional<String> getUsernameByUserId(String userId) {
    return userRepository.findById(UUID.fromString(userId)).map(UserEntity::getUsername);
  }

  private String normalizePublicUserId(String value, String userId) {
    String raw = value == null ? "" : value.trim().toLowerCase();
    if (raw.length() >= 3 && raw.length() <= 40 && raw.matches("^[a-z0-9._-]+$")) {
      return raw;
    }
    return "member_" + userId.replace("-", "").substring(0, Math.min(10, userId.length()));
  }
}
