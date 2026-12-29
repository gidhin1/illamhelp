package com.illamhelp.api;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.illamhelp.api.auth.AuthController;
import com.illamhelp.api.auth.AuthUserService;
import com.illamhelp.api.auth.KeycloakAuthService;
import com.illamhelp.api.auth.LegalPolicyVersions;
import com.illamhelp.api.common.ApiException;
import com.illamhelp.api.config.AppProperties;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import javax.sql.DataSource;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpStatus;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;

@EnabledIfEnvironmentVariable(named = "PEOPLE_TEST_DB_PORT", matches = "[0-9]+")
class AuthRecoveryHttpTest extends MemberHttpContract {
  @Autowired JwtDecoder tokens;
  @MockitoSpyBean KeycloakAuthService identities;
  @Autowired AppProperties config;
  @Autowired AuthUserService users;

  @DisplayName("TC-SES-002-B Only initial staff provisioning can assign a role at sign-in")
  @ParameterizedTest @ValueSource(strings = {"admin", "support"})
  void staffSignInPreservesTheLocalRoleAndHandle(String role) {
    UUID id = UUID.randomUUID();
    String name = "operator_" + id.toString().substring(0, 12);
    try {
      assertThat(users.signInUsername(id.toString(), List.of(role), name, null)).isEqualTo(name);
      assertThat(users.signInUsername(id.toString(), List.of(role), "changed", null)).isEqualTo(name);
      String other = role.equals("admin") ? "support" : "admin";
      assertThatThrownBy(() -> users.signInUsername(id.toString(), List.of(other), name, null))
          .isInstanceOfSatisfying(ApiException.class, failure -> assertThat(failure.status()).isEqualTo(HttpStatus.FORBIDDEN));
      assertThat(database.queryForObject("SELECT role::text FROM users WHERE id=? AND username=?",
          String.class, id, name)).isEqualTo(role);
      assertThat(users.signInUsername(id.toString(), List.of(role), name, null)).isEqualTo(name);
    } finally {
      database.update("DELETE FROM users WHERE id=?", id);
    }
  }

  @Test
  @DisplayName("TC-SES-002-B A staff sign-in cannot claim a member by subject or handle")
  void existingMemberKeepsTheirIdentity() {
    UUID id = UUID.randomUUID();
    UUID stranger = UUID.randomUUID();
    String name = "member_" + id.toString().substring(0, 12);
    try {
      member(id, name, "Fixture");
      for (UUID subject : List.of(id, stranger)) {
        assertThatThrownBy(() -> users.signInUsername(subject.toString(), List.of("admin"), name, null))
            .isInstanceOfSatisfying(ApiException.class, failure -> assertThat(failure.status()).isEqualTo(HttpStatus.FORBIDDEN));
      }
      assertThat(users.signInUsername(id.toString(), List.of("both"), name, null)).isEqualTo(name);
      assertThat(database.queryForObject("SELECT count(*) FROM users WHERE id=?", Integer.class, stranger)).isZero();
    } finally {
      database.update("DELETE FROM users WHERE id IN (?,?)", id, stranger);
    }
  }

  @Test
  @DisplayName("TC-SES-002-B Concurrent staff login waits for role withdrawal and cannot reverse it")
  void concurrentStaffWithdrawal(@Autowired DataSource source) throws Exception {
    UUID id = UUID.randomUUID();
    String name = "operator_" + id.toString().substring(0, 12);
    database.update("INSERT INTO users(id, username, role) VALUES (?, ?, 'admin')", id, name);
    try (var pool = Executors.newSingleThreadExecutor(); var writer = source.getConnection()) {
      writer.setAutoCommit(false);
      int blocker;
      try (var change = writer.prepareStatement("UPDATE users SET role='both' WHERE id=? RETURNING pg_backend_pid()")) {
        change.setObject(1, id);
        try (var rows = change.executeQuery()) {
          assertThat(rows.next()).isTrue();
          blocker = rows.getInt(1);
        }
      }
      var login = pool.submit(() -> users.signInUsername(id.toString(), List.of("admin"), name, null));
      long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(5);
      boolean waiting = false;
      while (!login.isDone() && System.nanoTime() < deadline) {
        waiting = Boolean.TRUE.equals(database.queryForObject(
            "SELECT EXISTS (SELECT FROM pg_stat_activity WHERE ? = ANY(pg_blocking_pids(pid)))", Boolean.class, blocker));
        if (waiting) break;
        Thread.sleep(20);
      }
      writer.commit();
      assertThat(waiting).isTrue();
      assertThatThrownBy(() -> login.get(5, TimeUnit.SECONDS)).cause()
          .isInstanceOfSatisfying(ApiException.class, failure -> assertThat(failure.status()).isEqualTo(HttpStatus.FORBIDDEN));
      assertThat(database.queryForObject("SELECT role::text FROM users WHERE id=?", String.class, id)).isEqualTo("both");
    } finally {
      database.update("DELETE FROM users WHERE id=?", id);
    }
  }

  @Test
  @DisplayName("TC-INT-004-A Session endpoints reject missing, blank and malformed credentials before exchange")
  void rejectInvalidSessionInputs() throws Exception {
    for (String path : List.of("/auth/refresh", "/auth/logout")) {
      for (String body : List.of("{}", "{\"refreshToken\":\"  \"}", "{\"refreshToken\":null}")) {
        var invalid = send(null, path, body, null);
        assertThat(invalid.statusCode()).isEqualTo(400);
        assertThat(json.readTree(invalid.body()).path("code").asText()).isEqualTo("INVALID_INPUT");
      }
      var malformed = send(null, path, "{\"refreshToken\":\"private-test-value\",\"staff\":{}}", null);
      assertThat(malformed.statusCode()).isEqualTo(400);
      assertThat(json.readTree(malformed.body()).path("code").asText()).isEqualTo("INVALID_REQUEST");
      assertThat(malformed.body()).doesNotContain("private-test-value");
    }
    verify(identities, never()).refresh(anyString(), anyBoolean());
    verify(identities, never()).logout(anyString(), anyBoolean());
  }

  @DisplayName("TC-REL-004-A A lost deletion receipt allows acknowledgement but no profile access or second request")
  @Test void deletionIsAcknowledgedOncePerSubject() throws Exception {
    UUID id = UUID.randomUUID();
    String client = "illamhelp-member-web";
    member(id, "deletion_" + id.toString().substring(0, 12), "Fixture");
    var token = Jwt.withTokenValue(client).header("alg", "test").subject(id.toString())
        .claim("email", "verified@example.test").claim("email_verified", true)
        .claim("typ", "Bearer").claim("azp", client).audience(List.of("illamhelp-api"))
        .claim("auth_time", Instant.now().getEpochSecond()).build();
    when(tokens.decode(client)).thenReturn(token);
    String path = "/auth/account-deletion";
    String confirmation = "{\"text\":\"DELETE\"}";
    try {
      assertThat(get(client, "/profiles/me").statusCode()).isEqualTo(200);
      loseReply(client, path, confirmation, null, 202);
      assertThat(get(client, "/profiles/me").statusCode()).isEqualTo(403);
      var replay = send(client, path, confirmation, null);
      assertThat(replay.statusCode()).isEqualTo(202);
      assertThat(json.readTree(replay.body()).path("accepted").asBoolean()).isTrue();
      assertThat(database.queryForObject("SELECT count(*) FROM users WHERE id=?", Integer.class, id)).isZero();
      assertThat(database.queryForObject("SELECT count(*) FROM account_deletions WHERE user_id=?",
          Integer.class, id)).isOne();
    } finally {
      database.update("DELETE FROM account_deletions WHERE user_id=?", id);
      database.update("DELETE FROM users WHERE id=?", id);
    }
  }

  @DisplayName("TC-REL-004-A Recover lost registration, login and refresh by signing in again and check remote logout")
  @EnabledIfEnvironmentVariable(named = "P12_RUNTIME_IDENTITIES", matches = "true")
  @Test void lostAuthenticationReplies() throws Exception {
    assertThat(config.keycloakUrl()).matches("http://127[.]0[.]0[.]1:[0-9]+").isEqualTo(System.getenv("P12_KC"));
    assertThat(config.keycloakRealm()).isEqualTo("illamhelp");
    String name = "recovery_" + UUID.randomUUID().toString().substring(0, 12);
    String password = UUID.randomUUID() + "aA9";
    var registration = new AuthController.RegisterRequest(name, password, "Fixture", "Member",
        name + "@example.test", null, "both", LegalPolicyVersions.TERMS, LegalPolicyVersions.PRIVACY_POLICY,
        Instant.now().toString(), "web");
    String credentials = json.writeValueAsString(Map.of("username", name, "password", password));
    loseReply(null, "/auth/register", json.writeValueAsString(registration), null, 202);
    UUID id = database.queryForObject("SELECT id FROM users WHERE username=?", UUID.class, name);
    try {
      TestFixtures.verifyMailbox(registration.email());
      loseReply(null, "/auth/login", credentials, null, 201);
      String session = signIn(credentials, id);
      String wrongClient = json.writeValueAsString(Map.of(
          "refreshToken", json.readTree(session).path("refreshToken").asText(), "staff", true));
      assertThat(send(null, "/auth/refresh", wrongClient, null).statusCode()).isEqualTo(401);
      loseReply(null, "/auth/refresh", session, null, 201);
      String replacement = signIn(credentials, id);
      loseReply(null, "/auth/logout", replacement, null, 201);
      assertThat(send(null, "/auth/refresh", replacement, null).statusCode()).isEqualTo(401);
      assertThat(database.queryForObject("SELECT count(*) FROM profiles WHERE user_id=?", Integer.class, id)).isOne();
      assertThat(database.queryForObject("SELECT count(*) FROM policy_acceptances WHERE user_id=?",
          Integer.class, id)).isEqualTo(2);
    } finally {
      identities.deleteIdentity(id);
      database.update("DELETE FROM users WHERE id=?", id);
    }
  }

  @DisplayName("TC-SES-007-A Lost logout during renewal revokes only that issuer login in either order")
  @EnabledIfEnvironmentVariable(named = "P12_RUNTIME_IDENTITIES", matches = "true")
  @ParameterizedTest(name = "rotation completed before logout = {0}")
  @ValueSource(booleans = {true, false})
  void overlapLogoutAndRenewal(boolean rotated) throws Exception {
    assertThat(config.keycloakUrl()).matches("http://127[.]0[.]0[.]1:[0-9]+").isEqualTo(System.getenv("P12_KC"));
    assertThat(config.keycloakRealm()).isEqualTo("illamhelp");
    String name = "rotation_" + UUID.randomUUID().toString().substring(0, 12);
    String password = UUID.randomUUID() + "aA9";
    var registration = new AuthController.RegisterRequest(name, password, "Fixture", "Member",
        name + "@example.test", null, "both", LegalPolicyVersions.TERMS, LegalPolicyVersions.PRIVACY_POLICY,
        Instant.now().toString(), "web");
    var created = send(null, "/auth/register", json.writeValueAsString(registration), null);
    assertThat(created.statusCode()).isEqualTo(202);
    UUID id = database.queryForObject("SELECT id FROM users WHERE username=?", UUID.class, name);
    var paused = new CountDownLatch(1);
    var resume = new CountDownLatch(1);
    var first = new AtomicBoolean(true);
    try (var executor = Executors.newVirtualThreadPerTaskExecutor()) {
      TestFixtures.verifyMailbox(registration.email());
      String credentials = json.writeValueAsString(Map.of("username", name, "password", password));
      String original = signIn(credentials, id);
      String other = signIn(credentials, id);
      // Pause the first HTTP call at the issuer boundary. Both grants, logout and all
      // follow-up probes still reach the disposable realm, with no recorded tokens.
      doAnswer(call -> {
        if (!first.getAndSet(false)) return call.callRealMethod();
        Object result = rotated ? call.callRealMethod() : null;
        paused.countDown();
        if (!resume.await(8, TimeUnit.SECONDS)) throw new AssertionError("Logout did not reach the issuer");
        return rotated ? result : call.callRealMethod();
      }).when(identities).refresh(anyString(), eq(false));
      var renewal = executor.submit(() -> send(null, "/auth/refresh", original, null));
      try {
        assertThat(paused.await(5, TimeUnit.SECONDS)).isTrue();
        loseReply(null, "/auth/logout", original, null, 201);
      } finally {
        resume.countDown();
      }
      var delayed = renewal.get(5, TimeUnit.SECONDS);
      assertThat(delayed.statusCode()).isEqualTo(rotated ? 201 : 401);
      if (rotated) {
        String next = refreshBody(delayed.body(), id);
        assertThat(next.equals(original)).isFalse();
        assertThat(send(null, "/auth/refresh", next, null).statusCode()).isEqualTo(401);
      }
      assertThat(send(null, "/auth/refresh", original, null).statusCode()).isEqualTo(401);
      var unaffected = send(null, "/auth/refresh", other, null);
      assertThat(unaffected.statusCode()).isEqualTo(201);
      assertThat(send(null, "/auth/logout", refreshBody(unaffected.body(), id), null).statusCode()).isEqualTo(201);
    } finally {
      identities.deleteIdentity(id);
      database.update("DELETE FROM users WHERE id=?", id);
    }
  }

  private String signIn(String credentials, UUID expected) throws Exception {
    var reply = send(null, "/auth/login", credentials, null);
    assertThat(reply.statusCode()).isEqualTo(201);
    return refreshBody(reply.body(), expected);
  }

  private String refreshBody(String responseBody, UUID expected) throws Exception {
    var session = json.readTree(responseBody);
    assertThat(session.path("userId").asText()).isEqualTo(expected.toString());
    String refresh = session.path("refreshToken").asText();
    assertThat(refresh.isBlank()).isFalse();
    return json.writeValueAsString(Map.of("refreshToken", refresh));
  }
}
