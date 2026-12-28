package com.illamhelp.api.jobs;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.within;

import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;

class DiscoverRankingTest {
  private static final Instant NOW = Instant.parse("2026-11-29T12:00:00Z");

  private DiscoverRanking.Hit hit(int id, int owner, String trade, int age, Double km, int tier, double match) {
    var card = new JobLists.Card(new UUID(0,id), "Repair", trade, "Pune", "posted", "public",
        NOW.minus(age, ChronoUnit.HOURS), "apply", null);
    return new DiscoverRanking.Hit(card, new UUID(0,owner), trade, km, tier, match);
  }

  private static DiscoverCandidates.Intent intent(String trade, String place, String... preferred) {
    return new DiscoverCandidates.Intent(trade, place, List.of(), List.of(preferred), List.of());
  }

  @Test void puneExamplesReproducePublishedScores() {
    var filters = new JobLists.Filters("", "plumbing", "Pune", 18.52, 73.86, 10d);
    var intent = intent("plumbing","pune");
    var near = DiscoverRanking.score(hit(1,1,"plumbing",12,2d,0,0),filters,intent,NOW);
    var fresh = DiscoverRanking.score(hit(2,2,"plumbing",2,8d,0,0),filters,intent,NOW);
    assertThat(near.score()).isCloseTo(0.929, within(0.0005));
    assertThat(fresh.score()).isCloseTo(0.867, within(0.0005));
    assertThat(near.reason()).isEqualTo(new JobLists.Reason("trade", null, 10.0));
    assertThat(DiscoverRanking.top(List.of(fresh,near),2)).extracting(JobLists.Card::id)
        .containsExactly(near.hit().card().id(),fresh.hit().card().id());
  }

  @Test void missingPreferencesAreRenormalizedAndNamedAreasUseNeutralProximity() {
    var hit = hit(1,1,"appliance repair",48,null,0,0);
    var blank = new JobLists.Filters("", "", "", null,null,null);
    assertThat(DiscoverRanking.score(hit,blank,intent("",""),NOW).score()).isCloseTo(0.5,within(1e-10));
    var local = new JobLists.Filters("","","Pune",null,null,null);
    var related = DiscoverRanking.score(hit,local,intent("","pune","electrical"),NOW);
    assertThat(related.score()).isCloseTo(0.5,within(1e-10));
    assertThat(related.reason()).isEqualTo(new JobLists.Reason("related", "Pune", null));
    var cold = DiscoverRanking.score(hit,local,intent("","pune","cleaning"),NOW);
    assertThat(cold.score()).isCloseTo(0.25,within(1e-10));
    assertThat(cold.reason()).isEqualTo(new JobLists.Reason(null, "Pune", null));
  }

  @Test void diversityOnlyPromotesComparableSameTierPostersAndBackfillsSparseSupply() {
    var a = new DiscoverRanking.Scored(hit(1,1,"plumbing",0,null,3,1),1,new JobLists.Reason("exact", null, null));
    var b = new DiscoverRanking.Scored(hit(2,1,"plumbing",1,null,3,1),0.99,new JobLists.Reason("exact", null, null));
    var c = new DiscoverRanking.Scored(hit(3,1,"plumbing",2,null,3,1),0.98,new JobLists.Reason("exact", null, null));
    var other = new DiscoverRanking.Scored(hit(4,2,"plumbing",3,null,3,1),0.95,new JobLists.Reason("exact", null, null));
    var distant = new DiscoverRanking.Scored(hit(5,3,"plumbing",4,null,3,1),0.80,new JobLists.Reason("exact", null, null));
    var lexical = new DiscoverRanking.Scored(hit(6,4,"plumbing",0,null,2,1),1,new JobLists.Reason("keywords", null, null));
    var fuzzy = new DiscoverRanking.Scored(hit(7,4,"plumbing",0,null,1,1),1,new JobLists.Reason("similar", null, null));
    var ordered = DiscoverRanking.top(List.of(lexical,fuzzy,c,b,a,distant,other),10);
    assertThat(ordered).extracting(card -> card.id().getLeastSignificantBits()).containsExactly(1L,2L,4L,3L,5L,6L,7L);
    assertThat(DiscoverRanking.top(List.of(c,b,a),3)).hasSize(3);
  }

  @Test void tiesUsePostingTimeThenDescendingPostgresUuidOrder() {
    var a = new DiscoverRanking.Scored(hit(1,1,"cleaning",0,null,0,0),0.8,new JobLists.Reason("posting_date", null, null));
    var b = new DiscoverRanking.Scored(hit(2,2,"cleaning",0,null,0,0),0.8,new JobLists.Reason("posting_date", null, null));
    var old = new DiscoverRanking.Scored(hit(3,3,"cleaning",1,null,0,0),0.8,new JobLists.Reason("posting_date", null, null));
    assertThat(DiscoverRanking.top(List.of(a,old,b),3)).extracting(card -> card.id().getLeastSignificantBits())
        .containsExactly(2L,1L,3L);
  }
}
