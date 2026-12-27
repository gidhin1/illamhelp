package com.illamhelp.api;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.doReturn;
import static org.mockito.Mockito.when;

import com.illamhelp.api.audit.AuditService;
import com.illamhelp.api.auth.AuthController.RegisterRequest;
import com.illamhelp.api.auth.AuthUserService;
import com.illamhelp.api.auth.KeycloakAuthService;
import com.illamhelp.api.auth.LegalPolicyVersions;
import com.illamhelp.api.auth.MemberOnboarding;
import com.illamhelp.api.common.ApiException;
import com.illamhelp.api.config.AppProperties;
import com.illamhelp.api.profiles.ProfilesService;
import jakarta.persistence.EntityManager;
import jakarta.persistence.PersistenceContext;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.dao.DataAccessResourceFailureException;
import org.springframework.http.HttpStatus;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;

@EnabledIfEnvironmentVariable(named = "PEOPLE_TEST_DB_PORT", matches = "[0-9]+")
class RegistrationRecoveryHttpTest extends MemberHttpContract {
  private static final String REGISTER = "/auth/register";
  private static final String SETUP = "/auth/member-onboarding";
  private static final String WEB = "illamhelp-member-web";
  private UUID id = UUID.randomUUID();
  private final String name = "resume_" + id.toString().substring(0, 10);
  private final RegisterRequest request = new RegisterRequest(name, UUID.randomUUID() + "aA9", "Original", "Member",
      name + "@example.test", null, "both", LegalPolicyVersions.TERMS, LegalPolicyVersions.PRIVACY_POLICY,
      Instant.now().toString(), "web");
  @Autowired JwtDecoder decoder;
  @Autowired AuthUserService users;
  @Autowired AppProperties config;
  @MockitoSpyBean KeycloakAuthService issuer;
  @MockitoSpyBean ProfilesService profiles;
  @MockitoSpyBean AuditService audit;
  @PersistenceContext EntityManager persistence;

  @AfterEach void cleanup() {
    database.update("DELETE FROM audit_events WHERE actor_user_id=?", id);
    database.update("DELETE FROM users WHERE id=?", id);
  }

  private KeycloakAuthService.AuthSession created() {
    return new KeycloakAuthService.AuthSession(id.toString(), name, name, "both", List.of("both"),
        "fixture", 300L, "fixture", 600L, "Bearer", null);
  }

  private void hosted(boolean verified) {
    when(decoder.decode(WEB)).thenReturn(Jwt.withTokenValue(WEB).header("alg", "test").subject(id.toString())
        .claim("typ", "Bearer").claim("azp", WEB).audience(List.of(config.keycloakClientId()))
        .claim("email_verified", verified).claim("email", request.email()).build());
  }

  private String setup() throws Exception {
    return json.writeValueAsString(new MemberOnboarding.Request(name, "Recovered", "Member",
        LegalPolicyVersions.TERMS, LegalPolicyVersions.PRIVACY_POLICY));
  }

  private void counts(int members, int receipts) {
    assertThat(database.queryForObject("SELECT count(*) FROM users WHERE id=?", Integer.class, id)).isEqualTo(members);
    assertThat(database.queryForObject("SELECT count(*) FROM connection_search_documents WHERE user_id=?",
        Integer.class, id)).isEqualTo(members);
    assertThat(database.queryForObject("SELECT count(*) FROM profiles WHERE user_id=?", Integer.class, id)).isEqualTo(members);
    assertThat(database.queryForObject("SELECT count(*) FROM policy_acceptances WHERE user_id=?", Integer.class, id))
        .isEqualTo(receipts);
    assertThat(database.queryForObject("SELECT count(*) FROM audit_events WHERE actor_user_id=? AND purpose='registration'",
        Integer.class, id)).isEqualTo(receipts);
  }

  enum Failure { AFTER_ISSUER, AFTER_PROFILE, AFTER_FIRST_RECEIPT }

  @Test
  @DisplayName("TC-IDN-004-A Direct sign-in preserves a 64-character public ID after a lost registration reply")
  void preserveLongMemberId() throws Exception {
    String handle = name + "x".repeat(64 - name.length());
    var registration = new RegisterRequest(handle, request.password(), "Original", "Member", request.email(),
        null, "both", LegalPolicyVersions.TERMS, LegalPolicyVersions.PRIVACY_POLICY, request.acceptedLegalAt(), "web");
    doReturn(new KeycloakAuthService.AuthSession(id.toString(), handle, handle, "both", List.of("both"),
        "fixture", 300L, "fixture", 600L, "Bearer", null)).when(issuer).register(registration);
    loseReply(null, REGISTER, json.writeValueAsString(registration), null, 201);
    assertThat(users.signInUsername(id.toString(), List.of("both"), name)).isEqualTo(handle);
    counts(1, 2);
  }

  @DisplayName("TC-IDN-009-A Interrupted registration rolls back and only verified setup can recover it")
  @ParameterizedTest @EnumSource(Failure.class)
  void interruption(Failure stage) throws Exception {
    doReturn(created()).doThrow(new ApiException(HttpStatus.CONFLICT, "User ID or email is already registered"))
        .when(issuer).register(any(RegisterRequest.class));
    var failure = new DataAccessResourceFailureException("private fixture");
    if (stage == Failure.AFTER_FIRST_RECEIPT) {
      doAnswer(call -> {
        call.callRealMethod();
        persistence.flush();
        counts(1, 1);
        throw failure;
      }).doCallRealMethod().when(audit).logEvent(eq(id.toString()), eq(id.toString()), eq("policy_terms_accepted"),
          eq("registration"), any());
    } else {
      doAnswer(call -> {
        if (stage == Failure.AFTER_PROFILE) {
          call.callRealMethod();
          counts(1, 0);
        }
        throw failure;
      }).doCallRealMethod().when(profiles).upsertFromRegistration(eq(id.toString()), any(), any(), any(), any());
    }
    String body = json.writeValueAsString(request);
    var interrupted = send(null, REGISTER, body, null);
    assertThat(interrupted.statusCode()).isEqualTo(503);
    assertThat(interrupted.body()).contains("REGISTRATION_UNCONFIRMED").doesNotContain("private fixture", request.email());
    counts(0, 0);
    assertThat(send(null, REGISTER, body, null).statusCode()).isEqualTo(409);
    assertThatThrownBy(() -> users.signInUsername(id.toString(), List.of("both"), name))
        .isInstanceOf(ApiException.class).extracting("code").isEqualTo("REGISTRATION_INCOMPLETE");
    hosted(false);
    assertThat(get(WEB, "/profiles/me").statusCode()).isEqualTo(403);
    var denied = send(WEB, SETUP, setup(), null);
    assertThat(denied.statusCode()).isEqualTo(403);
    assertThat(denied.body()).contains("EMAIL_VERIFICATION_REQUIRED").doesNotContain(request.email());
    counts(0, 0);
    hosted(true);
    loseReply(WEB, SETUP, setup(), null, 200);
    assertThat(send(WEB, SETUP, setup(), null).statusCode()).isEqualTo(200);
    assertThat(get(WEB, "/profiles/me").statusCode()).isEqualTo(200);
    assertThat(users.signInUsername(id.toString(), List.of("both"), name)).isEqualTo(name);
    counts(1, 2);
  }

  @DisplayName("TC-REL-004-A A delayed issuer reply cannot overwrite completed hosted setup")
  @Test void overlappingSetup() throws Exception {
    var created = new CountDownLatch(1);
    var resume = new CountDownLatch(1);
    doAnswer(call -> {
      created.countDown();
      if (!resume.await(8, TimeUnit.SECONDS)) throw new AssertionError("Setup timeout");
      return created();
    }).when(issuer).register(any(RegisterRequest.class));
    hosted(true);
    String body = json.writeValueAsString(request);
    try (var executor = Executors.newSingleThreadExecutor()) {
      var pending = executor.submit(() -> send(null, REGISTER, body, null));
      try {
        assertThat(created.await(5, TimeUnit.SECONDS)).isTrue();
        assertThat(send(WEB, SETUP, setup(), null).statusCode()).isEqualTo(200);
      } finally {
        resume.countDown();
      }
      var result = pending.get(5, TimeUnit.SECONDS);
      assertThat(result.statusCode()).isEqualTo(409);
      assertThat(result.body()).contains("REGISTRATION_UNCONFIRMED").doesNotContain(request.email(), request.password());
    }
    assertThat(database.queryForObject("SELECT first_name FROM profiles WHERE user_id=?", String.class, id))
        .isEqualTo("Recovered");
    counts(1, 2);
  }

  @Test
  @EnabledIfEnvironmentVariable(named = "P12_RUNTIME_IDENTITIES", matches = "true")
  @DisplayName("TC-IDN-009-A A real issuer account alone cannot sign in or be adopted by duplicate registration")
  void issuerCreatedBeforeInterruption() throws Exception {
    assertThat(config.keycloakUrl()).matches("http://127[.]0[.]0[.]1:[0-9]+").isEqualTo(System.getenv("P12_KC"));
    assertThat(config.keycloakRealm()).isEqualTo("illamhelp");
    id = UUID.fromString(issuer.register(request).userId());
    try {
      String credentials = json.writeValueAsString(Map.of("username", name, "password", request.password()));
      var incomplete = send(null, "/auth/login", credentials, null);
      assertThat(incomplete.statusCode()).isEqualTo(403);
      assertThat(incomplete.body()).contains("REGISTRATION_INCOMPLETE").doesNotContain("accessToken", "refreshToken");
      assertThat(send(null, REGISTER, json.writeValueAsString(request), null).statusCode()).isEqualTo(409);
      counts(0, 0);
      hosted(true); // Only the verified-email claim is simulated. Login and duplicate detection use the test issuer.
      assertThat(send(WEB, SETUP, setup(), null).statusCode()).isEqualTo(200);
      var login = send(null, "/auth/login", credentials, null);
      assertThat(login.statusCode()).isEqualTo(201);
      assertThat(json.readTree(login.body()).path("userId").asText()).isEqualTo(id.toString());
      counts(1, 2);
    } finally {
      issuer.deleteIdentity(id);
    }
  }
}
