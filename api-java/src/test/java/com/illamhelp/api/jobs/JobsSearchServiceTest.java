package com.illamhelp.api.jobs;

import static com.illamhelp.api.TestFixtures.properties;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.*;
import static org.springframework.test.web.client.response.MockRestResponseCreators.*;

import java.util.List;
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

  private final RestClient.Builder builder = RestClient.builder();
  private final MockRestServiceServer server = MockRestServiceServer.bindTo(builder).build();
  private final JobsSearchService service = new JobsSearchService(properties(), builder);

  @AfterEach void verifyRequests() { server.verify(); }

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
        .andRespond(withSuccess("{\"hits\":{\"hits\":[{\"_id\":\"job\"}]}}",MediaType.APPLICATION_JSON));
    assertThat(service.searchJobIds(new JobsSearchService.SearchCriteria(null,null,null,5)))
        .isEqualTo(new JobsSearchService.SearchResult(true,List.of("job")));
  }

  @Test void returnsAuthorityFallbackOnServiceFailure() {
    server.expect(requestTo("http://localhost:9200/_alias/jobs")).andRespond(withStatus(HttpStatus.SERVICE_UNAVAILABLE));
    assertThat(service.searchJobIds(new JobsSearchService.SearchCriteria(null,null,null,5)).available()).isFalse();
  }
}
