package com.illamhelp.api.jobs;

import com.illamhelp.api.common.ScopedListCursor;

import static com.illamhelp.api.TestFixtures.jwt;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.*;

import com.illamhelp.api.common.ApiException;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import java.sql.ResultSet;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.dao.TransientDataAccessResourceException;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.jdbc.core.simple.JdbcClient;

class JobListPageTest {
  private final JdbcClient db = mock(JdbcClient.class);
  private final SimpleMeterRegistry metrics = new SimpleMeterRegistry();
  private final DiscoverCandidates candidates = mock(DiscoverCandidates.class);
  private final JobListsController api = new JobListsController(
      new JobLists(db, new ScopedListCursor("test-signing-key", Clock.systemUTC()), metrics, candidates, new org.springframework.mock.env.MockEnvironment(), mock(com.illamhelp.api.common.RankedWindows.class)));
  private final UUID actor = UUID.randomUUID();

  // Exercise the service's row mapping and round-trip budget independently of SQL execution.
  // JobListsHttpTest exercises the actual predicates and locks on PostgreSQL.
  private JdbcClient.StatementSpec result(ResultSet... rows) {
    var query = mock(JdbcClient.StatementSpec.class, RETURNS_SELF);
    when(query.query(any(RowMapper.class))).thenAnswer(call -> {
      RowMapper<?> mapper = call.getArgument(0);
      var values = new java.util.ArrayList<>();
      for (int i = 0; i < rows.length; i++) values.add(mapper.mapRow(rows[i], i));
      var mapped = mock(JdbcClient.MappedQuerySpec.class);
      when(mapped.list()).thenReturn(values);
      return mapped;
    });
    return query;
  }

  private ResultSet card(String status) throws Exception {
    var row = mock(ResultSet.class);
    when(row.getObject("id", UUID.class)).thenReturn(UUID.randomUUID());
    when(row.getString("status")).thenReturn(status);
    when(row.getTimestamp("created_at")).thenReturn(Timestamp.from(Instant.now()));
    return row;
  }

  @Test void extraCandidateBecomesTheNextPageWithoutAnExtraRead() throws Exception {
    var first = JobLists.card(card("posted"), "apply");
    var next = JobLists.card(card("posted"), "apply");
    when(candidates.retrieve(eq(actor),any(),any(),eq(2))).thenReturn(
        new DiscoverCandidates.Result(List.of(first,next),false), new DiscoverCandidates.Result(List.of(next),false));
    var user = jwt(actor.toString());
    var page = api.discover(user, new JobListsController.Discover(null, " Plumbing ", "Pune", 18d, 74d, 10d, 1, null, "newest"));
    assertThat(page.items()).hasSize(1);
    assertThat(page.items().get(0).id()).isEqualTo(first.id());
    assertThat(page.nextCursor()).isNotBlank();
    var last = api.discover(user, new JobListsController.Discover(null, "plumbing", "pune", 18d, 74d, 10d, 1, page.nextCursor(), "newest"));
    assertThat(last.nextCursor()).isNull();
    assertThat(last.items().get(0).id()).isEqualTo(next.id());
    verify(candidates,times(2)).retrieve(eq(actor),any(),any(),eq(2));
  }

  @Test void emptyOwnerPageSkipsCountsAndOccupiedPageBatchesThemOnce() throws Exception {
    var a = card("posted");
    var b = card("closed");
    when(a.getLong("total")).thenReturn(121L);
    var empty = result();
    var cards = result(a,b);
    var counts = result(a,b);
    when(db.sql(anyString())).thenReturn(empty,cards,counts,cards)
        .thenThrow(new TransientDataAccessResourceException("Count unavailable"));
    var user = jwt(actor.toString());
    var query = new JobListsController.Paging(null, null);
    assertThat(api.posted(user, query).items()).isEmpty();
    verify(db).sql(anyString());
    assertThat(api.posted(user, query).items()).extracting(JobLists.Posted::applicantCount).containsExactly(121L,0L);
    verify(db, times(3)).sql(anyString());
    assertThat(api.posted(user, query).items()).extracting(JobLists.Posted::applicantCount).containsOnlyNulls();
    assertThat(metrics.get("illamhelp.jobs.applicant_counts.unavailable").counter().count()).isOne();
  }

  @Test void returnsBookingActionsAndAnApplicationWhoseJobIsUnavailable() throws Exception {
    var accepted = card("accepted");
    var paid = card("payment_done");
    when(accepted.getBoolean("booking_eligible")).thenReturn(true);
    when(paid.getBoolean("booking_eligible")).thenReturn(true);
    var assigned = result(accepted, paid, card("closed"));
    var hidden = mock(ResultSet.class);
    UUID id = UUID.randomUUID();
    when(hidden.getObject("application_id", UUID.class)).thenReturn(id);
    when(hidden.getString("application_status")).thenReturn("withdrawn");
    when(hidden.getTimestamp("submitted")).thenReturn(Timestamp.from(Instant.now()));
    var applications = result(hidden);
    when(db.sql(anyString())).thenReturn(assigned, applications);
    var user = jwt(actor.toString());
    var query = new JobListsController.Paging(3, null);
    assertThat(api.assigned(user, query).items()).extracting(JobLists.Card::action)
        .containsExactly("start","payment-received","view_booking");
    var application = api.applications(user, query).items().get(0);
    assertThat(application.id()).isEqualTo(id);
    assertThat(application.job()).isNull();
    assertThat(application.status()).isEqualTo("withdrawn");
  }

  @Test void recommendedRequiresPreviewOrExplicitQualificationAndValidatesTheSort() {
    var user = jwt(actor.toString());
    var request = new JobListsController.Discover(null,null,null,null,null,null,20,null,"recommended");
    assertThatThrownBy(() -> api.discover(user,request)).isInstanceOf(ApiException.class).hasMessageContaining("Newest");
    assertThatThrownBy(() -> JobLists.Sort.parse("random")).isInstanceOf(ApiException.class);
    verifyNoInteractions(candidates,db);
  }

  @Test void invalidFiltersAndLimitsFailBeforeReadingStorage() {
    var user = jwt(actor.toString());
    assertThatThrownBy(() -> api.discover(user, new JobListsController.Discover(null, "", null, null, 0d, 10d, 25, null, null)))
        .isInstanceOf(ApiException.class);
    assertThatThrownBy(() -> api.assigned(user, new JobListsController.Paging(51, null))).isInstanceOf(ApiException.class);
    verifyNoInteractions(db);
  }
}
