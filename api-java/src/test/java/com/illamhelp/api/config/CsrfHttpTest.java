package com.illamhelp.api.config;

import static org.assertj.core.api.Assertions.assertThat;

import com.illamhelp.api.MemberHttpContract;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.boot.test.web.server.LocalServerPort;

@EnabledIfEnvironmentVariable(named = "PEOPLE_TEST_DB_PORT", matches = "[0-9]+")
class CsrfHttpTest extends MemberHttpContract {
  @LocalServerPort int port;
  private final HttpClient client = HttpClient.newHttpClient();

  @Test void publicAuthAcceptsJsonAndRejectsBrowserFormPosts() throws Exception {
    for (String action : List.of("register", "login", "refresh", "logout")) {
      String path = "/auth/" + action;
      // An empty JSON object reaches controller validation without contacting Keycloak.
      assertThat(send(postRequest(path, "application/json; charset=UTF-8")).statusCode()).as(action).isEqualTo(400);
      assertCsrfDenied(postRequest(path, "application/x-www-form-urlencoded"));
    }
    assertCsrfDenied(postRequest("/auth/login", "text/plain"));
    assertThat(send(postRequest("/auth/login", "application/json")
        .header("Origin", "https://untrusted.example")).statusCode()).isEqualTo(403);
  }

  @Test void cookieAloneCannotAuthorizeAPrivateJsonWrite() throws Exception {
    assertCsrfDenied(postRequest("/auth/account-deletion", "application/json")
        .header("Cookie", "JSESSIONID=fixture"));
  }

  private HttpRequest.Builder postRequest(String path, String type) {
    return HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + "/api" + path))
        .header("Content-Type", type).POST(HttpRequest.BodyPublishers.ofString("{}"));
  }

  private void assertCsrfDenied(HttpRequest.Builder request) throws Exception {
    var response = send(request);
    assertThat(response.statusCode()).isEqualTo(401);
    // The resource server challenges anonymous callers. The CSRF cookie shows that the
    // CSRF filter handled this missing token before the request reached its controller.
    assertThat(response.headers().allValues("Set-Cookie"))
        .anyMatch(cookie -> cookie.startsWith("XSRF-TOKEN="))
        .noneMatch(cookie -> cookie.startsWith("JSESSIONID="));
  }

  private HttpResponse<Void> send(HttpRequest.Builder request) throws Exception {
    return client.send(request.build(), HttpResponse.BodyHandlers.discarding());
  }
}
