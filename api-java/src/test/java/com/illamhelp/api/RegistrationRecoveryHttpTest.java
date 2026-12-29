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
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.dao.DataAccessResourceFailureException;
import org.springframework.http.HttpStatus;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;

@EnabledIfEnvironmentVariable(named = "PEOPLE_TEST_DB_PORT", matches = "[0-9]+")
// All synthetic accounts share a single loopback address during the boundary matrix.
@org.springframework.test.context.TestPropertySource(properties = "illamhelp.auth-rate-limit-max=40")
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

  private String created() {
    org.mockito.Mockito.doNothing().when(issuer).sendVerification(id.toString());
    return id.toString();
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
    int pending = database.queryForObject("SELECT count(*) FROM users WHERE id=? AND role='pending_email'", Integer.class, id);
    assertThat(database.queryForObject("SELECT count(*) FROM connection_search_documents WHERE user_id=?",
        Integer.class, id)).isEqualTo(members - pending);
    assertThat(database.queryForObject("SELECT count(*) FROM profiles WHERE user_id=?", Integer.class, id)).isEqualTo(members);
    assertThat(database.queryForObject("SELECT count(*) FROM policy_acceptances WHERE user_id=?", Integer.class, id))
        .isEqualTo(receipts);
    assertThat(database.queryForObject("SELECT count(*) FROM audit_events WHERE actor_user_id=? AND purpose='registration'",
        Integer.class, id)).isEqualTo(receipts);
  }

  enum Failure { AFTER_ISSUER, AFTER_PROFILE, AFTER_FIRST_RECEIPT }

  @DisplayName("TC-PRF-008-A Direct and hosted registration leave services to the member, including on retry")
  @ParameterizedTest @ValueSource(strings = {REGISTER, SETUP})
  void registrationLeavesServicesToTheMember(String path) throws Exception {
    hosted(true);
    if (REGISTER.equals(path)) {
      String subject = created();
      doReturn(subject).when(issuer).register(request);
      var receipt = send(null, REGISTER, json.writeValueAsString(request), null);
      assertThat(receipt.statusCode()).isEqualTo(202);
      assertThat(receipt.body()).contains("EMAIL_VERIFICATION_REQUIRED").doesNotContain("accessToken", "refreshToken", id.toString());
      assertThat(get(WEB, "/profiles/me").statusCode()).isEqualTo(403);
      counts(1, 2);
      assertThat(users.signInUsername(id.toString(), List.of("both"), name, request.email())).isEqualTo(name);
    } else {
      assertThat(send(WEB, SETUP, setup(), null).statusCode()).isEqualTo(200);
    }
    var response = get(WEB, "/profiles/me");
    assertThat(response.statusCode()).isEqualTo(200);
    var profile = json.readTree(response.body());
    assertThat(profile.get("serviceCategories")).isEqualTo(json.createArrayNode());
    assertThat(database.queryForObject("SELECT count(*) FROM people_worker_postings WHERE user_id=?", Integer.class, id))
        .isZero();

    var choice = Map.of("editToken", profile.get("editToken").asText(), "serviceCategories", List.of("cooking"));
    assertThat(patch(WEB, "/profiles/me", json.writeValueAsString(choice)).statusCode()).isEqualTo(200);
    assertThat(send(WEB, SETUP, setup(), null).statusCode()).isEqualTo(200);
    assertThat(profiles.getOwnProfile(id.toString()).serviceCategories()).containsExactly("cooking");
    // Exercise the repository conflict path separately from the completed onboarding guard.
    profiles.upsertFromRegistration(id.toString(), request.firstName(), request.lastName(), request.email(), request.phone());
    assertThat(profiles.getOwnProfile(id.toString()).serviceCategories()).containsExactly("cooking");
    counts(1, 2);
  }

  @ParameterizedTest
  @ValueSource(strings = {REGISTER, SETUP})
  @DisplayName("TC-IDN-004-A Invalid public IDs cannot start either kind of registration")
  void rejectsInvalidMemberIds(String path) throws Exception {
    hosted(true);
    for (String bad : List.of("ab", "a".repeat(65), "a b", "a/b", "abc ", "Kab")) {
      String valid = REGISTER.equals(path) ? json.writeValueAsString(request) : setup();
      var body = json.readValue(valid, com.fasterxml.jackson.databind.node.ObjectNode.class).put("username", bad);
      assertThat(send(REGISTER.equals(path) ? null : WEB, path, body.toString(), null).statusCode()).as(bad).isEqualTo(400);
      counts(0, 0);
    }
  }

  @ParameterizedTest
  @ValueSource(ints = {3, 40, 41, 64})
  @DisplayName("TC-IDN-004-A Hosted setup and direct signup preserve the same public ID boundaries")
  void registrationBoundaries(int size) throws Exception {
    String handle = "X" + "a".repeat(size - 2) + "-";
    String expected = handle.toLowerCase(java.util.Locale.ROOT);
    hosted(true);
    var signup = new RegisterRequest(handle, request.password(), "Original", "Member", request.email(),
        null, "both", LegalPolicyVersions.TERMS, LegalPolicyVersions.PRIVACY_POLICY, request.acceptedLegalAt(), "web");
    String subject = created();
    doReturn(subject).when(issuer).register(signup);
    assertThat(send(null, REGISTER, json.writeValueAsString(signup), null).statusCode()).isEqualTo(202);
    assertThat(users.signInUsername(id.toString(), List.of("both"), name, request.email())).isEqualTo(expected);
    counts(1, 2);
    cleanup();
    id = UUID.randomUUID();
    hosted(true);
    var hostedBody = json.writeValueAsString(new MemberOnboarding.Request(handle, "Recovered", "Member",
        LegalPolicyVersions.TERMS, LegalPolicyVersions.PRIVACY_POLICY));
    assertThat(send(WEB, SETUP, hostedBody, null).statusCode()).isEqualTo(200);
    assertThat(users.signInUsername(id.toString(), List.of("both"), name, request.email())).isEqualTo(expected);
    counts(1, 2);
  }

  @Test
  @DisplayName("TC-IDN-004-A Direct sign-in preserves a 64-character public ID after a lost registration reply")
  void preserveLongMemberId() throws Exception {
    String handle = name + "x".repeat(64 - name.length());
    var registration = new RegisterRequest(handle, request.password(), "Original", "Member", request.email(),
        null, "both", LegalPolicyVersions.TERMS, LegalPolicyVersions.PRIVACY_POLICY, request.acceptedLegalAt(), "web");
    String subject = created();
    doReturn(subject).when(issuer).register(registration);
    loseReply(null, REGISTER, json.writeValueAsString(registration), null, 202);
    assertThat(users.signInUsername(id.toString(), List.of("both"), name, request.email())).isEqualTo(handle);
    counts(1, 2);
  }

  @DisplayName("TC-IDN-009-A Interrupted registration rolls back and only verified setup can recover it")
  @ParameterizedTest @EnumSource(Failure.class)
  void interruption(Failure stage) throws Exception {
    String subject = created();
    doReturn(subject).doThrow(new ApiException(HttpStatus.CONFLICT, "User ID or email is already registered"))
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
    assertThatThrownBy(() -> users.signInUsername(id.toString(), List.of("both"), name, request.email()))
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
    assertThat(users.signInUsername(id.toString(), List.of("both"), name, request.email())).isEqualTo(name);
    counts(1, 2);
  }

  @DisplayName("TC-REL-004-A A delayed issuer reply cannot overwrite completed hosted setup")
  @Test void overlappingSetup() throws Exception {
    var created = new CountDownLatch(1);
    var resume = new CountDownLatch(1);
    doAnswer(call -> {
      created.countDown();
      if (!resume.await(8, TimeUnit.SECONDS)) throw new AssertionError("Setup timeout");
      return id.toString();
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
  @DisplayName("TC-IDN-007-A Only the registered mailbox can activate a reserved member through hosted sign-in")
  void confirmedHostedReturn() throws Exception {
    var subject = created();
    doReturn(subject).when(issuer).register(request);
    assertThat(send(null, REGISTER, json.writeValueAsString(request), null).statusCode()).isEqualTo(202);
    assertThatThrownBy(() -> users.signInUsername(subject, List.of("both"), name, "other@example.test"))
        .isInstanceOf(ApiException.class);
    assertThat(database.queryForObject("SELECT count(*) FROM people_public_members WHERE user_id=?", Integer.class, id)).isZero();
    hosted(false);
    assertThat(get(WEB, SETUP).statusCode()).isEqualTo(403);
    hosted(true);
    var status = get(WEB, SETUP);
    assertThat(status.statusCode()).isEqualTo(200);
    assertThat(json.readTree(status.body()).path("complete").asBoolean()).isTrue();
    assertThat(get(WEB, "/profiles/me").statusCode()).isEqualTo(200);
    assertThat(database.queryForObject("SELECT count(*) FROM people_public_members WHERE user_id=?", Integer.class, id)).isOne();
    counts(1, 2);
  }

  @Test
  @DisplayName("TC-INT-001-H70 Only the unverified hosted subject can request a verification email")
  void verificationDelivery() throws Exception {
    String path = "/auth/member-email-verification";
    hosted(false);
    org.mockito.Mockito.doNothing().when(issuer).sendVerification(id.toString());
    var sent = send(WEB, path, "{\"email\":\"unrelated@example.test\"}", null);
    assertThat(sent.statusCode()).isEqualTo(202);
    assertThat(sent.body()).contains("EMAIL_VERIFICATION_REQUIRED").doesNotContain("accessToken", "refreshToken", "@");
    hosted(true);
    assertThat(send(WEB, path, "{}", null).statusCode()).isEqualTo(403);
    org.mockito.Mockito.verify(issuer).sendVerification(id.toString());
    counts(0, 0);
  }

  @Test
  @DisplayName("TC-REL-004-A A lost verification response cannot activate an account or send a second email")
  void lostVerificationReply() throws Exception {
    hosted(false);
    org.mockito.Mockito.doNothing().when(issuer).sendVerification(id.toString());
    loseReply(WEB, "/auth/member-email-verification", "{}", null, 202);
    assertThat(get(WEB, SETUP).statusCode()).isEqualTo(403);
    assertThat(get(WEB, "/profiles/me").statusCode()).isEqualTo(403);
    org.mockito.Mockito.verify(issuer).sendVerification(id.toString());
    counts(0, 0);
  }

  @Test
  @DisplayName("TC-IDN-007-A Even completed accounts require a verified email for every member action")
  void noUnverifiedActions() throws Exception {
    hosted(true);
    assertThat(send(WEB, SETUP, setup(), null).statusCode()).isEqualTo(200);
    hosted(false);
    for (String path : List.of("/auth/me", SETUP, "/profiles/me", "/jobs", "/notifications")) {
      assertThat(get(WEB, path).statusCode()).as(path).isEqualTo(403);
    }
    assertThat(send(WEB, SETUP, setup(), null).statusCode()).isEqualTo(403);
    assertThat(get(WEB, "/auth/me").body()).contains("EMAIL_VERIFICATION_REQUIRED");
    var denied = send(WEB, "/auth/account-deletion", "{\"text\":\"DELETE\"}", null);
    assertThat(denied.statusCode()).isEqualTo(403);
    assertThat(denied.body()).contains("EMAIL_VERIFICATION_REQUIRED");
    assertThat(send(WEB, "/connections/request", "{\"targetUserId\":\"another\"}", null).statusCode()).isEqualTo(403);
    counts(1, 2);
    hosted(true);
    assertThat(get(WEB, "/profiles/me").statusCode()).isEqualTo(200);
  }

  @Test
  @EnabledIfEnvironmentVariable(named = "P12_RUNTIME_IDENTITIES", matches = "true")
  @DisplayName("TC-IDN-009-A A real issuer account alone cannot sign in or be adopted by duplicate registration")
  void issuerCreatedBeforeInterruption() throws Exception {
    assertThat(config.keycloakUrl()).matches("http://127[.]0[.]0[.]1:[0-9]+").isEqualTo(System.getenv("P12_KC"));
    assertThat(config.keycloakRealm()).isEqualTo("illamhelp");
    id = UUID.fromString(issuer.register(request));
    try {
      String credentials = json.writeValueAsString(Map.of("username", name, "password", request.password()));
      var unverified = send(null, "/auth/login", credentials, null);
      assertThat(unverified.statusCode()).isEqualTo(403);
      assertThat(unverified.body()).contains("EMAIL_VERIFICATION_REQUIRED").doesNotContain("accessToken", "refreshToken");
      TestFixtures.verifyMailbox(request.email());
      var incomplete = send(null, "/auth/login", credentials, null);
      assertThat(incomplete.statusCode()).isEqualTo(403);
      assertThat(incomplete.body()).contains("REGISTRATION_INCOMPLETE").doesNotContain("accessToken", "refreshToken");
      assertThat(send(null, REGISTER, json.writeValueAsString(request), null).statusCode()).isEqualTo(409);
      counts(0, 0);
      hosted(true); // Hosted bearer is simulated. Password login uses the confirmed issuer mailbox.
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
