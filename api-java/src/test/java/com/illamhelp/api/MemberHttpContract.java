package com.illamhelp.api;

import static org.mockito.Mockito.when;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.illamhelp.api.auth.LegalPolicyVersions;
import com.illamhelp.api.config.AppProperties;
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
  @Autowired private AppProperties apiProperties;
  @Autowired protected JdbcTemplate database;
  @Autowired protected ObjectMapper json;
  @MockitoBean private JwtDecoder decoder;
  private final HttpClient client = HttpClient.newHttpClient();
  private final UUID approvalReviewer = UUID.randomUUID();

  protected HttpResponse<String> get(String token, String path) throws Exception {
    return send(token, path, null);
  }

  protected HttpResponse<String> get(String token, String path, String header, String value) throws Exception {
    var get = request(token, path, "GET", null, null);
    var withHeader = HttpRequest.newBuilder(get, (name, existing) -> true).header(header, value).build();
    return client.send(withHeader, HttpResponse.BodyHandlers.ofString());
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
    return client.send(request(token, path, jsonBody == null ? "GET" : "POST", jsonBody, key),
        HttpResponse.BodyHandlers.ofString());
  }

  protected void loseReply(String token, String path, String body, String key, int expectedStatus) throws Exception {
    ReplyLoss.drop(client, request(token, path, "POST", body, key), expectedStatus);
  }

  protected void losePatchReply(String token, String path, String body, int expectedStatus) throws Exception {
    losePatchReply(token, path, body, null, expectedStatus);
  }

  protected void losePatchReply(String token, String path, String body, String key, int expectedStatus) throws Exception {
    ReplyLoss.drop(client, request(token, path, "PATCH", body, key), expectedStatus);
  }

  private HttpRequest request(String token, String path, String method, String body, String key) {
    URI uri = URI.create("http://127.0.0.1:" + port + "/api" + path);
    var builder = HttpRequest.newBuilder(uri).timeout(Duration.ofSeconds(10));
    if (token != null) builder.header("Authorization", "Bearer " + token);
    if (body != null && key != null) builder.header("Idempotency-Key", key);
    if (body != null) builder.header("Content-Type", "application/json");
    return builder.method(method, body == null ? HttpRequest.BodyPublishers.noBody() :
        HttpRequest.BodyPublishers.ofString(body)).build();
  }

  protected HttpResponse<String> patch(String token, String path) throws Exception {
    return patch(token, path, null);
  }

  protected HttpResponse<String> patch(String token, String path, String jsonBody) throws Exception {
    return patch(token, path, jsonBody, null);
  }

  protected HttpResponse<String> patch(String token, String path, String jsonBody, String key) throws Exception {
    return client.send(request(token, path, "PATCH", jsonBody, key), HttpResponse.BodyHandlers.ofString());
  }

  protected void grantReview(UUID user, String... duties) {
    for (String duty : duties) {
      database.update("INSERT INTO staff_review_grants(user_id,duty) VALUES (?,?)", user, duty);
    }
  }

  protected String assignReview(UUID request, UUID reviewer) {
    return database.queryForObject("""
        UPDATE verification_requests SET assigned_verifier_user_id=?, assignment_id=gen_random_uuid()
        WHERE id=? RETURNING assignment_id::text
        """, String.class, reviewer, request);
  }

  protected void member(UUID id, String username, String firstName) {
    database.update("INSERT INTO users(id, username, role) VALUES (?, ?, 'both')", id, username);
    database.update("INSERT INTO profiles(user_id, first_name) VALUES (?, ?)", id, firstName);
    database.update("""
        INSERT INTO policy_acceptances(user_id, document_type, version, accepted_at, source)
        VALUES (?, 'terms', ?, now(), 'web'), (?, 'privacy_policy', ?, now(), 'web')
        """, id, LegalPolicyVersions.TERMS, id, LegalPolicyVersions.PRIVACY_POLICY);
  }

  // Seed the same private review copy and proof a staff approval binds, without adding
  // unrelated verification alerts to tests that count each booking notification.
  protected UUID approveWorker(UUID userId) {
    UUID document = UUID.randomUUID();
    database.update("INSERT INTO users(id, username, role) VALUES (?, ?, 'support') ON CONFLICT (id) DO NOTHING",
        approvalReviewer, "reviewer_" + approvalReviewer);
    database.update("""
        INSERT INTO media_assets(id, owner_user_id, profile_user_id, purpose, kind, bucket_name, object_key, content_type,
          file_size_bytes, checksum_sha256, completion_etag, screened_etag, screened_sha256, review_bucket, review_key,
          review_version, review_sha256, review_content_type, review_size_bytes, state)
        VALUES (?, ?, ?, 'verification_document', 'image', 'source', ?, 'image/png', 64, repeat('a',64),
          'tag', 'tag', repeat('a',64), 'private', ?, 'first', repeat('b',64), 'image/jpeg', 32, 'approved')
        """, document, userId, userId, document.toString(), "review/" + document);
    database.update("""
        INSERT INTO verification_requests(user_id, document_type, document_media_ids, status, reviewer_user_id,
          reviewed_at, approved_evidence_sha256)
        SELECT m.owner_user_id, 'government_id', ARRAY[m.id], 'approved', ?, now(),
          encode(digest(jsonb_build_array(verification_document_proof(m))::text, 'sha256'), 'hex')
        FROM media_assets m WHERE m.id=?
        """, approvalReviewer, document);
    database.update("UPDATE users SET verified=true WHERE id=?", userId);
    return document;
  }

  protected void clearWorkerApproval(UUID... workers) {
    for (UUID worker : workers) {
      database.update("DELETE FROM verification_requests WHERE user_id=?", worker);
    }
    database.update("DELETE FROM users WHERE id=?", approvalReviewer);
  }

  protected void identity(UUID member, String clientId) {
    Jwt token = Jwt.withTokenValue(clientId).header("alg", "test").subject(member.toString())
        .claim("email", "verified@example.test").claim("email_verified", true)
        .claim("typ", "Bearer").claim("azp", clientId).audience(List.of(apiProperties.keycloakClientId())).build();
    when(decoder.decode(clientId)).thenReturn(token);
  }
}
