package com.illamhelp.api.jobs;

import static com.illamhelp.api.TestFixtures.properties;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.*;
import static org.springframework.test.web.client.response.MockRestResponseCreators.*;

import com.illamhelp.api.config.AppProperties;
import com.illamhelp.api.config.ClientConfig;
import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.web.client.RestClient;

class JobsSearchServiceTest {
  private static final String TARGET = "http://localhost:9200/jobs-live/_doc/job";
  private static final String WRITE = TARGET + "?version_type=external&version=8";
  private static final String TOMBSTONE = "{\"active\":false}";
  private static final String CONFIRMED = """
      {"_index":"jobs-live","_id":"job","_version":8,"result":"updated"}
      """;
  private static final String CONFLICT = """
      {"error":{"type":"version_conflict_engine_exception","index":"jobs-live"},"status":409}
      """;
  private static final String TARGETS = """
      {"jobs-live":{"aliases":{"jobs-targets":{}}},"jobs-shadow":{"aliases":{"jobs-targets":{}}}}
      """;
  private static final String REPLAY = """
      {"_index":"jobs-live","_id":"job","_version":8,"found":true}
      """;

  private final RestClient.Builder builder = RestClient.builder();
  private final MockRestServiceServer server = MockRestServiceServer.bindTo(builder).build();
  private final JobsSearchService service = new JobsSearchService(properties(), builder);

  @AfterEach void verifyRequests() { server.verify(); }

  @ParameterizedTest
  @ValueSource(ints = {200, 202, 302})
  @DisplayName("TC-REL-007-A Retry unconfirmed index creation without restarting the service")
  void keepsInitializationRetryableUntilAliasExists(int status) {
    String alias = "http://localhost:9200/_alias/jobs";
    server.expect(requestTo(alias)).andExpect(method(HttpMethod.HEAD)).andRespond(withStatus(HttpStatus.NOT_FOUND));
    server.expect(requestTo("http://localhost:9200/jobs-initial")).andExpect(method(HttpMethod.PUT))
        .andRespond(withStatus(HttpStatus.valueOf(status)));
    if (status == 200) {
      server.expect(requestTo(alias)).andExpect(method(HttpMethod.HEAD)).andRespond(withStatus(HttpStatus.NOT_FOUND));
    }
    expectTargets(200, TARGETS);
    assertThatThrownBy(service::projectionTargets).isInstanceOf(RuntimeException.class);
    assertThat(service.projectionTargets()).containsExactlyInAnyOrder("jobs-live", "jobs-shadow");
  }

  private void expectTargets(int status, String body) {
    server.expect(requestTo("http://localhost:9200/_alias/jobs")).andExpect(method(HttpMethod.HEAD))
        .andRespond(withSuccess());
    server.expect(requestTo("http://localhost:9200/_alias/jobs-targets")).andExpect(method(HttpMethod.GET))
        .andRespond(withStatus(HttpStatus.valueOf(status)).contentType(MediaType.APPLICATION_JSON).body(body));
  }

  @ParameterizedTest
  @ValueSource(ints = {202, 302, 307})
  @DisplayName("TC-REL-007-A Only a successful alias lookup identifies the projection targets")
  void rejectsUnconfirmedTargetDiscovery(int status) {
    expectTargets(status, TARGETS);
    assertThatThrownBy(service::projectionTargets).isInstanceOf(IllegalStateException.class);
  }

  @ParameterizedTest
  @ValueSource(strings = {"{}", "{\"jobs-live\":{}}", "{\"jobs-live\":{\"aliases\":{\"jobs\":{}}}}",
      "{\"jobs-live\":{\"aliases\":{\"jobs-targets\":{}}},\"jobs-shadow\":{\"aliases\":{\"jobs-targets\":false}}}",
      "{\"jobs-targets\":{\"aliases\":{\"jobs-targets\":{}}}}", "{\"jobs-*/x\":{\"aliases\":{\"jobs-targets\":{}}}}"})
  @DisplayName("TC-REL-007-A Every concrete target must belong to the write alias")
  void rejectsInvalidTargetRegistrations(String body) {
    expectTargets(200, body);
    assertThatThrownBy(service::projectionTargets).isInstanceOf(IllegalStateException.class);
  }

  @ParameterizedTest
  @ValueSource(booleans = {false, true})
  @DisplayName("TC-ACC-005-B The production search client accepts only direct alias and replay confirmations")
  void verifiesSearchReadsAtTheirOriginalEndpoint(boolean redirect) throws IOException {
    var http = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 1);
    var followed = new AtomicInteger();
    var reads = new AtomicInteger();
    http.createContext("/", exchange -> {
      try (exchange) {
        if (exchange.getRequestMethod().equals("HEAD")) {
          exchange.sendResponseHeaders(200, -1);
          return;
        }
        boolean write = exchange.getRequestMethod().equals("PUT");
        String path = exchange.getRequestURI().getPath();
        if (write) {
          exchange.getRequestBody().readAllBytes();
        } else if (path.startsWith("/redirected/")) {
          followed.incrementAndGet();
        } else {
          reads.incrementAndGet();
          if (redirect) {
            exchange.getResponseHeaders().set("Location", "/redirected" + path);
            exchange.sendResponseHeaders(302, -1);
            return;
          }
        }
        String body = write ? CONFLICT : path.endsWith("/jobs-targets") ? TARGETS : REPLAY;
        byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
        exchange.getResponseHeaders().set("Content-Type", "application/json");
        exchange.sendResponseHeaders(write ? 409 : 200, bytes.length);
        exchange.getResponseBody().write(bytes);
      }
    });
    http.start();
    try {
      var config = mock(AppProperties.class);
      when(config.openSearchUrl()).thenReturn("http://127.0.0.1:" + http.getAddress().getPort());
      when(config.openSearchIndexJobs()).thenReturn("jobs");
      when(config.openSearchTimeoutMs()).thenReturn(3000);
      var search = new JobsSearchService(config, new ClientConfig().jobSearchClient(config));
      if (redirect) {
        assertThatThrownBy(search::projectionTargets).isInstanceOf(IllegalStateException.class);
        assertThatThrownBy(() -> search.writeProjection(List.of("jobs-live"), "job", 8, TOMBSTONE))
            .isInstanceOf(IllegalStateException.class);
      } else {
        assertThat(search.projectionTargets()).containsExactlyInAnyOrder("jobs-live", "jobs-shadow");
        search.writeProjection(List.of("jobs-live"), "job", 8, TOMBSTONE);
      }
      assertThat(reads.get()).isEqualTo(2);
      assertThat(followed.get()).isZero();
    } finally {
      http.stop(0);
    }
  }

  @ParameterizedTest
  @ValueSource(strings = {"jobs-shadow", "jobs-live"})
  @DisplayName("TC-REL-007-A A deletion must be confirmed by both active and rebuilding indexes")
  void requiresEveryTargetToConfirmTheTombstone(String acknowledgedTarget) {
    server.expect(requestTo(WRITE)).andExpect(method(HttpMethod.PUT)).andExpect(content().string(TOMBSTONE))
        .andRespond(withSuccess(CONFIRMED, MediaType.APPLICATION_JSON));
    server.expect(requestTo(WRITE.replace("jobs-live", "jobs-shadow")))
        .andRespond(withStatus(HttpStatus.CREATED).contentType(MediaType.APPLICATION_JSON)
            .body(CONFIRMED.replace("updated", "created").replace("jobs-live", acknowledgedTarget)));
    var targets = List.of("jobs-live", "jobs-shadow");
    if ("jobs-shadow".equals(acknowledgedTarget)) {
      service.writeProjection(targets, "job", 8, TOMBSTONE);
    } else {
      assertThatThrownBy(() -> service.writeProjection(targets, "job", 8, TOMBSTONE))
          .isInstanceOf(IllegalStateException.class);
    }
  }

  @ParameterizedTest
  @ValueSource(ints = {202, 204, 307})
  @DisplayName("TC-ACC-005-B Acceptance, missing content and redirects leave the deletion pending")
  void rejectsUnconfirmedStatuses(int status) {
    server.expect(requestTo(WRITE)).andRespond(withStatus(HttpStatus.valueOf(status))
        .contentType(MediaType.APPLICATION_JSON).body(CONFIRMED));
    assertThatThrownBy(() -> service.writeProjection(List.of("jobs-live"), "job", 8, TOMBSTONE))
        .isInstanceOf(IllegalStateException.class);
  }

  @ParameterizedTest
  @ValueSource(strings = {"", "{}", "{\"_index\":\"jobs-live\",\"_id\":\"job\",\"result\":\"updated\"}",
      "{\"_index\":\"jobs-live\",\"_id\":\"other\",\"_version\":8,\"result\":\"updated\"}",
      "{\"_index\":\"jobs-live\",\"_id\":\"job\",\"_version\":9,\"result\":\"updated\"}",
      "{\"_index\":\"jobs-live\",\"_id\":\"job\",\"_version\":8.5,\"result\":\"updated\"}",
      "{\"_index\":\"jobs-live\",\"_id\":\"job\",\"_version\":8,\"result\":\"noop\"}"})
  @DisplayName("TC-ACC-005-B Missing or unrelated acknowledgements cannot complete erasure")
  void rejectsUnconfirmedWrite(String body) {
    server.expect(requestTo(WRITE)).andRespond(withSuccess(body, MediaType.APPLICATION_JSON));
    assertThatThrownBy(() -> service.writeProjection(List.of("jobs-live"), "job", 8, TOMBSTONE))
        .isInstanceOf(IllegalStateException.class);
  }

  @Test
  @DisplayName("TC-REL-007-A A different conflict mentioning a version conflict is not a replay")
  void ignoresConflictReasonText() {
    server.expect(requestTo(WRITE)).andRespond(withStatus(HttpStatus.CONFLICT)
        .contentType(MediaType.APPLICATION_JSON).body("""
            {"error":{"type":"other","reason":"version_conflict_engine_exception"},"status":409}
            """));
    assertThatThrownBy(() -> service.writeProjection(List.of("jobs-live"), "job", 8, TOMBSTONE))
        .isInstanceOf(IllegalStateException.class);
  }

  @ParameterizedTest
  @ValueSource(longs = {7, 8, 9, 2147483648L})
  @DisplayName("TC-REL-004-A Confirm the target revision after a lost search write reply")
  void externalConflictRequiresTheSameOrANewerRevision(long stored) {
    server.expect(requestTo(WRITE))
        .andRespond(withStatus(HttpStatus.CONFLICT).contentType(MediaType.APPLICATION_JSON).body(CONFLICT));
    server.expect(requestTo(TARGET + "?_source=false")).andExpect(method(HttpMethod.GET))
        .andRespond(withSuccess("""
            {"_index":"jobs-live","_id":"job","_version":%d,"found":true}
            """.formatted(stored), MediaType.APPLICATION_JSON));
    if (stored < 8) {
      assertThatThrownBy(() -> service.writeProjection(List.of("jobs-live"), "job", 8, TOMBSTONE))
          .isInstanceOf(IllegalStateException.class);
    } else {
      service.writeProjection(List.of("jobs-live"), "job", 8, TOMBSTONE);
    }
  }

  @Test void readsTheActiveAliasAndFiltersTombstones() {
    server.expect(requestTo("http://localhost:9200/_alias/jobs")).andExpect(method(HttpMethod.HEAD)).andRespond(withSuccess());
    server.expect(requestTo("http://localhost:9200/jobs/_search"))
        .andExpect(content().string(org.hamcrest.Matchers.containsString("\"active\":true")))
        .andRespond(withSuccess("""
            {"hits":{"hits":[{"_id":"98ea8082-078d-49b7-8623-b5f28678f357"}]}}
            """,MediaType.APPLICATION_JSON));
    assertThat(service.searchJobIds(new JobsSearchService.SearchCriteria(null,null,null,5)))
        .isEqualTo(new JobsSearchService.SearchResult(true,List.of("98ea8082-078d-49b7-8623-b5f28678f357")));
  }

  @ParameterizedTest
  @ValueSource(strings = {"{}", "{\"_id\":\"job\"}", "{\"_id\":\"0-0-0-0-0\"}",
      "{\"_id\":\"98ea8082-078d-49b7-8623-b5f28678f357\"}"})
  void badOrRepeatedHintsCannotDuplicateJobsOrReachTheSqlCast(String second) {
    server.expect(requestTo("http://localhost:9200/_alias/jobs")).andRespond(withSuccess());
    server.expect(requestTo("http://localhost:9200/jobs/_search"))
        .andRespond(withSuccess("""
            {"hits":{"hits":[{"_id":"98ea8082-078d-49b7-8623-b5f28678f357"},%s]}}
            """.formatted(second),MediaType.APPLICATION_JSON));
    assertThat(service.searchJobIds(new JobsSearchService.SearchCriteria(null,null,null,2)))
        .isEqualTo(new JobsSearchService.SearchResult(false,List.of()));
  }

  @ParameterizedTest
  @ValueSource(strings = {"""
      {"timed_out":true,"hits":{"hits":[]}}
      """, """
      {"_shards":{"failed":1},"hits":{"hits":[]}}
      """})
  void incompleteIndexResponsesFallBackToPostgres(String response) {
    server.expect(requestTo("http://localhost:9200/_alias/jobs")).andRespond(withSuccess());
    server.expect(requestTo("http://localhost:9200/jobs/_search"))
        .andRespond(withSuccess(response, MediaType.APPLICATION_JSON));
    assertThat(service.searchJobIds(new JobsSearchService.SearchCriteria("leak",null,null,1)))
        .isEqualTo(new JobsSearchService.SearchResult(false,List.of()));
  }

  @Test void returnsAuthorityFallbackOnServiceFailure() {
    server.expect(requestTo("http://localhost:9200/_alias/jobs")).andRespond(withStatus(HttpStatus.SERVICE_UNAVAILABLE));
    assertThat(service.searchJobIds(new JobsSearchService.SearchCriteria(null,null,null,5)).available()).isFalse();
  }
}
