package com.illamhelp.api.common;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doReturn;
import static org.mockito.Mockito.verify;

import com.fasterxml.jackson.databind.JsonNode;
import com.illamhelp.api.MemberHttpContract;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.mockito.ArgumentCaptor;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;

@EnabledIfEnvironmentVariable(named="PEOPLE_TEST_DB_PORT", matches="[0-9]+")
@TestPropertySource(properties="illamhelp.discover.recommended-enabled=true")
class RankedPagingHttpTest extends MemberHttpContract {
  private static final String WEB = "illamhelp-member-web", PHONE = "illamhelp-member-ios";
  private static final String JOB_FILTER = "&category=paging-trade&q=repair";
  private static final String JOBS = "/jobs/discover?sort=recommended" + JOB_FILTER;
  private static final String NEWEST = "/jobs/discover?sort=newest" + JOB_FILTER;
  private static final String WORKERS = "/people/workers?q=plumbing&area=Pune";
  private static final String MEMBERS = "/people/members?q=Priya&area=Pune";
  private final Map<String,UUID> members = new LinkedHashMap<>();
  private final Map<UUID,UUID> posters = new LinkedHashMap<>();
  private UUID viewer, other;
  @MockitoSpyBean private ScopedListCursor codec;
  @MockitoSpyBean private RankedWindows windows;
  @Autowired private StringRedisTemplate redis;

  @BeforeEach void setup() {
    viewer = seed("viewer", "Viewer");
    other = seed("other", "Other");
    identity(viewer, WEB);
    identity(other, PHONE);
    for (int i=0; i<9; i++) {
      var id = seed("worker_" + i, "Priya");
      database.update("UPDATE profiles SET city='Pune',service_categories=ARRAY['plumber'] WHERE user_id=?", id);
      job(id,i+1);
    }
  }

  UUID seed(String suffix, String name) {
    String handle = "p09_" + suffix;
    UUID id = UUID.randomUUID();
    members.put(handle,id);
    member(id,handle,name);
    return id;
  }

  UUID job(UUID poster, int hours) {
    UUID id = UUID.randomUUID();
    posters.put(id,poster);
    database.update("""
        INSERT INTO jobs(id,seeker_user_id,title,category,description,location_text,location_label,created_at)
        VALUES(?,?,?,'paging-trade','Repair','Private street','Pune',now()-? * interval '1 hour')
        """,id,poster,"Repair "+hours,hours);
    return id;
  }

  @AfterEach void cleanup() {
    for (UUID id : posters.keySet()) database.update("DELETE FROM jobs WHERE id=?",id);
    for (UUID id : members.values()) {
      database.update("DELETE FROM account_deletions WHERE user_id=?",id);
      database.update("DELETE FROM users WHERE id=?",id);
    }
  }

  private JsonNode page(String path) throws Exception {
    var response = get(WEB,path);
    assertThat(response.statusCode()).as(response.body()).isEqualTo(200);
    assertThat(response.headers().firstValue("cache-control").orElse("")).contains("no-store");
    return json.readTree(response.body());
  }

  private void restart(String viewerToken, String path) throws Exception {
    var denied = get(viewerToken,path);
    assertThat(denied.statusCode()).isEqualTo(400);
    assertThat(json.readTree(denied.body()).path("code").asText()).isEqualTo("PAGE_RESTART_REQUIRED");
    assertThat(denied.body()).doesNotContain("Private street","p09_worker","items");
  }

  private void block(UUID member) {
    database.update("""
        INSERT INTO connections(user_a_id,user_b_id,requested_by_user_id,status,decided_at)
        VALUES(least(?::uuid,?::uuid),greatest(?::uuid,?::uuid),?,'blocked',now())
        """,viewer,member,viewer,member,member);
  }

  private List<String> traverse(String path, JsonNode first, String field) throws Exception {
    var result = new ArrayList<>(first.path("items").findValuesAsText(field));
    var current = first;
    for (int pages=0; !current.get("nextCursor").isNull(); pages++) {
      assertThat(pages).isLessThan(20);
      current = page(path + "&limit=2&cursor=" + current.get("nextCursor").asText());
      assertThat(current.get("asOf")).isEqualTo(first.get("asOf"));
      result.addAll(current.path("items").findValuesAsText(field));
    }
    assertThat(result).doesNotHaveDuplicates();
    return result;
  }

  @Test void discoverKeepsOrderAndRefillsRevokedJobsFromTheOriginalWindow() throws Exception {
    var expected = new ArrayList<>(page(JOBS).path("items").findValuesAsText("id"));
    var first = page(JOBS+"&limit=2");
    String chronological = NEWEST;
    var newest = page(chronological+"&limit=2");
    UUID assigned = UUID.fromString(expected.get(2)), app = UUID.randomUUID();
    database.update("INSERT INTO job_applications(id,job_id,provider_user_id,status) VALUES(?,?,?,'accepted')",app,assigned,other);
    database.update("UPDATE jobs SET status='accepted',assigned_provider_user_id=?,accepted_application_id=? WHERE id=?",other,app,assigned);
    database.update("UPDATE jobs SET visibility='connections_only' WHERE id=?",UUID.fromString(expected.get(3)));
    block(posters.get(UUID.fromString(expected.get(4))));
    UUID newJob = job(other,0);

    var survivors = new ArrayList<>(expected);
    survivors.subList(2,5).clear();
    assertThat(traverse(chronological,newest,"id")).containsExactlyElementsOf(survivors);
    UUID reranked = UUID.fromString(expected.getLast());
    // An exact title now beats lexical matches. A refresh picks it up; the existing window keeps its slot.
    database.update("UPDATE jobs SET title='Repair' WHERE id=?",reranked);
    assertThat(traverse(JOBS,first,"id")).containsExactlyElementsOf(survivors);
    var fresh = page(JOBS);
    assertThat(fresh.path("items").findValuesAsText("id")).startsWith(reranked.toString(),newJob.toString());
    assertThat(fresh.path("items").findValuesAsText("title")).contains("Repair");
  }

  @ParameterizedTest @ValueSource(strings={WORKERS,MEMBERS})
  void peopleKeepsTheSurvivorsInOrderAndRechecksEveryAction(String path) throws Exception {
    var expected = new ArrayList<>(page(path).path("items").findValuesAsText("userId"));
    var first = page(path+"&limit=2");
    block(members.get(expected.get(2)));
    UUID deleted = members.get(expected.get(3));
    database.update("INSERT INTO account_deletions(subject_hash,user_id) VALUES(encode(digest(?::text,'sha256'),'hex'),?)",deleted,deleted);
    database.update("UPDATE profiles SET city='Mumbai' WHERE user_id=?", members.get(expected.get(4)));
    UUID invited = members.get(expected.get(5));
    database.update("""
        INSERT INTO connections(user_a_id,user_b_id,requested_by_user_id)
        VALUES(least(?::uuid,?::uuid),greatest(?::uuid,?::uuid),?)
        """,viewer,invited,viewer,invited,invited);
    database.update("UPDATE profiles SET service_categories=ARRAY['plumbing'] WHERE user_id=?",members.get(expected.getLast()));
    UUID newcomer = seed("newcomer", "Priya");
    database.update("UPDATE profiles SET city='Pune',service_categories=ARRAY['plumbing'] WHERE user_id=?",newcomer);
    if (path.equals(MEMBERS)) {
      var next = page(path+"&limit=2&cursor="+first.get("nextCursor").asText());
      assertThat(next.at("/items/0/userId").asText()).isEqualTo(expected.get(5));
      assertThat(next.at("/items/0/action").asText()).isEqualTo("respond");
    }
    expected.subList(2,path.equals(WORKERS) ? 6 : 5).clear();
    assertThat(traverse(path,first,"userId")).containsExactlyElementsOf(expected);
    assertThat(page(path).path("items").findValuesAsText("userId")).contains("p09_newcomer");
  }

  @ParameterizedTest @ValueSource(strings={JOBS,NEWEST,WORKERS,MEMBERS})
  void cursorIsBoundToActorAndFiltersAndExpiresAtOriginalDeadline(String path) throws Exception {
    Instant opened = Instant.now().truncatedTo(java.time.temporal.ChronoUnit.SECONDS);
    doReturn(opened).when(codec).now();
    String cursor = page(path+"&limit=1").get("nextCursor").asText();
    restart(PHONE,path+"&limit=1&cursor="+cursor);
    String changed = path.startsWith("/jobs/") ? path+"&area=Delhi" : path.replace("Pune","Delhi");
    restart(WEB,changed+"&cursor="+cursor);
    doReturn(opened.plusSeconds(599)).when(codec).now();
    var next = page(path+"&limit=1&cursor="+cursor);
    assertThat(next.path("nextCursor").isTextual()).isTrue();
    doReturn(opened.plusSeconds(600)).when(codec).now();
    restart(WEB,path+"&cursor="+next.path("nextCursor").asText());
    assertThat(page(path+"&limit=1").path("items")).hasSize(1);
  }

  @Test void evictionRequiresRestartWithoutReplayingDiscoveryOrReturningStaleCards() throws Exception {
    var first = page(WORKERS+"&limit=1");
    var id = ArgumentCaptor.forClass(UUID.class);
    verify(windows).save(id.capture(),any(),any());
    assertThat(redis.delete("illamhelp:ranked:"+id.getValue())).isTrue();
    restart(WEB,WORKERS+"&cursor="+first.path("nextCursor").asText());
    assertThat(page(WORKERS+"&limit=1").path("items")).hasSize(1);
  }
}
