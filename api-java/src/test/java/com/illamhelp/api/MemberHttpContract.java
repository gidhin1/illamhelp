package com.illamhelp.api;

import static org.mockito.Mockito.when;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.illamhelp.api.auth.LegalPolicyVersions;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.List;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.test.context.bean.override.mockito.MockitoBean;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = {
    "server.address=127.0.0.1",
    "spring.grpc.server.enabled=false",
    "spring.datasource.url=jdbc:postgresql://127.0.0.1:${PEOPLE_TEST_DB_PORT}/people_contract",
    "spring.datasource.username=postgres",
    "spring.datasource.hikari.maximum-pool-size=12",
    "spring.datasource.password=${PEOPLE_TEST_DB_PASSWORD}",
    "illamhelp.profile-pii-encryption-key=directory-contract-test-key",
    "illamhelp.keycloak-client-id=illamhelp-api",
    "illamhelp.redis-rate-limit-enabled=false",
    "illamhelp.jobs-write-rate-limit-max=500",
    "illamhelp.open-search-enabled=false",
    "illamhelp.outbox.enabled=false",
    "illamhelp.cleanup-worker-enabled=false",
    "illamhelp.media-moderation-worker-enabled=false"
})
public abstract class MemberHttpContract {
  @LocalServerPort private int port;
  @Autowired protected JdbcTemplate database;
  @Autowired protected ObjectMapper json;
  @MockitoBean private JwtDecoder decoder;
  private final HttpClient client = HttpClient.newHttpClient();

  protected HttpResponse<String> get(String token, String path) throws Exception {
    return send(token, path, null);
  }

  protected HttpResponse<String> post(String token, String path) throws Exception {
    return send(token, path, "{}");
  }

  protected HttpResponse<String> send(String token, String path, String jsonBody) throws Exception {
    return send(token, path, jsonBody, newCommandKey());
  }

  protected static String newCommandKey() {
    return java.time.Instant.now().getEpochSecond() + "." + UUID.randomUUID();
  }

  protected HttpResponse<String> send(String token, String path, String jsonBody, String key) throws Exception {
    URI uri = URI.create("http://127.0.0.1:" + port + "/api" + path);
    var builder = HttpRequest.newBuilder(uri).timeout(Duration.ofSeconds(10)).header("Authorization", "Bearer " + token);
    if (jsonBody != null && key != null) builder.header("Idempotency-Key", key);
    if (jsonBody != null) builder.header("Content-Type", "application/json").POST(HttpRequest.BodyPublishers.ofString(jsonBody));
    HttpRequest request = builder.build();
    return client.send(request, HttpResponse.BodyHandlers.ofString());
  }

  protected HttpResponse<String> patch(String token, String path) throws Exception {
    return patch(token, path, null);
  }

  protected HttpResponse<String> patch(String token, String path, String jsonBody) throws Exception {
    var request = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + "/api" + path))
        .timeout(Duration.ofSeconds(10)).header("Authorization", "Bearer " + token);
    if (jsonBody != null) request.header("Content-Type", "application/json");
    request.method("PATCH", jsonBody == null ? HttpRequest.BodyPublishers.noBody() : HttpRequest.BodyPublishers.ofString(jsonBody));
    return client.send(request.build(), HttpResponse.BodyHandlers.ofString());
  }

  protected void member(UUID id, String username, String firstName) {
    database.update("INSERT INTO users(id, username, role) VALUES (?, ?, 'both')", id, username);
    database.update("INSERT INTO profiles(user_id, first_name) VALUES (?, ?)", id, firstName);
    database.update("""
        INSERT INTO policy_acceptances(user_id, document_type, version, accepted_at, source)
        VALUES (?, 'terms', ?, now(), 'web'), (?, 'privacy_policy', ?, now(), 'web')
        """, id, LegalPolicyVersions.TERMS, id, LegalPolicyVersions.PRIVACY_POLICY);
  }

  protected void identity(UUID member, String clientId) {
    Jwt token = Jwt.withTokenValue(clientId).header("alg", "test").subject(member.toString())
        .claim("typ", "Bearer").claim("azp", clientId).audience(List.of("illamhelp-api")).build();
    when(decoder.decode(clientId)).thenReturn(token);
  }
}
