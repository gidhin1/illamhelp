package com.illamhelp.api.auth;

import com.illamhelp.api.audit.AuditService;
import com.illamhelp.api.common.ApiException;
import com.illamhelp.api.common.AuthenticatedUser;
import com.illamhelp.api.common.CurrentUser;
import java.util.List;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

@Service
public class StaffDecisionGuard {
  private final UserRepository users;
  private final AuditService audit;

  public StaffDecisionGuard(UserRepository users, AuditService audit) {
    this.users = users;
    this.audit = audit;
  }

  @Transactional
  public List<String> reviewDuties(AuthenticatedUser actor) {
    requireCurrent(actor);
    return users.lockReviewDuties(UUID.fromString(actor.userId()));
  }

  // Use a short transaction before remote reads and join the caller's transaction
  // when committing a decision, signing a preview, or assigning a case.
  @Transactional
  public void requireDuty(AuthenticatedUser actor, String duty) {
    if (!reviewDuties(actor).contains(duty)) {
      audit.reviewDenied(actor.userId(), duty);
      throw new ApiException(HttpStatus.FORBIDDEN, "You do not have access to this review.");
    }
  }

  // The entry check can precede slow object reads. Take a shared row lock only
  // when ready to write so a role change cannot pass between this check and commit.
  @Transactional(propagation = Propagation.MANDATORY)
  public void requireCurrent(AuthenticatedUser actor) {
    String role = CurrentUser.staffRole(actor.roles());
    if (role == null || !role.equals(users.lockStaffRole(UUID.fromString(actor.userId())))) {
      throw new ApiException(HttpStatus.FORBIDDEN, "Your staff access changed. Sign in again.");
    }
  }
}
