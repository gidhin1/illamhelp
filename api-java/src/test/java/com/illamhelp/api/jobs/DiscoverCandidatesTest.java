package com.illamhelp.api.jobs;

import com.illamhelp.api.common.ScopedListCursor;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

import com.illamhelp.api.common.ApiException;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import java.time.Instant;
import java.util.Collection;
import java.util.List;
import java.util.UUID;
import java.util.stream.IntStream;
import org.junit.jupiter.api.Test;
import org.springframework.dao.QueryTimeoutException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.transaction.PlatformTransactionManager;

class DiscoverCandidatesTest {
  final UUID actor=UUID.randomUUID();
  final SimpleMeterRegistry metrics=new SimpleMeterRegistry();
  final JdbcClient jdbc=mock(JdbcClient.class);
  final DiscoverCandidates service=spy(new DiscoverCandidates(jdbc,mock(PlatformTransactionManager.class),metrics,1));
  final JobLists.Filters filters=new JobLists.Filters("tap","plumber","pune",0d,0d,10d);
  final DiscoverCandidates.Intent intent=new DiscoverCandidates.Intent("plumbing","pune",List.of("tap"),List.of(),List.of("tap"));

  DiscoverCandidatesTest() {
    when(jdbc.sql(anyString())).thenReturn(mock(JdbcClient.StatementSpec.class, RETURNS_SELF));
    doReturn(intent).when(service).resolve(actor,filters);
  }

  private ScopedListCursor.Position hit(int n) {
    return new ScopedListCursor.Position(Instant.EPOCH.minusSeconds(n),new UUID(0,n));
  }

  @Test void duplicatedSourcesRefillAtDisjointKeysOnceThenFailClosedOnMassRevocation() {
    doAnswer(call -> {
      var source=call.getArgument(0,DiscoverCandidates.Source.class);
      ScopedListCursor.Position after=call.getArgument(4);
      int offset=after==null ? 0 : (int)after.id().getLeastSignificantBits();
      return IntStream.rangeClosed(offset+1,offset+source.cap).mapToObj(this::hit).toList();
    }).when(service).fetch(any(),eq(actor),eq(filters),eq(intent),any());
    doAnswer(call -> {
      Collection<UUID> ids=call.getArgument(0);
      assertThat(ids).doesNotHaveDuplicates();
      assertThat(ids.size()).isIn(150,300);
      return List.of();
    }).when(service).authorize(anyCollection(),eq(actor),eq(filters),eq(intent),any(),any(),eq(51));
    assertThatThrownBy(() -> service.retrieve(actor,filters,null,51))
        .isInstanceOfSatisfying(ApiException.class,e->assertThat(e.status()).isEqualTo(HttpStatus.SERVICE_UNAVAILABLE));
    for(var source:DiscoverCandidates.Source.values()) {
      verify(service).fetch(source,actor,filters,intent,null);
      verify(service).fetch(source,actor,filters,intent,hit(source.cap));
      assertThat(metrics.get("illamhelp.discover.source.ids").tag("source",source.name()).summary().totalAmount()).isEqualTo(2*source.cap);
    }
    assertThat(metrics.get("illamhelp.discover.authority.examined").summary().count()).isEqualTo(2);
  }

  @Test void authorityOutageNeverReturnsCandidateCards() {
    doReturn(List.of(hit(1))).when(service).fetch(any(),eq(actor),eq(filters),eq(intent),any());
    doThrow(new QueryTimeoutException("authority timeout")).when(service)
        .authorize(anyCollection(),eq(actor),eq(filters),eq(intent),any(),any(),anyInt());
    assertThatThrownBy(() -> service.retrieve(actor,filters,null,26))
        .isInstanceOfSatisfying(ApiException.class,e->assertThat(e.status().value()).isEqualTo(503));
    assertThat(metrics.get("illamhelp.discover.read_failures").tag("stage","authority").counter().count()).isOne();
  }

  @Test void refusesAnotherSearchAtCapacityAndReleasesTheSlotAfterFailure() {
    doAnswer(call -> {
      assertThatThrownBy(() -> service.retrieve(actor,filters,null,26))
          .isInstanceOfSatisfying(ApiException.class,e->assertThat(e.status().value()).isEqualTo(503));
      throw new QueryTimeoutException("intent unavailable");
    }).when(service).resolve(actor,filters);
    assertThatThrownBy(() -> service.retrieve(actor,filters,null,26)).isInstanceOf(ApiException.class);
    assertThat(metrics.get("illamhelp.discover.unavailable").tag("stage","admission").counter().count()).isOne();
    doReturn(new DiscoverCandidates.Intent("","",List.of(),List.of(),List.of())).when(service).resolve(actor,filters);
    assertThat(service.retrieve(actor,filters,null,26).cards()).isEmpty();
  }

  @Test void scopedStatementsKeepTheRadiusTheInputTermsAndThePerSourceContinuation() {
    for(var source:DiscoverCandidates.Source.values()) {
      var query=service.statement(source,actor,filters,intent,hit(4),null,null,source.cap);
      assertThat(query.sql()).doesNotContain("location_latitude", "location_longitude")
          .contains("JOIN public_areas", "area.latitude BETWEEN","discover_words @>","discover_area=:area",
          "discover_trade=:trade","job_audience_allows","< (:afterTime,:afterId)");
      assertThat(query.params()).containsEntry("afterId",hit(4).id()).containsEntry("take",source.cap);
    }
    var preference=new DiscoverCandidates.Intent("","",List.of(),List.of("plumbing"),List.of());
    assertThat(service.statement(DiscoverCandidates.Source.TRADE,actor,filters,preference,null,null,null,150).sql())
        .contains("IN (:trades)");
    assertThat(service.statement(DiscoverCandidates.Source.RECENT,actor,filters,preference,null,null,null,75).sql())
        .doesNotContain(":trades");
  }
}
