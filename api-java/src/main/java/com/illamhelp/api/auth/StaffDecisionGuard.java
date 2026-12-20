package com.illamhelp.api.auth;

import com.illamhelp.api.common.ApiException;
import com.illamhelp.api.common.AuthenticatedUser;
import com.illamhelp.api.common.CurrentUser;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

@Service
public class StaffDecisionGuard {
  private final UserRepository users;

  public StaffDecisionGuard(UserRepository users) {
    this.users = users;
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
