package com.illamhelp.api;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.when;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.illamhelp.api.auth.MemberOnboarding;
import java.net.http.HttpResponse;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.jwt.JwtDecoder;

@EnabledIfEnvironmentVariable(named = "PEOPLE_TEST_DB_PORT", matches = "[0-9]+")
class StaffSafetyHttpTest extends MemberHttpContract {
  private static final String ACCESS = "/admin/oversight/review-access";
  private static final String CASES = "/admin/oversight/safety";
  private static final String ROUTING = CASES + "?queue=assignment";
  private static final String MINE = CASES + "?queue=mine";
  private static final String REPORTS = "/safety/reports";
  private static final String WEB = "illamhelp-member-web", IOS = "illamhelp-member-ios", ANDROID = "illamhelp-member-android";
  private static final String NOTE = "Private synthetic safety note";
  private final UUID reporter = UUID.randomUUID(), subject = UUID.randomUUID();
  private final UUID lead = UUID.randomUUID(), first = UUID.randomUUID(), second = UUID.randomUUID();
  private final String prefix = "safe" + reporter.toString().substring(0, 8);
  private final String handle = prefix + "subject";
  @Autowired JwtDecoder decoder;

  @BeforeEach void setup() {
    member(reporter, prefix + "reporter", "Reporter");
    member(subject, handle, "Subject");
    identity(reporter, WEB);
    identity(reporter, IOS);
    identity(subject, ANDROID);
    staff(lead, "lead", "admin", "safety_lead");
    staff(first, "first", "support", "safety");
    staff(second, "second", "admin", "safety");
  }

  private void staff(UUID id, String token, String role, String duty) {
    database.update("INSERT INTO users(id,username,role) VALUES (?,?,cast(? AS user_role))", id, prefix + token, role);
    grantReview(id, duty);
    var jwt = Jwt.withTokenValue(token).header("alg", "test").subject(id.toString())
        .claim("email", "verified@example.test").claim("email_verified", true)
        .claim("typ", "Bearer").claim("azp", MemberOnboarding.STAFF_CLIENT).audience(List.of("illamhelp-api"))
        .claim("resource_access", Map.of("illamhelp-api", Map.of("roles", List.of(role)))).build();
    when(decoder.decode(token)).thenReturn(jwt);
  }

  @AfterEach void cleanup() {
    database.update("DELETE FROM audit_events WHERE actor_user_id IN (?,?,?,?,?)", lead, first, second, reporter, subject);
    database.update("DELETE FROM users WHERE id=?", reporter);
    database.update("DELETE FROM users WHERE id IN (?,?,?,?)", lead, first, second, subject);
  }

  private JsonNode read(String token, String path) throws Exception {
    var result = get(token, path);
    assertThat(result.statusCode()).as(result.body()).isEqualTo(200);
    if (path.startsWith(CASES)) {
      assertThat(result.headers().firstValue("Cache-Control").orElseThrow()).contains("no-store");
      assertThat(result.body()).doesNotContain(handle, NOTE, reporter.toString(), prefix + "reporter");
    }
    return json.readTree(result.body());
  }

  private String reportBody(String reason) throws Exception {
    return json.writeValueAsString(Map.of("subjectType", "member", "subjectId", handle, "reason", reason, "details", NOTE));
  }

  private String submit(String body, String key) throws Exception {
    var response = send(WEB, REPORTS, body, key);
    assertThat(response.statusCode()).as(response.body()).isEqualTo(201);
    var receipt = json.readTree(response.body());
    assertThat(receipt.size()).isEqualTo(3);
    assertThat(receipt.get("status").asText()).isEqualTo("received");
    Instant.parse(receipt.get("createdAt").asText());
    return UUID.fromString(receipt.get("id").asText()).toString();
  }

  private void receipt(String id, String status) throws Exception {
    var detail = read(IOS, REPORTS + "/" + id);
    assertThat(detail.size()).isEqualTo(3);
    assertThat(detail.get("id").asText()).isEqualTo(id);
    assertThat(detail.get("status").asText()).isEqualTo(status);
    Instant.parse(detail.get("createdAt").asText());
    var history = read(WEB, REPORTS);
    var expected = json.createObjectNode().putNull("nextCursor");
    expected.putArray("items").add(detail);
    assertThat(history).isEqualTo(expected);
    assertThat(get(ANDROID, REPORTS + "/" + id).statusCode()).isEqualTo(404);
    assertThat(read(ANDROID, REPORTS).path("items")).isEmpty();
  }

  private String revision(String id, String status, String assignee) throws Exception {
    for (var item : read("lead", ROUTING).get("items")) {
      if (!item.get("id").asText().equals(id)) continue;
      assertThat(item.size()).isEqualTo(7);
      Instant.parse(item.get("createdAt").asText());
      assertThat(item.get("status").asText()).isEqualTo(status);
      if (assignee == null) {
        assertThat(item.get("assignee").isNull()).isTrue();
      } else {
        assertThat(item.get("assignee").asText()).isEqualTo(prefix + assignee);
        var mine = read(assignee, MINE).get("items");
        assertThat(mine.size()).isOne();
        assertThat(mine.get(0)).isEqualTo(((ObjectNode) item).putNull("assignee"));
      }
      return UUID.fromString(item.get("revision").asText()).toString();
    }
    throw new AssertionError("New report missing from the assignment queue");
  }

  private HttpResponse<String> assign(String id, String revision, String token) throws Exception {
    return send("lead", CASES + "/" + id + "/assign",
        json.writeValueAsString(Map.of("responder", prefix + token, "revision", revision)), null);
  }

  private String route(String id, String revision, String token, String status) throws Exception {
    var response = assign(id, revision, token);
    assertThat(response.statusCode()).as(response.body()).isEqualTo(204);
    assertThat(response.body()).isEmpty();
    String current = revision(id, status, token);
    assertThat(current).isNotEqualTo(revision);
    return current;
  }

  private HttpResponse<String> open(String token, String id, String revision) throws Exception {
    return send(token, CASES + "/" + id + "/open", json.writeValueAsString(Map.of("revision", revision)), null);
  }

  private void inspect(String token, String id, String revision, String reference, String details) throws Exception {
    var response = open(token, id, revision);
    assertThat(response.statusCode()).as(response.body()).isEqualTo(200);
    assertThat(response.headers().firstValue("Cache-Control").orElseThrow()).contains("no-store");
    assertThat(json.readTree(response.body())).isEqualTo(json.createObjectNode().put("subjectId", reference).put("details", details));
  }

  private int decide(String token, String id, String revision, String decision) throws Exception {
    var response = send(token, CASES + "/" + id + "/decide",
        json.writeValueAsString(Map.of("revision", revision, "decision", decision)), null);
    assertThat(response.body()).doesNotContain(handle, NOTE, reporter.toString());
    if (response.statusCode() == 204) assertThat(response.body()).isEmpty();
    return response.statusCode();
  }

  private List<String> events(String id) {
    return database.queryForList("SELECT event_type FROM audit_events WHERE metadata->>'caseId'=?", String.class, id);
  }

  @Test
  @DisplayName("TC-HLP-004-A A blocked member cannot discover the report during triage, escalation or closure")
  void confidentialHandover() throws Exception {
    assertThat(send(WEB, "/people/block", json.writeValueAsString(Map.of("targetUserId", handle))).statusCode()).isEqualTo(200);
    String body = reportBody("threat"), key = newCommandKey();
    String id = submit(body, key);
    receipt(id, "received");
    String original = revision(id, "received", null);
    String assigned = route(id, original, "first", "in_review");
    receipt(id, "in_review");
    assertThat(read("second", MINE).get("items")).isEmpty();
    assertThat(decide("first", id, assigned, "resolved")).isEqualTo(409);
    assertThat(open("second", id, assigned).statusCode()).isEqualTo(409);
    inspect("first", id, assigned, handle, NOTE);
    assertThat(decide("second", id, assigned, "resolved")).isEqualTo(409);
    assertThat(decide("first", id, assigned, "escalate")).isEqualTo(204);
    receipt(id, "escalated");
    String escalated = revision(id, "escalated", null);
    assertThat(escalated).isNotIn(original, assigned);
    assertThat(read("first", MINE).get("items")).isEmpty();
    assertThat(open("first", id, assigned).statusCode()).isEqualTo(409);
    assertThat(assign(id, escalated, "first").statusCode()).isEqualTo(409);
    String handedOver = route(id, escalated, "second", "escalated");
    receipt(id, "escalated");
    assertThat(decide("second", id, handedOver, "resolved")).isEqualTo(409);
    inspect("second", id, handedOver, handle, NOTE);
    assertThat(decide("second", id, handedOver, "resolved")).isEqualTo(204);
    receipt(id, "closed");
    assertThat(open("second", id, handedOver).statusCode()).isEqualTo(409);
    assertThat(decide("second", id, handedOver, "escalate")).isEqualTo(409);
    assertThat(assign(id, handedOver, "first").statusCode()).isEqualTo(409);
    assertThat(read("lead", ROUTING).toString()).doesNotContain(id);
    assertThat(read("second", MINE).get("items")).isEmpty();
    var replay = send(IOS, REPORTS, body, key);
    assertThat(replay.statusCode()).isEqualTo(201);
    assertThat(json.readTree(replay.body())).isEqualTo(read(WEB, REPORTS + "/" + id));
    assertThat(database.queryForObject("SELECT count(*) FROM notifications WHERE user_id=?", Integer.class, subject)).isZero();
    assertThat(events(id)).containsExactlyInAnyOrder("safety_case_assigned", "safety_case_opened", "safety_case_escalated",
        "safety_case_assigned", "safety_case_opened", "safety_case_closed");
    var assignments = database.queryForList("""
        SELECT metadata->>'responderId' FROM audit_events
        WHERE event_type='safety_case_assigned' AND metadata->>'caseId'=? AND actor_user_id=?
        """, String.class, id, lead);
    assertThat(assignments).containsExactlyInAnyOrder(first.toString(), second.toString());
    var audits = database.queryForList("""
        SELECT CASE WHEN event_type='safety_case_assigned' THEN (metadata - 'responderId')::text ELSE metadata::text END
        FROM audit_events WHERE actor_user_id IN (?,?,?)
        """, String.class, lead, first, second);
    assertThat(audits).allSatisfy(value -> assertThat(value).doesNotContain(NOTE, prefix, reporter.toString(),
        subject.toString(), first.toString(), second.toString(), assigned, handedOver));
    assertThat(database.queryForObject("""
        SELECT count(*) FROM audit_events WHERE actor_user_id IN (?,?,?) AND target_user_id IS NOT NULL
        """, Integer.class, lead, first, second)).isZero();
    for (String person : List.of("reporter", "lead", "first", "second")) {
      String timeline = read("lead", "/admin/oversight/timeline?memberId=" + prefix + person).toString();
      // The earlier independent block already names its target on the reporter's timeline.
      if ("reporter".equals(person)) {
        var events = json.readTree(timeline).path("auditEvents");
        assertThat(events.size()).isOne();
        assertThat(events.at("/0/eventType").asText()).isEqualTo("connection_blocked");
        assertThat(events.at("/0/targetUserId").asText()).isEqualTo(handle);
      } else {
        assertThat(timeline).doesNotContain(handle);
      }
      assertThat(timeline).doesNotContain(id, NOTE, assigned, handedOver, "responderId");
      if ("lead".equals(person)) assertThat(timeline).doesNotContain(first.toString(), second.toString());
    }
  }

  @Test void otherDutiesCannotGrantAccessAndReportersCannotTakeTheirOwnCase() throws Exception {
    String id = submit(reportBody("fraud"), newCommandKey());
    String revision = revision(id, "received", null);
    var access = read("lead", ACCESS);
    assertThat(access.get("safetyLead").booleanValue()).isTrue();
    assertThat(access.get("safety").booleanValue()).isFalse();
    assertThat(read("first", ACCESS).get("safety").booleanValue()).isTrue();
    assertThat(get(null, ROUTING).statusCode()).isEqualTo(401);
    assertThat(get(WEB, ROUTING).statusCode()).isEqualTo(403);
    assertThat(get("lead", MINE).statusCode()).isEqualTo(403);
    assertThat(get("first", ROUTING).statusCode()).isEqualTo(403);
    assertThat(get("first", REPORTS + "/" + id).statusCode()).isEqualTo(403);
    assertThat(open("lead", id, revision).statusCode()).isEqualTo(403);
    assertThat(decide("lead", id, revision, "resolved")).isEqualTo(403);
    assertThat(send("first", CASES + "/" + id + "/assign",
        json.writeValueAsString(Map.of("responder", prefix + "second", "revision", revision))).statusCode()).isEqualTo(403);
    grantReview(lead, "safety");
    database.update("DELETE FROM staff_review_grants WHERE user_id=? AND duty='safety'", second);
    grantReview(second, "assignment", "verification", "moderation", "badge");
    assertThat(get("second", MINE).statusCode()).isEqualTo(403);
    assertThat(get("second", ROUTING).statusCode()).isEqualTo(403);
    database.update("UPDATE users SET role='support' WHERE id=?", reporter);
    grantReview(reporter, "safety");
    for (String invalid : List.of("lead", "absent", "reporter", "second")) {
      var response = assign(id, revision, invalid);
      assertThat(response.statusCode()).as(invalid).isEqualTo(409);
      assertThat(response.body()).doesNotContain(prefix, NOTE, id);
    }
    assertThat(assign(id, "bad", "first").statusCode()).isEqualTo(400);
    assertThat(open("first", id, "bad").statusCode()).isEqualTo(400);
    assertThat(revision(id, "received", null)).isEqualTo(revision);
    assertThat(events(id)).isEmpty();
    assertThat(database.queryForList("""
        SELECT metadata->>'duty' FROM audit_events WHERE actor_user_id=? AND event_type='staff_review_denied'
        """, String.class, second)).contains("safety", "safety_lead");
  }

  @Test void neitherTheReportedResponderNorAReportedLeadCanHandleTheCase() throws Exception {
    String namedResponder = (prefix + "first").toUpperCase(Locale.ROOT);
    String id = submit(reportBody("fraud").replace(handle, namedResponder), newCommandKey());
    String original = revision(id, "received", null);
    assertThat(assign(id, original, "first").statusCode()).isEqualTo(409);
    String current = route(id, original, "second", "in_review");
    inspect("second", id, current, namedResponder, NOTE);
    String reportedLead = submit(reportBody("threat").replace(handle, prefix + "lead"), newCommandKey());
    assertThat(read("lead", ROUTING).toString()).doesNotContain(reportedLead);
    grantReview(second, "safety_lead");
    String unassigned = read("second", ROUTING).at("/items/0/revision").asText();
    assertThat(unassigned).isNotBlank();
    assertThat(assign(reportedLead, unassigned, "first").statusCode()).isEqualTo(409);
    assertThat(events(reportedLead)).isEmpty();
    assertThat(send("second", CASES + "/" + reportedLead + "/assign", json.writeValueAsString(
        Map.of("responder", prefix + "first", "revision", unassigned)), null).statusCode()).isEqualTo(204);
    assertThat(read("lead", ROUTING).toString()).doesNotContain(reportedLead, prefix + "first");
  }

  @Test
  @DisplayName("TC-SUP-003-A Threats and privacy cases precede routine reports across queue pages")
  void priorityAndScopedPaging() throws Exception {
    String routine = submit(reportBody("other"), newCommandKey());
    String threat = submit(reportBody("threat"), newCommandKey());
    String privacy = submit(reportBody("privacy"), newCommandKey());
    database.update("""
        UPDATE safety_reports SET created_at=CASE WHEN reason='other' THEN '1970-01-01'::timestamptz
          ELSE '1970-01-02'::timestamptz END WHERE reporter_id=?
        """, reporter);
    grantReview(second, "safety_lead");
    grantReview(lead, "safety");
    var ids = new ArrayList<String>();
    String pagePath = ROUTING + "&limit=1";
    for (int i = 0; i < 3; i++) {
      var page = read("lead", pagePath);
      assertThat(page.size()).isEqualTo(3);
      assertThat(page.get("limit").asInt()).isOne();
      assertThat(page.get("items").size()).isOne();
      var item = page.at("/items/0");
      String id = item.get("id").asText();
      ids.add(id);
      assertThat(item.get("subjectType").asText()).isEqualTo("member");
      assertThat(item.get("reason").asText()).isEqualTo(id.equals(threat) ? "threat" : id.equals(privacy) ? "privacy" : "other");
      if (i == 2) break;
      assertThat(page.get("nextCursor").isTextual()).isTrue();
      String cursor = page.get("nextCursor").asText();
      pagePath = ROUTING + "&limit=1&cursor=" + cursor;
      assertThat(get("second", pagePath).statusCode()).isEqualTo(400);
      assertThat(get("lead", MINE + "&limit=1&cursor=" + cursor).statusCode()).isEqualTo(400);
      // The last row can leave the queue while the lead is still on this page.
      String current = route(id, item.get("revision").asText(), "first", "in_review");
      inspect("first", id, current, handle, NOTE);
      assertThat(decide("first", id, current, "resolved")).isEqualTo(204);
    }
    assertThat(ids.subList(0, 2)).containsExactlyInAnyOrder(threat, privacy);
    assertThat(ids.get(2)).isEqualTo(routine);
    for (String bad : List.of(CASES + "?queue=all", ROUTING + "&limit=0", ROUTING + "&limit=101",
        ROUTING + "&cursor=invalid")) {
      assertThat(get("lead", bad).statusCode()).as(bad).isEqualTo(400);
    }
    assertThat(database.queryForObject("""
        SELECT count(*) FROM audit_events WHERE actor_user_id=? AND event_type='safety_queue_viewed'
        """, Integer.class, lead)).isGreaterThanOrEqualTo(3);
  }

  @Test void grantWithdrawalAndRoleChangesInvalidateBothAccessAndPreviousOpens() throws Exception {
    String id = submit(reportBody("harassment"), newCommandKey());
    String old = route(id, revision(id, "received", null), "first", "in_review");
    inspect("first", id, old, handle, NOTE);
    database.update("DELETE FROM staff_review_grants WHERE user_id=? AND duty='safety'", first);
    assertThat(get("first", MINE).statusCode()).isEqualTo(403);
    assertThat(open("first", id, old).statusCode()).isEqualTo(403);
    assertThat(decide("first", id, old, "resolved")).isEqualTo(403);
    grantReview(first, "safety");
    assertThat(read("first", MINE).get("items")).isEmpty();
    String withdrawn = revision(id, "in_review", null);
    assertThat(withdrawn).isNotEqualTo(old);
    String current = route(id, withdrawn, "first", "in_review");
    assertThat(current).isNotEqualTo(old);
    assertThat(open("first", id, old).statusCode()).isEqualTo(409);
    assertThat(decide("first", id, old, "resolved")).isEqualTo(409);
    assertThat(decide("first", id, current, "resolved")).isEqualTo(409);
    inspect("first", id, current, handle, NOTE);
    database.update("UPDATE users SET role='both' WHERE id=?", first);
    database.update("UPDATE users SET role='support' WHERE id=?", first);
    assertThat(get("first", MINE).statusCode()).isEqualTo(403);
    grantReview(first, "safety");
    assertThat(read("first", MINE).get("items")).isEmpty();
    assertThat(decide("first", id, current, "resolved")).isEqualTo(409);
  }

  @Test void reassignmentClearsAnOpenEvenWhenTheFirstResponderReturns() throws Exception {
    String id = submit(reportBody("privacy"), newCommandKey());
    String original = route(id, revision(id, "received", null), "first", "in_review");
    inspect("first", id, original, handle, NOTE);
    String pending = route(id, original, "second", "in_review");
    assertThat(read("first", MINE).get("items")).isEmpty();
    assertThat(decide("second", id, pending, "resolved")).isEqualTo(409);
    String current = route(id, pending, "first", "in_review");
    assertThat(current).isNotEqualTo(original);
    assertThat(decide("first", id, original, "resolved")).isEqualTo(409);
    assertThat(decide("first", id, current, "resolved")).isEqualTo(409);
    inspect("first", id, current, handle, NOTE);
    assertThat(decide("first", id, current, "resolved")).isEqualTo(204);
    receipt(id, "closed");
  }

  private void race(Callable<Integer> left, Callable<Integer> right) throws Exception {
    var start = new CyclicBarrier(2);
    try (var pool = Executors.newVirtualThreadPerTaskExecutor()) {
      var calls = List.of(left, right).stream().map(action -> pool.submit(() -> {
        start.await(5, TimeUnit.SECONDS);
        return action.call();
      })).toList();
      assertThat(List.of(calls.get(0).get(12, TimeUnit.SECONDS), calls.get(1).get(12, TimeUnit.SECONDS)))
          .containsExactlyInAnyOrder(204, 409);
    }
  }

  @Test
  @DisplayName("TC-SAF-003-A Concurrent assignments and duplicate decisions each commit once")
  void competingChanges() throws Exception {
    String id = submit(reportBody("privacy"), newCommandKey());
    String start = revision(id, "received", null);
    race(() -> assign(id, start, "first").statusCode(), () -> assign(id, start, "second").statusCode());
    String winner = read("first", MINE).get("items").isEmpty() ? "second" : "first";
    String assigned = revision(id, "in_review", winner);
    assertThat(assign(id, start, "second").statusCode()).isEqualTo(409);
    inspect(winner, id, assigned, handle, NOTE);
    Callable<Integer> close = () -> decide(winner, id, assigned, "duplicate");
    race(close, close);
    receipt(id, "closed");
    assertThat(events(id)).containsExactlyInAnyOrder("safety_case_assigned", "safety_case_opened", "safety_case_closed");
  }

  @Test void unreadableEvidenceNeverProvidesPartialAccessOrPermissionToDecide() throws Exception {
    String id = submit(reportBody("other"), newCommandKey());
    String current = route(id, revision(id, "received", null), "first", "in_review");
    byte[] original = database.queryForObject("SELECT details_encrypted FROM safety_reports WHERE reporter_id=?", byte[].class, reporter);
    database.update("UPDATE safety_reports SET details_encrypted=? WHERE reporter_id=?", new byte[]{1}, reporter);
    var response = open("first", id, current);
    assertThat(response.statusCode()).isEqualTo(503);
    assertThat(response.body()).doesNotContain(handle, NOTE, reporter.toString());
    assertThat(decide("first", id, current, "resolved")).isEqualTo(409);
    assertThat(events(id)).containsExactly("safety_case_assigned");
    database.update("UPDATE safety_reports SET details_encrypted=? WHERE reporter_id=?", original, reporter);
    inspect("first", id, current, handle, NOTE);
    assertThat(decide("first", id, current, "resolved")).isEqualTo(204);
  }

  @ParameterizedTest
  @CsvSource({"job,referred", "interaction,insufficient_information", "media,duplicate"})
  void removedItemsWithoutANoteRetainOnlyTheirReference(String type, String decision) throws Exception {
    String reference = UUID.randomUUID().toString();
    String body = json.writeValueAsString(Map.of("subjectType", type, "subjectId", reference, "reason", "fraud"));
    String id = submit(body, newCommandKey());
    String current = route(id, revision(id, "received", null), "first", "in_review");
    assertThat(read("first", MINE).toString()).doesNotContain(reference);
    inspect("first", id, current, reference, null);
    assertThat(decide("first", id, current, "closed")).isEqualTo(400);
    assertThat(decide("first", id, current, decision)).isEqualTo(204);
    receipt(id, "closed");
  }

  @Test void aLeadCanPagePastAnEntirelyHiddenPageWithoutSeeingTheReportedCase() throws Exception {
    String hidden = submit(reportBody("threat").replace(handle, prefix + "lead"), newCommandKey());
    String visible = submit(reportBody("privacy"), newCommandKey());
    database.update("""
        UPDATE safety_reports SET created_at=CASE WHEN reason='threat' THEN '1970-01-01'::timestamptz
          ELSE '1970-01-02'::timestamptz END WHERE reporter_id=?
        """, reporter);
    var page = read("lead", ROUTING + "&limit=1");
    assertThat(page.get("items")).isEmpty();
    assertThat(page.toString()).doesNotContain(hidden, prefix + "lead");
    assertThat(page.get("nextCursor").isTextual()).isTrue();
    String next = ROUTING + "&limit=1&cursor=" + page.get("nextCursor").asText();
    var following = read("lead", next);
    assertThat(following.get("items").findValuesAsText("id")).containsExactly(visible);
    assertThat(following.toString()).doesNotContain(hidden, prefix + "lead");
  }

  private void insertJob(UUID job, UUID owner) {
    database.update("""
        INSERT INTO jobs(id,seeker_user_id,category,title,description,location_text)
        VALUES (?,?,'cleaning','Cleaning','Clean the kitchen','Test location')
        """, job, owner);
  }

  private void involveFirstResponder(String relationship, UUID reference) {
    switch (relationship) {
      case "jobOwner" -> insertJob(reference, first);
      case "revokedProvider", "formerMediaProvider" -> {
        UUID job = relationship.equals("revokedProvider") ? reference : UUID.randomUUID();
        insertJob(job, subject);
        involveFirstResponder("assignedProvider", job);
        database.update("""
            UPDATE jobs SET status='posted',assigned_provider_user_id=NULL,accepted_application_id=NULL WHERE id=?
            """, job);
        database.update("UPDATE job_applications SET status='rejected' WHERE job_id=?", job);
        if (relationship.equals("formerMediaProvider")) {
          database.update("""
              INSERT INTO media_assets(id,owner_user_id,job_id,purpose,kind,bucket_name,object_key,content_type,
                file_size_bytes,checksum_sha256)
              VALUES (?,?,?,'job','image','source',?,'image/png',64,repeat('a',64))
              """, reference, subject, job, reference.toString());
        }
      }
      case "assignedProvider" -> {
        UUID application = UUID.randomUUID();
        database.update("INSERT INTO job_applications(id,job_id,provider_user_id,status) VALUES (?,?,?,'accepted')",
            application, reference, first);
        database.update("UPDATE jobs SET status='accepted',assigned_provider_user_id=?,accepted_application_id=? WHERE id=?",
            first, application, reference);
      }
      case "mediaOwner", "profileOwner" -> database.update("""
          INSERT INTO media_assets(id,owner_user_id,profile_user_id,purpose,kind,bucket_name,object_key,content_type,
            file_size_bytes,checksum_sha256)
          VALUES (?,?,?,'profile','image','source',?,'image/png',64,repeat('a',64))
          """, reference, relationship.equals("mediaOwner") ? first : subject,
          relationship.equals("profileOwner") ? first : subject, reference.toString());
      case "connection" -> database.update("INSERT INTO connections(id,user_a_id,user_b_id,requested_by_user_id) VALUES (?,?,?,?)",
          reference, first, subject, first);
      case "invitation" -> database.update("""
          INSERT INTO connections(invitation_id,user_a_id,user_b_id,requested_by_user_id) VALUES (?,?,?,?)
          """, reference, subject, first, subject);
      case "retiredInvitation" -> {
        involveFirstResponder("invitation", reference);
        database.update("UPDATE connections SET status='declined',decided_at=now() WHERE invitation_id=?", reference);
        database.update("""
            UPDATE connections SET status='pending',decided_at=NULL,invitation_id=gen_random_uuid()
            WHERE invitation_id=?
            """, reference);
        assertThat(database.queryForObject("SELECT count(*) FROM connections WHERE invitation_id=?",
            Integer.class, reference)).isZero();
      }
      case "applicant", "applicationOwner" -> {
        UUID job = UUID.randomUUID();
        insertJob(job, relationship.equals("applicationOwner") ? first : subject);
        database.update("INSERT INTO job_applications(id,job_id,provider_user_id) VALUES (?,?,?)",
            reference, job, relationship.equals("applicant") ? first : subject);
      }
      default -> throw new AssertionError(relationship);
    }
  }

  @ParameterizedTest
  @CsvSource({"job,jobOwner", "job,assignedProvider", "media,mediaOwner", "media,profileOwner",
      "job,revokedProvider", "media,formerMediaProvider", "interaction,retiredInvitation",
      "interaction,connection", "interaction,invitation", "interaction,applicant", "interaction,applicationOwner"})
  void newInvolvementBlocksBothQueuesAndAllCaseActions(String type, String relationship) throws Exception {
    grantReview(first, "safety_lead");
    UUID reference = UUID.randomUUID();
    if (relationship.equals("assignedProvider")) insertJob(reference, subject);
    try {
      String body = json.writeValueAsString(Map.of("subjectType", type, "subjectId", reference, "reason", "fraud", "details", NOTE));
      String id = submit(body, newCommandKey());
      String current = route(id, revision(id, "received", null), "first", "in_review");
      assertThat(read("first", ROUTING).get("items").findValuesAsText("id")).contains(id);
      inspect("first", id, current, reference.toString(), NOTE);

      involveFirstResponder(relationship, reference);
      for (String queue : List.of(ROUTING, MINE)) {
        assertThat(read("first", queue).toString()).doesNotContain(id, current, reference.toString());
      }
      var denied = open("first", id, current);
      assertThat(denied.statusCode()).isEqualTo(409);
      assertThat(denied.body()).doesNotContain(prefix, NOTE, reference.toString(), reporter.toString());
      assertThat(decide("first", id, current, "resolved")).isEqualTo(409);
      assertThat(decide("first", id, current, "escalate")).isEqualTo(409);
      var reroute = send("first", CASES + "/" + id + "/assign",
          json.writeValueAsString(Map.of("responder", prefix + "second", "revision", current)), null);
      assertThat(reroute.statusCode()).isEqualTo(409);
      assertThat(events(id)).containsExactlyInAnyOrder("safety_case_assigned", "safety_case_opened");

      String reassigned = route(id, current, "second", "in_review");
      var rejected = assign(id, reassigned, "first");
      assertThat(rejected.statusCode()).isEqualTo(409);
      assertThat(rejected.body()).doesNotContain(prefix, NOTE, reference.toString(), reporter.toString());
      assertThat(revision(id, "in_review", "second")).isEqualTo(reassigned);
      inspect("second", id, reassigned, reference.toString(), NOTE);
      assertThat(decide("second", id, reassigned, "resolved")).isEqualTo(204);
      receipt(id, "closed");
    } finally {
      // Remove the accepted job before deleting its provider to preserve the booking constraint.
      if (relationship.equals("assignedProvider")) database.update("DELETE FROM jobs WHERE id=?", reference);
    }
  }
}
