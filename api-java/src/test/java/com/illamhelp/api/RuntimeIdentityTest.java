package com.illamhelp.api;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.illamhelp.api.auth.AuthController;
import com.illamhelp.api.auth.AuthUserService;
import com.illamhelp.api.auth.KeycloakAuthService;
import com.illamhelp.api.config.AppProperties;
import com.illamhelp.api.storage.StorageService;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.util.Base64;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.web.client.RestClient;

class RuntimeIdentityTest {
  private final AppProperties config = mock(AppProperties.class);
  private final ObjectMapper json = new ObjectMapper();

  private static String loopback(String variable) {
    String endpoint = System.getenv(variable);
    assertThat(endpoint).matches("http://127[.]0[.]0[.]1:[0-9]+");
    return endpoint;
  }

  @EnabledIfEnvironmentVariable(named = "P12_RUNTIME_IDENTITIES", matches = "true")
  @Test void serviceCanRegisterInspectAndDeleteItsDisposableMember() throws Exception {
    when(config.keycloakUrl()).thenReturn(loopback("P12_KC"));
    when(config.keycloakRealm()).thenReturn("illamhelp");
    when(config.keycloakClientId()).thenReturn("illamhelp-api");
    when(config.keycloakServiceSecret()).thenReturn(System.getenv("KEYCLOAK_SERVICE_SECRET"));
    var service = new KeycloakAuthService(config, mock(AuthUserService.class), RestClient.builder(), json, mock(com.illamhelp.api.config.RequestQuotas.class));
    String name = "rotation_" + UUID.randomUUID().toString().substring(0, 12);
    var registration = new AuthController.RegisterRequest(name, UUID.randomUUID() + "aA9", "Fixture", "Member",
        name + "@example.test", null, "both", null, null, null, "web");
    UUID member = UUID.fromString(service.register(registration));
    try {
      service.sendVerification(member.toString());
      TestFixtures.verifyMailbox(registration.email());
      var session = service.login(name, registration.password(), null);
      var claims = json.readTree(Base64.getUrlDecoder().decode(session.accessToken().split("[.]")[1]));
      assertThat(claims.at("/resource_access/illamhelp-api/roles").toString()).contains("\"both\"");
      assertThat(service.sessionStartedAt(member, claims.get("sid").asText())).isNotNull();
    } finally {
      service.deleteIdentity(member);
    }
    assertThat(service.sessionStartedAt(member, "removed")).isNull();
  }

  @EnabledIfEnvironmentVariable(named = "P12_S3", matches = "http://127[.]0[.]0[.]1:[0-9]+")
  @Test void mediaAccountCanUploadReadAndEraseButCannotWriteOutsideQuarantine() throws Exception {
    when(config.minioEndpoint()).thenReturn(loopback("P12_S3"));
    when(config.minioRegion()).thenReturn("us-east-1");
    when(config.minioAccessKey()).thenReturn(System.getenv("MEDIA_ACCESS_KEY"));
    when(config.minioSecretKey()).thenReturn(System.getenv("MEDIA_SECRET_KEY"));
    var store = new StorageService(config);
    String key = "fixture/" + UUID.randomUUID();
    String bucket = "illamhelp-quarantine";
    assertThat(upload(store, bucket, key)).isEqualTo(200);
    try {
      assertThat(store.headObject(bucket, key).contentLength()).isEqualTo(3);
      assertThat(store.<Integer>readForScreening(bucket, key, input -> input.readAllBytes().length)).isEqualTo(3);
      var path = java.nio.file.Files.createTempFile("private", ".jpg");
      java.nio.file.Files.write(path, new byte[3]);
      var copy = store.storeReviewCopy(true, "review/" + java.util.UUID.randomUUID(), path, store.headObject(bucket, key).checksumSha256(), "image/jpeg", 3);
      java.nio.file.Files.delete(path);
      var url = store.presignedGet(copy.bucket(), copy.key(), copy.version());
      var request = HttpRequest.newBuilder(URI.create(url.downloadUrl())).header("Range","bytes=0-1").GET().build();
      assertThat(HttpClient.newHttpClient().send(request, HttpResponse.BodyHandlers.discarding()).statusCode()).isEqualTo(206);
      assertThat(store.eraseVersionPage(copy.bucket(), copy.key())).isTrue();
      assertThat(upload(store, "illamhelp-private", key)).isEqualTo(403);
      assertThat(upload(store, "outside-media", key)).isEqualTo(403);
    } finally {
      assertThat(store.eraseVersionPage(bucket, key)).isTrue();
    }
  }

  private int upload(StorageService store, String bucket, String key) throws Exception {
    var ticket = store.presignedPut(bucket, key, "image/png", 3, java.util.HexFormat.of().formatHex(java.security.MessageDigest.getInstance("SHA-256").digest(new byte[3])));
    var request = HttpRequest.newBuilder(URI.create(ticket.uploadUrl()));
    ticket.requiredHeaders().forEach(request::header);
    return HttpClient.newHttpClient().send(request.PUT(HttpRequest.BodyPublishers.ofByteArray(new byte[3])).build(),
        HttpResponse.BodyHandlers.discarding()).statusCode();
  }
}
