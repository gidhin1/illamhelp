package com.illamhelp.api;

import static org.assertj.core.api.Assertions.assertThat;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.core.io.ClassPathResource;

@EnabledIfEnvironmentVariable(named = "PEOPLE_TEST_DB_PORT", matches = "[0-9]+")
class DocumentationExposureHttpTest extends MemberHttpContract {
  private static final String MEMBER = "illamhelp-member-web";
  @LocalServerPort private int serverPort;
  private final HttpClient browser = HttpClient.newBuilder().followRedirects(HttpClient.Redirect.NEVER).build();

  private HttpResponse<String> read(String path, boolean signedIn) throws Exception {
    var request = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + serverPort + path))
        .timeout(Duration.ofSeconds(10));
    if (signedIn) request.header("Authorization", "Bearer " + MEMBER);
    return browser.send(request.GET().build(), HttpResponse.BodyHandlers.ofString());
  }

  @DisplayName("TC-QAQ-003-B Normal API startup exposes neither a schema nor an interactive documentation page")
  @Test void documentationIsUnavailableToVisitorsAndMembers() throws Exception {
    UUID id = UUID.randomUUID();
    member(id, "docs_" + id.toString().substring(0, 8), "Synthetic");
    identity(id, MEMBER);
    try {
      assertThat(read("/api/health/live", false).statusCode()).isEqualTo(200);
      assertThat(read("/api/profiles/me", true).statusCode()).isEqualTo(200);
      var paths = new ClassPathResource("api-documentation-paths.txt")
          .getContentAsString(StandardCharsets.UTF_8).lines().toList();
      assertThat(paths).contains("/api/docs", "/api/openapi", "/swagger-ui/index.html", "/v3/api-docs")
          .doesNotHaveDuplicates();
      for (String path : paths) {
        var visitor = read(path, false);
        var member = read(path, true);
        assertThat(visitor.statusCode()).as("visitor GET %s", path).isEqualTo(401);
        assertThat(member.statusCode()).as("member GET %s", path).isEqualTo(404);
        assertThat(json.readTree(member.body()).path("code").asText()).as(path).isEqualTo("NOT_FOUND");
        for (var reply : List.of(visitor, member)) {
          assertThat(reply.headers().firstValue("Location")).as(path).isEmpty();
          assertThat(reply.body()).as(path).doesNotContainIgnoringCase("openapi", "swagger", "<html", "Exception");
        }
      }
    } finally {
      database.update("DELETE FROM users WHERE id=?", id);
    }
  }
}
