package com.illamhelp.api.jobs;

import com.illamhelp.api.common.ScopedListCursor;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import com.illamhelp.api.MemberHttpContract;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.Set;
import java.util.UUID;
import javax.sql.DataSource;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.context.transaction.AfterTransaction;
import org.springframework.test.context.transaction.TestTransaction;
import org.springframework.transaction.annotation.Transactional;

@EnabledIfEnvironmentVariable(named="PEOPLE_TEST_DB_PORT",matches="[0-9]+")
class DiscoverCandidatesHttpTest extends MemberHttpContract {
  private static final String TOKEN = "illamhelp-member-web";
  private final UUID viewer = UUID.randomUUID(), poster = UUID.randomUUID();
  @Autowired DiscoverCandidates candidates;
  @Autowired DataSource dataSource;
  @Autowired JdbcClient jdbc;

  @BeforeEach void setup() {
    member(viewer,"candidate_viewer","Viewer");
    member(poster,"candidate_poster","Poster");
    identity(viewer,TOKEN);
  }

  @AfterEach void cleanup() {
    // Spring rolls back the plan fixture, including @BeforeEach, without thousands of FK cascades.
    if (TestTransaction.isActive()) return;
    database.update("DELETE FROM users WHERE id IN (?,?)",viewer,poster);
  }

  @AfterTransaction void reclaimPlanFixture() {
    // Rollback leaves dead tuples. Reclaim them before later searches check the
    // audience of each job against what should be an empty connections table.
    database.execute("VACUUM (ANALYZE) connections, jobs, job_discover_postings, job_applications");
  }

  private JobLists.Filters filter(String q, String trade, String area) {
    return new JobLists.Filters(q,trade,area,null,null,null);
  }

  private void market() {
    database.update("""
        INSERT INTO jobs(id,seeker_user_id,title,category,description,location_text,location_label,visibility,created_at)
        SELECT md5('candidate-job-'||n)::uuid,?, CASE WHEN n%12=0 THEN 'Tap leak' ELSE 'Valve repair' END,
          CASE WHEN n%3=0 THEN 'plumber' ELSE 'carpenter' END,'sealeddescription','sealedaddress',
          CASE WHEN n%3=0 THEN 'Poona' WHEN n%23=0 THEN 'Cochin' ELSE 'Delhi' END,
          (CASE WHEN n%7=0 THEN 'connections_only' ELSE 'public' END)::job_visibility,
          timestamptz '2026-01-01' + n*interval '1 minute' FROM generate_series(1,1200) n
        """,poster);
    database.update("""
        INSERT INTO job_applications(job_id,provider_user_id,status)
        SELECT id,?,'withdrawn' FROM jobs WHERE seeker_user_id=? AND title='Tap leak'
          AND extract(hour FROM created_at AT TIME ZONE 'UTC')=5
        """,viewer,poster);
  }

  private void recall(String name, JobLists.Filters filters, String rawPredicate) {
    var expected = database.queryForList("""
        SELECT j.id FROM jobs j WHERE j.seeker_user_id=? AND j.status='posted' AND j.visibility='public'
          AND NOT EXISTS(SELECT FROM job_applications a WHERE a.job_id=j.id AND a.provider_user_id=?)
          AND
        """ + rawPredicate + " ORDER BY j.created_at DESC,j.id DESC LIMIT 100",UUID.class,poster,viewer);
    var result = candidates.retrieve(viewer,filters,null,100);
    assertThat(result.partial()).isFalse();
    assertThat(result.cards()).extracting(JobLists.Card::id).as(name).containsExactlyElementsOf(expected);
    System.out.printf("P06 recall %s %d/%d%n",name,result.cards().size(),expected.size());
  }

  @Test void comparesTheShortlistWithExhaustiveEligibleMarkets() throws Exception {
    market();
    // Plan the recall queries against the freshly loaded market.
    database.execute("ANALYZE jobs, job_discover_postings, connections, job_applications");
    recall("dense named area",filter(null,null,"पुणे"),"j.location_label='Pune'");
    recall("transliterated trade",filter(null,"plambar","Pune"),"j.category='plumber' AND j.location_label='Pune'");
    recall("Malayalam sparse area",filter(null,null,"കൊച്ചി"),"j.location_label='Kochi'");
    var common = filter("valve repair",null,null);
    recall("national multi-word",common,"j.title='Valve repair'");
    checkCommonTermPlan(common);
    recall("national rare term",filter("tap",null,null),"j.title='Tap leak'");
    recall("typo",filter(null,"plumbr",null),"j.category='plumber'");
    recall("India-wide browse",filter(null,null,null),"true");
    recall("private address",filter("sealedaddress",null,null),"false");
    recall("private description",filter("sealeddescription",null,null),"false");
  }

  // The rare "tap" case has fewer than 100 eligible posts. A common word must
  // stop early even when many more than one page of postings match the query.
  private void checkCommonTermPlan(JobLists.Filters filters) throws Exception {
    var intent = candidates.resolve(viewer, filters);
    var query = candidates.statement(DiscoverCandidates.Source.LEXICAL, viewer, filters, intent, null, null, null, 100);
    String plan = jdbc.sql("EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) " + query.sql())
        .params(query.params()).query(String.class).single();
    var report = json.readTree(plan).get(0);
    var tree = report.path("Plan");
    Set<String> indexes = new java.util.TreeSet<>();
    long examined = scanRows(tree, indexes, null);
    // Count postings separately. The access checks can add scans of other tables
    // depending on the amount of unrelated data in the integration database.
    long postings = scanRows(tree, indexes, "job_discover_postings");
    System.out.printf("Discover common term ids=%d postings=%d scan_rows=%d blocks=%d ms=%s indexes=%s%n",
        tree.path("Actual Rows").asInt(), postings, examined,
        tree.path("Shared Hit Blocks").asInt() + tree.path("Shared Read Blocks").asInt(),
        report.path("Execution Time"), indexes);
    assertThat(tree.path("Actual Rows").asInt()).isEqualTo(100);
    assertThat(indexes).contains("job_discover_postings_pkey", "jobs_pkey");
    assertThat(postings).isBetween(100L, 250L);
  }

  @Test void ambiguousPlaceRequiresQualificationAndAnEditedJobLeavesItsOldTermHead() throws Exception {
    assertThat(get(TOKEN,"/jobs/discover?area=Aurangabad").statusCode()).isEqualTo(400);
    database.update("""
        INSERT INTO jobs(seeker_user_id,title,category,description,location_text,location_label)
        VALUES (?,'hinges','Carpentry','Work','private','Aurangabad, Bihar')
        """,poster);
    String area = URLEncoder.encode("Aurangabad, Bihar",StandardCharsets.UTF_8);
    String path = "/jobs/discover?area="+area+"&q=";
    assertThat(json.readTree(get(TOKEN,path+"hinges").body()).path("items").size()).isOne();
    database.update("UPDATE jobs SET title='latches' WHERE seeker_user_id=?",poster);
    assertThat(json.readTree(get(TOKEN,path+"hinges").body()).path("items").size()).isZero();
    assertThat(json.readTree(get(TOKEN,path+"latches").body()).path("items").size()).isOne();
    database.update("UPDATE jobs SET status='closed' WHERE seeker_user_id=?",poster);
    assertThat(database.queryForObject("SELECT count(*) FROM job_discover_postings WHERE job_id IN (SELECT id FROM jobs WHERE seeker_user_id=?)",Long.class,poster)).isZero();
  }

  @Test void tradeAliasesMatchPublicTitleIndependentlyOfThePostedCategory() {
    database.update("""
        INSERT INTO jobs(seeker_user_id,title,category,description,location_text,location_label)
        VALUES (?,'Plumber needed','Maintenance','Repair','private','Kochi')
        """,poster);
    for (var query : new String[]{"plumber needed","പ്ലംബർ needed","plumbr needed"}) {
      assertThat(candidates.retrieve(viewer,filter(query,null,null),null,26).cards())
          .extracting(JobLists.Card::title).containsExactly("Plumber needed");
    }
    assertThat(candidates.retrieve(viewer,filter(null,"plumber",null),null,26).cards()).isEmpty();
  }

  @Test void publicRadiusCrossesDistrictsAndIgnoresPrivateLocations() {
    database.update("""
        INSERT INTO jobs(seeker_user_id,title,category,description,location_text,location_label,
          location_latitude,location_longitude)
        VALUES (?,'Nearby in A','plumber','repair','private','Kochi',0,0),
               (?,'Nearby in B','plumber','repair','private','Kottayam',NULL,NULL),
               (?,'Far in C','plumber','repair','private','Pune',9.93,76.27),
               (?,'Unknown','plumber','repair','Kochi','Kochi, 12 Private Lane',9.93,76.27)
        """,poster,poster,poster,poster);
    var around = new JobLists.Filters(null,"plumber",null,9.93,76.27,60d);
    assertThat(candidates.retrieve(viewer,around,null,26).cards()).extracting(JobLists.Card::title)
        .containsExactlyInAnyOrder("Nearby in A","Nearby in B");
    assertThat(candidates.retrieve(viewer,filter(null,"plumber","Kottayam"),null,26).cards())
        .extracting(JobLists.Card::title).containsExactly("Nearby in B");
    assertThat(candidates.retrieve(viewer,filter("lane",null,null),null,26).cards()).isEmpty();
    assertThat(candidates.retrieve(viewer,filter(null,"plumber",null),null,26).cards()).hasSize(4);
  }

  @Transactional
  @Test void radiusTradeSourceKeepsFiftyPerBandIncludingTheOuterBoundary() {
    database.update("""
        WITH areas AS (
          INSERT INTO public_areas(canonical,label,latitude,longitude)
          SELECT lower(band), band, 18.52 + degrees(km / 6371.0), 73.86
          FROM (VALUES ('Near', 0.1), ('Middle', 0.5), ('At limit', 1.0)) AS positions(band,km)
          RETURNING canonical
        ) INSERT INTO discover_aliases SELECT 'area', canonical, canonical FROM areas
        """);
    database.update("""
        INSERT INTO jobs(seeker_user_id,title,category,description,location_text,location_label)
        SELECT ?, label, 'plumber', 'repair', 'private', label
        FROM public_areas CROSS JOIN generate_series(1,51) WHERE label IN ('Near','Middle','At limit')
        """, poster);
    var filters = new JobLists.Filters(null, "plumber", null, 18.52, 73.86, 1d);
    var intent = candidates.resolve(viewer, filters);
    var ids = candidates.fetch(DiscoverCandidates.Source.TRADE, viewer, filters, intent, null)
        .stream().map(ScopedListCursor.Position::id).toList();
    assertThat(ids).hasSize(150).doesNotHaveDuplicates();
    var cards = candidates.authorize(ids, viewer, filters, intent, null, null, 150);
    for (String band : new String[]{"Near", "Middle", "At limit"}) {
      assertThat(cards).filteredOn(card -> card.title().equals(band)).hasSize(50);
    }
  }

  @Test void finalBatchRemovesJobsChangedAfterRetrieval() {
    market();
    var filters=filter("tap",null,"Pune");
    var intent=candidates.resolve(viewer,filters);
    var ids=candidates.fetch(DiscoverCandidates.Source.LEXICAL,viewer,filters,intent,null)
        .stream().map(ScopedListCursor.Position::id).toList();
    assertThat(ids.size()).isGreaterThan(4);
    database.update("UPDATE jobs SET status='closed' WHERE id=?",ids.get(0));
    database.update("UPDATE jobs SET location_label='Delhi' WHERE id=?",ids.get(1));
    database.update("UPDATE jobs SET visibility='connections_only' WHERE id=?",ids.get(2));
    database.update("INSERT INTO job_applications(job_id,provider_user_id,status) VALUES (?,?,'rejected')",ids.get(3),viewer);
    assertThat(candidates.authorize(ids,viewer,filters,intent,null,null,100)).extracting(JobLists.Card::id)
        .containsExactlyElementsOf(ids.subList(4,ids.size()));
    database.update("""
        INSERT INTO connections(user_a_id,user_b_id,requested_by_user_id,status,decided_at)
        VALUES(least(?::uuid,?::uuid),greatest(?::uuid,?::uuid),?,'blocked',now())
        """,poster,viewer,poster,viewer,viewer);
    assertThat(candidates.authorize(ids,viewer,filters,intent,null,null,100)).isEmpty();
  }

  @Test void staleRankedHitsStillSignalLossAndNeverExposeRevokedJobs() {
    var ranked = new JobLists.Filters(null,null,null,null,null,null,JobLists.Sort.recommended);
    var intent = candidates.resolve(viewer, ranked);
    var simulated = org.mockito.Mockito.spy(candidates);
    var ids = java.util.stream.IntStream.range(0, 150)
        .mapToObj(n -> new ScopedListCursor.Position(java.time.Instant.EPOCH.minusSeconds(n), UUID.randomUUID()))
        .toList();
    var recent = DiscoverCandidates.Source.RECENT;
    org.mockito.Mockito.doReturn(ids.subList(0,75)).when(simulated).fetch(recent, viewer, ranked, intent, null);
    org.mockito.Mockito.doReturn(ids.subList(75,150)).when(simulated).fetch(recent, viewer, ranked, intent, ids.get(74));
    database.update("""
        INSERT INTO jobs(id,seeker_user_id,title,category,description,location_text,location_label)
        VALUES (?,?,'Repair','plumbing','Fix leak','Pune','Pune')
        """, ids.getFirst().id(), poster);
    var result = simulated.retrieve(viewer, ranked, null, 200);
    assertThat(result.partial()).isTrue();
    assertThat(result.cards()).extracting(JobLists.Card::id).containsExactly(ids.getFirst().id());
    database.update("UPDATE jobs SET status='closed' WHERE id=?", ids.getFirst().id());
    org.assertj.core.api.Assertions.assertThatThrownBy(() -> simulated.retrieve(viewer, ranked, null, 200))
        .isInstanceOfSatisfying(com.illamhelp.api.common.ApiException.class,
            error -> assertThat(error.status().value()).isEqualTo(503));
  }

  @Test void slowLexicalSourceReturnsOnlyVerifiedCardsOrARetryableFailure() throws Exception {
    market();
    try (var connection=dataSource.getConnection(); var lock=connection.createStatement()) {
      connection.setAutoCommit(false);
      lock.execute("LOCK TABLE job_discover_postings IN ACCESS EXCLUSIVE MODE");
      try {
        var response=get(TOKEN,"/jobs/discover?q=tap&area=pune");
        assertThat(response.statusCode()).as(response.body()).isEqualTo(200);
        var page=json.readTree(response.body());
        assertThat(page.path("partial").asBoolean()).isTrue();
        assertThat(page.path("nextCursor").isNull()).isTrue();
        assertThat(page.path("items").size()).isPositive();
        assertThat(get(TOKEN,"/jobs/discover?q=tap").statusCode()).isEqualTo(503);
      } finally {
        connection.rollback();
      }
    }
    assertThat(json.readTree(get(TOKEN,"/jobs/discover?q=tap").body()).path("partial").asBoolean()).isFalse();
  }

  // This test runs entirely on the test thread. HTTP tests need committed fixtures.
  @Transactional
  @Test void sourcePlansOnAHighDegreeGraph() throws Exception {
    market();
    // Preserve the 2,048-neighbor fixture under the API's per-statement timeout.
    for (int start = 1; start <= 2048; start += 256) {
      database.update("""
          WITH neighbors AS (
            INSERT INTO users(id,username,role)
            SELECT md5('candidate-neighbor-'||n)::uuid,'candidate-neighbor-'||n,'both' FROM generate_series(?,?) n
            RETURNING id
          )
          INSERT INTO connections(user_a_id,user_b_id,requested_by_user_id,status,decided_at)
          SELECT least(id,?::uuid),greatest(id,?::uuid),?,'accepted',timestamptz '2026-01-01'
          FROM neighbors
          """, start, start + 255, viewer, viewer, viewer);
    }
    database.update("""
        INSERT INTO connections(user_a_id,user_b_id,requested_by_user_id,status,decided_at)
        VALUES(least(?::uuid,?::uuid),greatest(?::uuid,?::uuid),?,'accepted','2026-02-01')
        """,poster,viewer,poster,viewer,viewer);
    database.execute("ANALYZE jobs"); database.execute("ANALYZE connections"); database.execute("ANALYZE job_discover_postings");
    for (var source: DiscoverCandidates.Source.values()) {
      var filters = switch(source) {
        case TRADE -> filter(null,"plumber","Pune");
        case LEXICAL -> filter("tap",null,null);
        case RECENT -> filter(null,null,"Kochi");
        case CONNECTION -> filter(null,null,null);
      };
      var intent = candidates.resolve(viewer,filters);
      var query = candidates.statement(source,viewer,filters,intent,null,null,null,source.cap);
      var planText = jdbc.sql("EXPLAIN (ANALYZE,BUFFERS,FORMAT JSON) "+query.sql()).params(query.params()).query(String.class).single();
      var report = json.readTree(planText).get(0);
      var tree = report.path("Plan");
      Set<String> indexes = new java.util.TreeSet<>();
      long examined = scanRows(tree, indexes, null);
      var hits=candidates.fetch(source,viewer,filters,intent,null);
      assertThat(hits.size()).isPositive().isLessThanOrEqualTo(source.cap);
      System.out.printf("P06 plan %s ids=%d scan_rows=%d blocks=%d ms=%s indexes=%s%n",source,hits.size(),
          examined,tree.path("Shared Hit Blocks").asInt()+tree.path("Shared Read Blocks").asInt(),
          report.path("Execution Time"),indexes);
      if (source==DiscoverCandidates.Source.CONNECTION) {
        assertThat(hits).hasSize(3);
        assertThat(indexes).contains("idx_discover_neighbors_a","idx_discover_neighbors_b");
        assertThat(examined).isLessThan(500);
      }
    }
  }

  // EXPLAIN per-node counters are per-loop rounded averages. Count scan nodes only.
  private long scanRows(JsonNode node, Set<String> indexes, String relation) {
    if (node.has("Index Name")) indexes.add(node.path("Index Name").asText());
    long rows = 0;
    if (node.path("Node Type").asText().endsWith("Scan") && node.has("Relation Name")
        && (relation == null || relation.equals(node.path("Relation Name").asText()))) {
      rows = node.path("Actual Loops").asLong() * (node.path("Actual Rows").asLong() +
          node.path("Rows Removed by Filter").asLong() + node.path("Rows Removed by Index Recheck").asLong());
    }
    for (var child:node.path("Plans")) rows+=scanRows(child, indexes, relation);
    return rows;
  }
}
