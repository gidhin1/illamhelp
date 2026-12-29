package com.illamhelp.api.auth;

import com.illamhelp.api.common.ApiException;
import com.illamhelp.api.common.CurrentUser;
import com.illamhelp.api.config.AppProperties;
import java.time.Duration;
import java.time.Instant;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class AccountDeletionService {
  private static final Duration RECENT_SIGN_IN = Duration.ofMinutes(15);
  private final AccountDeletionRepository deletions;
  private final UserRepository users;
  private final AppProperties props;
  private final KeycloakAuthService keycloak;

  public AccountDeletionService(AccountDeletionRepository deletions, UserRepository users, AppProperties props,
      KeycloakAuthService keycloak) {
    this.deletions = deletions;
    this.users = users;
    this.props = props;
    this.keycloak = keycloak;
  }

  @Transactional
  public void request(Jwt token, String confirmation) {
    if (!"DELETE".equals(confirmation)) {
      throw new ApiException(HttpStatus.BAD_REQUEST, "Type DELETE to confirm.");
    }
    if (MemberOnboarding.STAFF_CLIENT.equals(token.getClaimAsString("azp"))
        || !MemberOnboarding.acceptsClient(token, props.keycloakClientId())) {
      throw new ApiException(HttpStatus.FORBIDDEN, "Sign in with the IllamHelp member app.");
    }
    UUID userId;
    try {
      userId = UUID.fromString(token.getSubject());
    } catch (IllegalArgumentException | NullPointerException error) {
      throw new ApiException(HttpStatus.FORBIDDEN, "Invalid member identity. Sign in again.");
    }
    CurrentUser.fromJwt(token, props.keycloakClientId()).roles().forEach(AccountDeletionService::rejectStaff);
    MemberOnboarding.requireVerifiedEmail(token);
    if (users.isDeleted(userId)) return;
    Object authTime = token.getClaim("auth_time");
    Instant signedInAt;
    try {
      signedInAt = authTime instanceof Number seconds
          ? Instant.ofEpochSecond(seconds.longValue())
          : authTime instanceof Instant instant ? instant : keycloak.sessionStartedAt(userId, token.getClaimAsString("sid"));
    } catch (ApiException error) {
      // A concurrent deletion may already have committed while the issuer was unavailable.
      if (error.status() == HttpStatus.SERVICE_UNAVAILABLE && users.isDeleted(userId)) return;
      throw error;
    }
    // Never wait for the issuer while holding the subject lock. Its session
    // may have disappeared precisely because another request was accepted.
    users.lockIdentity(userId);
    if (users.isDeleted(userId)) return;
    Instant now = Instant.now();
    if (signedInAt == null || !signedInAt.isAfter(now.minus(RECENT_SIGN_IN)) || signedInAt.isAfter(now.plusSeconds(30))) {
      throw new ApiException(HttpStatus.FORBIDDEN, "Sign out and sign back in before deleting your account.");
    }
    users.lockMember(userId).ifPresent(member -> rejectStaff(member.getRole()));
    if (users.pendingEmail(userId)) {
      throw new ApiException(HttpStatus.FORBIDDEN, "Verify your email and sign in again before deleting this account.");
    }
    if (deletions.hasActiveBooking(userId)) {
      throw new ApiException(HttpStatus.CONFLICT, "Finish or cancel your active bookings before deleting your account.",
          "DELETION_ACTIVE_BOOKING");
    }
    deletions.enqueue(userId);
    deletions.deleteMemberData(userId);
  }

  private static void rejectStaff(String role) {
    if ("admin".equals(role) || "support".equals(role)) {
      throw new ApiException(HttpStatus.FORBIDDEN, "Account deletion here is available for member accounts.");
    }
  }
}
