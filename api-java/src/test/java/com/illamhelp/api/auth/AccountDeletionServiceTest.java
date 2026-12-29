package com.illamhelp.api.auth;

import static com.illamhelp.api.TestFixtures.properties;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import com.illamhelp.api.common.ApiException;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.security.oauth2.jwt.Jwt;

class AccountDeletionServiceTest {
  private final UUID member = UUID.randomUUID();
  private final AccountDeletionRepository deletions = mock(AccountDeletionRepository.class);
  private final UserRepository users = mock(UserRepository.class);
  private final KeycloakAuthService keycloak = mock(KeycloakAuthService.class);
  private final AccountDeletionService service = new AccountDeletionService(deletions, users, properties(), keycloak);

  @Test
  void queuesCleanupBeforeErasingDataUsingKeycloakSessionStart() {
    when(keycloak.sessionStartedAt(member, "member-session")).thenReturn(Instant.now());
    service.request(token().build(), "DELETE");
    var calls = inOrder(deletions);
    calls.verify(deletions).enqueue(member);
    calls.verify(deletions).deleteMemberData(member);
  }

  @Test
  void anOldSessionCannotDeleteEvenWithANewAccessToken() {
    when(keycloak.sessionStartedAt(member, "member-session")).thenReturn(Instant.now().minusSeconds(901));
    assertThatThrownBy(() -> service.request(token().issuedAt(Instant.now()).build(), "DELETE"))
        .isInstanceOf(ApiException.class).hasMessageContaining("Sign out and sign back in");
    verifyNoInteractions(deletions);
  }

  @Test
  void anActiveBookingBlocksDeletion() {
    when(deletions.hasActiveBooking(member)).thenReturn(true);
    assertThatThrownBy(() -> service.request(token().claim("auth_time", Instant.now().getEpochSecond()).build(), "DELETE"))
        .hasMessageContaining("active bookings")
        .isInstanceOfSatisfying(ApiException.class, error -> assertThat(error.code()).isEqualTo("DELETION_ACTIVE_BOOKING"));
    verifyNoInteractions(keycloak);
  }

  @Test
  void staffAndIncorrectConfirmationsCannotDelete() {
    Jwt staff = token().claim("resource_access", Map.of("illamhelp-api", Map.of("roles", List.of("support")))).build();
    assertThatThrownBy(() -> service.request(staff, "DELETE")).hasMessageContaining("member accounts");
    assertThatThrownBy(() -> service.request(token().build(), "Delete")).hasMessageContaining("Type DELETE");
    verifyNoInteractions(deletions, keycloak);
  }

  @Test
  void repeatedRequestSucceedsEvenAfterKeycloakRemovesTheSession() {
    when(users.isDeleted(member)).thenReturn(true);
    service.request(token().build(), "DELETE");
    verifyNoInteractions(deletions, keycloak);
  }

  @Test
  void failedOrMissingSessionProofCannotStartDeletionWithoutAnAcceptedRequest() {
    var unavailable = new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "Unavailable");
    when(keycloak.sessionStartedAt(member, "member-session")).thenThrow(unavailable).thenReturn(null);
    assertThatThrownBy(() -> service.request(token().build(), "DELETE")).isSameAs(unavailable);
    assertThatThrownBy(() -> service.request(token().build(), "DELETE"))
        .isInstanceOfSatisfying(ApiException.class, error -> assertThat(error.status()).isEqualTo(HttpStatus.FORBIDDEN));
    verifyNoInteractions(deletions);
  }

  private Jwt.Builder token() {
    return Jwt.withTokenValue("fixture").header("alg", "RS256").subject(member.toString())
        .claim("email", "verified@example.test").claim("email_verified", true)
        .claim("typ", "Bearer").claim("azp", "illamhelp-api").claim("sid", "member-session");
  }
}
