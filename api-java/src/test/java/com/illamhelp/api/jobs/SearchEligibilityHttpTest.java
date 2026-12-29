package com.illamhelp.api.jobs;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.illamhelp.api.MemberHttpContract;
import com.illamhelp.api.TestFixtures;
import com.illamhelp.api.audit.AuditService;
import com.illamhelp.api.config.AppProperties;
import com.illamhelp.api.notifications.NotificationService;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.web.client.RestClient;

// Exercise the same jobs and actor through real OpenSearch and authoritative PostgreSQL.
@EnabledIfEnvironmentVariable(named="PEOPLE_TEST_DB_PORT", matches="[0-9]+")
@EnabledIfEnvironmentVariable(named="P13_SEARCH_URL", matches="http://127[.]0[.]0[.]1:[0-9]+")
class SearchEligibilityHttpTest extends MemberHttpContract {
  @Autowired JobRepository jobs;
  private final UUID poster = UUID.randomUUID(), other = UUID.randomUUID(), viewer = UUID.randomUUID();
  private final String index = "search-eligibility-" + UUID.randomUUID();
  private final String origin = System.getenv("P13_SEARCH_URL");
  private final RestClient http = RestClient.create();
  private JobsSearchService indexSearch;
  private JobSearchProjection projection;

  @BeforeEach void setup() {
    member(poster, "eligible_poster", "Poster");
    member(other, "other_poster", "Other");
    member(viewer, "eligible_viewer", "Viewer");
    var props = mock(AppProperties.class);
    when(props.openSearchEnabled()).thenReturn(true);
    when(props.openSearchUrl()).thenReturn(origin);
    when(props.openSearchIndexJobs()).thenReturn(index);
    indexSearch = new JobsSearchService(props, RestClient.builder());
    projection = new JobSearchProjection(JdbcClient.create(database), indexSearch);
  }

  @AfterEach void cleanUp() {
    database.update("DELETE FROM users WHERE id IN (?,?,?)", viewer, other, poster);
  }

  private UUID post(UUID owner, String category, int hoursOld) {
    UUID id = UUID.randomUUID();
    database.update("""
        INSERT INTO jobs(id,seeker_user_id,title,category,description,location_text,location_label,created_at)
        VALUES (?,?,'Fix leak',?,'Pipe', 'Private address','Pune', now() - ? * interval '1 hour')
        """, id, owner, category, hoursOld);
    projection.refresh(id);
    return id;
  }

  private void expectSame(String keyword, String category, int limit, UUID... expected) {
    var query = new JobsService.SearchJobsRequest(keyword,category,null,0.0,null,"public",null,null,null,limit);
    var postgres = mock(JobsSearchService.class);
    when(postgres.usePostgresRanking()).thenReturn(true);
    for (var provider : List.of(indexSearch, postgres)) {
      var service = new JobsService(jobs, mock(AuditService.class), mock(NotificationService.class),
          provider, TestFixtures.properties());
      assertThat(service.search(viewer.toString(),query)).extracting(JobsService.JobRecord::id)
          .containsExactlyElementsOf(java.util.Arrays.stream(expected).map(UUID::toString).toList());
    }
  }

  @DisplayName("TC-DSC-011-A Recheck visibility before the limit, even when the first result is excluded")
  @ParameterizedTest @ValueSource(strings={"blocked","rejected","withdrawn","cancelled"})
  void excludedFirstHit(String reason) {
    UUID top = post(other, "plumbing", 1);
    UUID visible = post(poster, "plumbing", 2);
    UUID older = post(poster, "plumbing", 3);
    http.post().uri(origin+"/"+index+"/_refresh").retrieve().toBodilessEntity();
    assertThat(indexSearch.searchJobIds(new JobsSearchService.SearchCriteria(null,null,null,1)))
        .isEqualTo(new JobsSearchService.SearchResult(true,List.of(top.toString())));
    assertThat(indexSearch.searchJobIds(new JobsSearchService.SearchCriteria("leak",null,null,1)))
        .isEqualTo(new JobsSearchService.SearchResult(true,List.of(top.toString())));
    if ("blocked".equals(reason)) {
      database.update("""
          INSERT INTO connections(user_a_id,user_b_id,requested_by_user_id,status,blocked_by_user_id,decided_at)
          VALUES (least(?,?),greatest(?,?),?,'blocked',?,now())
          """, other, viewer, other, viewer, other, other);
    } else {
      database.update("INSERT INTO job_applications(job_id,provider_user_id,status) VALUES (?,?,?::application_status)",
          top, viewer, reason);
    }
    expectSame(null, null, 1, visible);
    expectSame(null, null, 2, visible, older);
    expectSame(null, "plumbing", 1, visible);
    expectSame("leak", null, 1, visible);
    expectSame("leak", "plumb", 2, visible, older);
  }

  @DisplayName("TC-DSC-012-A A complete but stale hint page cannot hide a newer job or break a date tie")
  @Test void laggingProjection() {
    UUID indexed = post(poster, "plumbing", 1);
    http.post().uri(origin+"/"+index+"/_refresh").retrieve().toBodilessEntity();
    UUID newJob = UUID.randomUUID();
    database.update("""
        INSERT INTO jobs(id,seeker_user_id,title,category,description,location_text,location_label)
        VALUES (?,?,'Fix leak','plumbing','Pipe','Private address','Pune')
        """, newJob, poster);
    assertThat(indexSearch.searchJobIds(new JobsSearchService.SearchCriteria(null,null,null,1)))
        .isEqualTo(new JobsSearchService.SearchResult(true,List.of(indexed.toString())));
    expectSame(null, null, 1, newJob);
    database.update("UPDATE jobs SET created_at=now() WHERE seeker_user_id=?", poster);
    boolean indexedFirst = indexed.toString().compareTo(newJob.toString()) > 0;
    expectSame(null, null, 2, indexedFirst ? indexed : newJob, indexedFirst ? newJob : indexed);
    expectSame(null, null, 1, indexedFirst ? indexed : newJob);
  }

  @DisplayName("TC-DSC-012-A An exact category hint cannot suppress newer partial matches")
  @Test void partialCategory() {
    UUID newer = post(poster, "plumbing repair", 1);
    UUID exact = post(poster, "plumbing", 2);
    http.post().uri(origin+"/"+index+"/_refresh").retrieve().toBodilessEntity();
    assertThat(indexSearch.searchJobIds(new JobsSearchService.SearchCriteria(null,"plumbing",null,1)))
        .isEqualTo(new JobsSearchService.SearchResult(true,List.of(exact.toString())));
    expectSame(null, "plumbing", 1, newer);
    expectSame(null, "plumb", 2, newer, exact);
  }
}
