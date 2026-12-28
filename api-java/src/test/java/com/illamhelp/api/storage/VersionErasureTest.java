package com.illamhelp.api.storage;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.illamhelp.api.config.AppProperties;
import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

class VersionErasureTest {
  private HttpServer server;
  private StorageService storage;
  private final AtomicReference<String> deleteBody = new AtomicReference<>();
  private static final String KEY = "test/object";
  private static final String ACK = "<Deleted><Key>test/object</Key><VersionId>alpha</VersionId></Deleted>";

  @BeforeEach void setup() throws IOException {
    server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 1);
    var config = mock(AppProperties.class);
    when(config.minioEndpoint()).thenReturn("http://127.0.0.1:" + server.getAddress().getPort());
    when(config.minioRegion()).thenReturn("us-east-1");
    when(config.minioAccessKey()).thenReturn("fixture");
    when(config.minioSecretKey()).thenReturn("fixture");
    storage = new StorageService(config);
  }

  @AfterEach void stop() { server.stop(0); }

  private void respond(boolean truncated, String acknowledgement, String firstVersion) {
    respondWithListing(truncated, acknowledgement, """
        <Version><Key>test/object</Key>%s</Version>
        <DeleteMarker><Key>test/object</Key><VersionId>beta</VersionId></DeleteMarker>
        """.formatted(firstVersion));
  }

  private void respondWithListing(boolean truncated, String acknowledgement, String entries) {
    server.createContext("/", exchange -> {
      try (exchange) {
        boolean list = exchange.getRequestMethod().equals("GET");
        if (!list) deleteBody.set(new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8));
        String xml = list ? """
            <ListVersionsResult>
              <IsTruncated>%s</IsTruncated>
              %s
            </ListVersionsResult>
            """.formatted(truncated, entries) : "<DeleteResult>" + acknowledgement + "</DeleteResult>";
        byte[] data = xml.getBytes(StandardCharsets.UTF_8);
        exchange.getResponseHeaders().add("Content-Type", "application/xml");
        exchange.sendResponseHeaders(200, data.length);
        exchange.getResponseBody().write(data);
      }
    });
    server.start();
  }

  @ParameterizedTest
  @DisplayName("TC-ACC-005-A An unidentifiable listing must never confirm erasure")
  @ValueSource(strings = {
      "<Version><VersionId>a</VersionId></Version>",
      "<DeleteMarker><VersionId>b</VersionId></DeleteMarker>",
      "<Version><Key> </Key><VersionId>a</VersionId></Version>",
      "<DeleteMarker><Key>unrelated</Key><VersionId>b</VersionId></DeleteMarker>"})
  void rejectsInvalidKeysBeforeAnyDeletion(String entry) {
    respondWithListing(false, ACK, entry);
    assertThatThrownBy(() -> storage.eraseVersionPage("fixture", KEY))
        .isInstanceOf(IllegalStateException.class).hasMessageNotContaining(KEY);
    assertThat(deleteBody.get()).isNull();
  }

  @Test
  @DisplayName("TC-ACC-005-A A longer key sharing the prefix is never an erasure target")
  void preservesAdjacentKeys() {
    respondWithListing(false, "", "<Version><Key>test/object-extra</Key><VersionId>a</VersionId></Version>");
    assertThat(storage.eraseVersionPage("fixture", KEY)).isTrue();
    assertThat(deleteBody.get()).isNull();
  }

  @Test
  @DisplayName("TC-ACC-005-A A short truncated listing still needs another pass")
  void shortPageCanStillHaveVersions() {
    respond(true, ACK + ACK.replace("alpha", "beta"), "<VersionId>alpha</VersionId>");
    assertThat(storage.eraseVersionPage("fixture", KEY)).isFalse();
    assertThat(deleteBody.get()).contains("alpha", "beta");
  }

  @Test
  @DisplayName("TC-ACC-005-A An incomplete deletion reply must not advance the checkpoint")
  void missingMarkerAcknowledgementIsNotSuccess() {
    respond(false, ACK + ACK, "<VersionId>alpha</VersionId>");
    assertThatThrownBy(() -> storage.eraseVersionPage("fixture", KEY))
        .isInstanceOf(IllegalStateException.class).hasMessageNotContaining(KEY);
  }

  @ParameterizedTest
  @ValueSource(strings = {"", "<VersionId> </VersionId>"})
  @DisplayName("TC-ACC-005-A Refuse a key-only delete when the versioned listing lacks its ID")
  void missingVersionCannotCreateAnotherDeleteMarker(String element) {
    respond(false, "<Deleted><Key>test/object</Key>" + element + "</Deleted>" + ACK.replace("alpha", "beta"), element);
    assertThatThrownBy(() -> storage.eraseVersionPage("fixture", KEY))
        .isInstanceOf(IllegalStateException.class).hasMessageNotContaining(KEY);
    assertThat(deleteBody.get()).isNull();
  }

  @Test
  @DisplayName("TC-ACC-005-A Preserve an explicit S3 null version ID")
  void literalNullVersionIsARealIdentifier() {
    respond(false, ACK.replace("alpha", "null") + ACK.replace("alpha", "beta"), "<VersionId>null</VersionId>");
    assertThat(storage.eraseVersionPage("fixture", KEY)).isTrue();
    assertThat(deleteBody.get()).contains("<VersionId>null</VersionId>");
  }
}
