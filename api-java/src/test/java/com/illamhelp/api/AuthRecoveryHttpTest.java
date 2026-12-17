package com.illamhelp.api;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.when;

import com.illamhelp.api.auth.AuthController;
import com.illamhelp.api.auth.KeycloakAuthService;
import com.illamhelp.api.auth.LegalPolicyVersions;
import com.illamhelp.api.config.AppProperties;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.jwt.JwtDecoder;

@EnabledIfEnvironmentVariable(named = "PEOPLE_TEST_DB_PORT", matches = "[0-9]+")
class AuthRecoveryHttpTest extends MemberHttpContract {
  @Autowired JwtDecoder tokens;
  @Autowired KeycloakAuthService identities;
  @Autowired AppProperties config;

  @DisplayName("TC-REL-004-A A lost deletion receipt allows acknowledgement but no profile access or second request")
  @Test void deletionIsAcknowledgedOncePerSubject() throws Exception {
    UUID id = UUID.randomUUID();
    String client = "illamhelp-member-web";
    member(id, "deletion_" + id.toString().substring(0, 12), "Fixture");
    var token = Jwt.withTokenValue(client).header("alg", "test").subject(id.toString())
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
    loseReply(null, "/auth/register", json.writeValueAsString(registration), null, 201);
    UUID id = database.queryForObject("SELECT id FROM users WHERE username=?", UUID.class, name);
    try {
      loseReply(null, "/auth/login", credentials, null, 201);
      String session = signIn(credentials, id);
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

  private String signIn(String credentials, UUID expected) throws Exception {
    var reply = send(null, "/auth/login", credentials, null);
    assertThat(reply.statusCode()).isEqualTo(201);
    var session = json.readTree(reply.body());
    assertThat(session.path("userId").asText()).isEqualTo(expected.toString());
    String refresh = session.path("refreshToken").asText();
    assertThat(refresh.isBlank()).isFalse();
    return json.writeValueAsString(Map.of("refreshToken", refresh));
  }
}
