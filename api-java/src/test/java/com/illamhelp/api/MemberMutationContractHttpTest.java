package com.illamhelp.api;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.when;

import com.fasterxml.jackson.databind.JsonNode;
import com.illamhelp.api.auth.LegalPolicyVersions;
import com.illamhelp.api.common.AuthenticatedUser;
import com.illamhelp.api.jobs.JobRepository;
import com.illamhelp.api.media.MediaService;
import java.net.http.HttpResponse;
import java.util.List;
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
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.test.context.TestPropertySource;

@EnabledIfEnvironmentVariable(named = "PEOPLE_TEST_DB_PORT", matches = "[0-9]+")
@TestPropertySource(properties = {"spring.datasource.hikari.maximum-pool-size=20",
    "spring.datasource.hikari.connection-init-sql=SET lock_timeout='4s'"})
class MemberMutationContractHttpTest extends MemberHttpContract {
  private static final String OWNER = "illamhelp-member-web";
  private static final String VIEWER = "illamhelp-member-android";
  private static final String JOINER = "illamhelp-member-ios";
  private static final String ONBOARD = "/auth/member-onboarding";
  private static final String REQUEST = "/consent/request-access";
  private static final String VERIFY = "/profiles/me/verification";
  private final UUID owner = UUID.randomUUID(), viewer = UUID.randomUUID(), joiner = UUID.randomUUID();
  private final UUID edge = UUID.randomUUID();
  private final String ownerName = handle(owner);

  @Autowired JwtDecoder decoder;
  @Autowired JobRepository jobs;
  @Autowired MediaService media;

  private static String handle(UUID id) {
    return "member_" + id.toString().substring(0, 12);
  }

  @BeforeEach void members() {
    member(owner, ownerName, "Owner");
    member(viewer, handle(viewer), "Viewer");
    identity(owner, OWNER);
    identity(viewer, VIEWER);
  }

  @AfterEach void cleanup() {
    database.update("DELETE FROM jobs WHERE seeker_user_id=?", owner);
    database.update("DELETE FROM verification_requests WHERE user_id=?", owner);
    database.update("DELETE FROM audit_events WHERE actor_user_id IN (?,?,?)", owner, viewer, joiner);
    database.update("DELETE FROM notifications WHERE user_id IN (?,?)", owner, viewer);
    database.update("DELETE FROM users WHERE id IN (?,?,?)", owner, viewer, joiner);
  }

  private int count(String query, Object... parameters) {
    return database.queryForObject(query, Integer.class, parameters);
  }

  private JsonNode result(HttpResponse<String> response, int expected) throws Exception {
    assertThat(response.statusCode()).as(response.body()).isEqualTo(expected);
    return json.readTree(response.body());
  }

  private List<HttpResponse<String>> concurrent(Callable<HttpResponse<String>> request) throws Exception {
    return concurrent(request, request);
  }

  private List<HttpResponse<String>> concurrent(Callable<HttpResponse<String>> left, Callable<HttpResponse<String>> right)
      throws Exception {
    var gate = new CyclicBarrier(2);
    try (var pool = Executors.newVirtualThreadPerTaskExecutor()) {
      var first = pool.submit(() -> { gate.await(5, TimeUnit.SECONDS); return left.call(); });
      var second = pool.submit(() -> { gate.await(5, TimeUnit.SECONDS); return right.call(); });
      return List.of(first.get(15, TimeUnit.SECONDS), second.get(15, TimeUnit.SECONDS));
    }
  }

  @DisplayName("TC-INT-005-H07 TC-REL-004-A Hosted setup survives concurrent requests or a lost reply")
  @ParameterizedTest @ValueSource(booleans = {false, true})
  void hostedSetup(boolean dropReply) throws Exception {
    Jwt token = Jwt.withTokenValue(JOINER).header("alg", "test").subject(joiner.toString())
        .claim("typ", "Bearer").claim("azp", JOINER).audience(List.of("illamhelp-api"))
        .claim("email", "hosted@example.test").claim("email_verified", true).build();
    when(decoder.decode(JOINER)).thenReturn(token);
    var setup = json.createObjectNode().put("username", handle(joiner)).put("firstName", "Member")
        .put("acceptedTermsVersion", LegalPolicyVersions.TERMS)
        .put("acceptedPrivacyPolicyVersion", LegalPolicyVersions.PRIVACY_POLICY);
    for (String document : List.of("acceptedTermsVersion", "acceptedPrivacyPolicyVersion")) {
      result(send(JOINER, ONBOARD, setup.deepCopy().put(document, "expired").toString()), 400);
    }
    assertThat(count("SELECT count(*) FROM users WHERE id=?", joiner)).isZero();
    assertThat(result(get(JOINER, ONBOARD), 200).path("complete").asBoolean()).isFalse();
    if (dropReply) {
      loseReply(JOINER, ONBOARD, setup.toString(), null, 200);
    } else {
      for (var response : concurrent(() -> send(JOINER, ONBOARD, setup.toString()))) {
        assertThat(result(response, 200).path("complete").asBoolean()).isTrue();
      }
    }
    identity(joiner, OWNER);
    assertThat(result(get(OWNER, ONBOARD), 200).path("complete").asBoolean()).isTrue();
    result(send(OWNER, ONBOARD, setup.toString(), null), 200);
    result(send(JOINER, ONBOARD, setup.deepCopy().put("firstName", "Stale").toString(), null), 200);
    assertThat(database.queryForObject("SELECT first_name FROM profiles WHERE user_id=?", String.class, joiner))
        .isEqualTo("Member");
    database.update("UPDATE users SET role='support' WHERE id=?", joiner);
    assertThat(get(OWNER, ONBOARD).statusCode()).isEqualTo(403);
    assertThat(send(JOINER, ONBOARD, setup.toString(), null).statusCode()).isEqualTo(403);
    assertThat(count("SELECT count(*) FROM users WHERE id=?", joiner)).isOne();
    assertThat(count("SELECT count(*) FROM profiles WHERE user_id=?", joiner)).isOne();
    assertThat(count("SELECT count(*) FROM policy_acceptances WHERE user_id=?", joiner)).isEqualTo(2);
    assertThat(count("""
        SELECT count(*) FROM audit_events WHERE actor_user_id=?
          AND event_type IN ('policy_terms_accepted', 'policy_privacy_accepted')
        """, joiner)).isEqualTo(2);
  }

  private UUID job(String category, String visibility) {
    UUID id = UUID.randomUUID();
    database.update("""
        INSERT INTO jobs(id,seeker_user_id,title,category,description,location_text,location_label,visibility)
        VALUES (?, ?, 'Plumbing job', ?, 'Repair sink', 'Pune', 'Pune', cast(? as job_visibility))
        """, id, owner, category, visibility);
    return id;
  }

  @DisplayName("TC-INT-005-H16 TC-REP-001-A Search bounds and SQL visibility hold for unrated owners")
  @Test void searchBounds() throws Exception {
    String category = "plumbing-" + owner.toString().substring(0, 8);
    UUID open = job(category, "public"), restricted = job(category, "connections_only");
    job("another-category", "public");
    String search = "/jobs/search?category=" + category;
    for (String suffix : List.of("", "&minSeekerRating=0&limit=50")) {
      var matches = result(get(VIEWER, search + suffix), 200);
      assertThat(matches.findValuesAsText("id")).containsExactly(open.toString());
      assertThat(matches.at("/0/seekerRating").isNull()).isTrue();
    }
    assertThat(result(get(VIEWER, "/jobs/" + open), 200).path("seekerRating").isNull()).isTrue();
    assertThat(jobs.findIndexableJob(open.toString())).doesNotContainKey("seekerRating");
    for (String minimum : List.of("0.01", "1", "5")) {
      assertThat(result(get(VIEWER, search + "&minSeekerRating=" + minimum), 200)).isEmpty();
    }
    for (String invalid : List.of("latitude=18&longitude=73", "limit=51", "minSeekerRating=-1",
        "minSeekerRating=5.01", "minSeekerRating=NaN")) {
      result(get(VIEWER, search + "&" + invalid), 400);
    }
    for (String filter : List.of("statuses", "visibility")) {
      var response = get(VIEWER, search + "&" + filter + "=privateExample");
      assertThat(result(response, 400).path("code").asText()).isEqualTo("INVALID_INPUT");
      assertThat(response.body()).doesNotContain("privateExample");
    }
    assertThat(jobs.searchVisible(new String[]{restricted.toString(), open.toString()}, viewer.toString(),
        null, null, "%" + category + "%", null, 0.0, "posted", null, null, null, null, 1))
        .extracting(row -> row.get("id").toString()).containsExactly(open.toString());
    assertThat(jobs.searchVisible(new String[]{open.toString()}, viewer.toString(),
        null, null, null, null, 1.0, "posted", null, null, null, null, 1)).isEmpty();
  }

  private void connect(boolean accepted) {
    database.update("""
        INSERT INTO connections(id,user_a_id,user_b_id,requested_by_user_id,status,decided_at)
        VALUES (?,least(?,?),greatest(?,?),?,cast(? as connection_status),CASE WHEN ? THEN now() END)
        """, edge, owner, viewer, owner, viewer, viewer, accepted ? "accepted" : "pending", accepted);
  }

  private String request(String purpose, String... fields) throws Exception {
    return json.writeValueAsString(Map.of("ownerUserId", ownerName, "connectionId", edge,
        "requestedFields", fields, "purpose", purpose));
  }

  @DisplayName("TC-INT-005-H43 Purpose boundaries and simultaneous access requests on fresh connections")
  @ParameterizedTest @ValueSource(ints = {2, 3, 200, 201})
  void purposeBoundaries(int length) throws Exception {
    connect(true);
    String purpose = "a".repeat(length);
    String body = request(purpose, "phone");
    if (length < 3 || length > 200) {
      result(send(VIEWER, REQUEST, body), 400);
      noContactEffects();
      return;
    }
    String key = newCommandKey();
    var responses = concurrent(() -> send(VIEWER, REQUEST, body, key));
    var first = result(responses.getFirst(), 201);
    assertThat(first.path("status").asText()).isEqualTo("pending");
    assertThat(first.path("purpose").asText()).isEqualTo(purpose);
    assertThat(first.has("contact") || first.has("phone")).isFalse();
    assertThat(result(responses.getLast(), 201).path("id")).isEqualTo(first.path("id"));
    assertThat(result(send(VIEWER, REQUEST, request("\uFEFF" + purpose + "\u00a0", "phone"), key), 201).path("id"))
        .isEqualTo(first.path("id"));
    assertThat(count("SELECT count(*) FROM pii_access_requests WHERE connection_id=?", edge)).isOne();
    assertThat(count("SELECT count(*) FROM notifications WHERE user_id=? AND type='consent_request_received'", owner)).isOne();
    assertThat(count("SELECT count(*) FROM audit_events WHERE actor_user_id=? AND event_type='pii_access_requested'", viewer))
        .isOne();
  }

  private void noContactEffects() {
    assertThat(count("SELECT count(*) FROM pii_access_requests WHERE connection_id=?", edge)).isZero();
    assertThat(count("SELECT count(*) FROM notifications WHERE user_id=?", owner)).isZero();
    assertThat(count("SELECT count(*) FROM command_receipts WHERE actor_id=?", viewer)).isZero();
  }

  @DisplayName("TC-INT-005-H43 Pending connections, self and ambiguous fields never create requests")
  @Test void ambiguousConsent() throws Exception {
    connect(false);
    result(send(VIEWER, REQUEST, request("Arrange a visit", "phone")), 409);
    database.update("UPDATE connections SET status='accepted',decided_at=now() WHERE id=?", edge);
    result(send(OWNER, REQUEST, request("Arrange a visit", "phone")), 400);
    for (String invalid : List.of(request("abc"), request("abc", "phone", "phone"),
        request("  a  ", "email"), request("abc", "address"), request("abc", "email", "phone", "full_address",
            "alternate_phone", "email"))) {
      result(send(VIEWER, REQUEST, invalid), 400);
    }
    noContactEffects();
    String all = request("Arrange visit", "email", "phone", "full_address", "alternate_phone");
    var pending = result(send(VIEWER, REQUEST, all), 201);
    var duplicate = result(send(OWNER, "/consent/" + pending.path("id").asText() + "/grant", """
        {"grantedFields":["phone","phone"],"purpose":"Arrange visit"}
        """), 400);
    assertThat(duplicate.path("code").asText()).isEqualTo("DUPLICATE_CONTACT_FIELD");
    assertThat(count("SELECT count(*) FROM pii_consent_grants WHERE connection_id=?", edge)).isZero();
    assertThat(count("SELECT count(*) FROM pii_access_requests WHERE connection_id=? AND status='pending'", edge)).isOne();
    assertThat(count("SELECT count(*) FROM notifications WHERE user_id=?", viewer)).isZero();
  }

  private UUID alert(UUID recipient) {
    UUID id = UUID.randomUUID();
    database.update("""
        INSERT INTO notifications(id,user_id,type,title,body)
        VALUES (?,?,'job_booking_completed','Done','Check work')
        """, id, recipient);
    return id;
  }

  @DisplayName("TC-REL-004-A A lost read reply keeps the original alert timestamp across sessions")
  @Test void singleAlertAfterLostReply() throws Exception {
    identity(owner, JOINER);
    UUID id = alert(owner);
    String mark = "/notifications/" + id + "/read";
    losePatchReply(OWNER, mark, null, 200);
    var page = result(get(JOINER, "/notifications"), 200);
    assertThat(page.at("/items/0/id").asText()).isEqualTo(id.toString());
    assertThat(page.at("/items/0/read").asBoolean()).isTrue();
    assertThat(page.path("unreadCount").asInt(-1)).isZero();
    var firstRead = page.at("/items/0/readAt");
    assertThat(firstRead.isTextual()).isTrue();
    assertThat(result(patch(JOINER, mark), 200).path("readAt")).isEqualTo(firstRead);
    assertThat(patch(VIEWER, mark).statusCode()).isEqualTo(404);
    database.update("DELETE FROM policy_acceptances WHERE user_id=? AND document_type='terms'", owner);
    assertThat(get(OWNER, "/notifications").statusCode()).isEqualTo(403);
    assertThat(patch(JOINER, mark).statusCode()).isEqualTo(403);
    assertThat(database.queryForObject("SELECT read_at::text FROM notifications WHERE id=?", String.class, id))
        .isEqualTo(firstRead.asText());
  }

  @DisplayName("TC-REL-004-A Refresh after a lost read-all reply preserves newer and other members' alerts")
  @Test void allAlertsAfterLostReply() throws Exception {
    identity(owner, JOINER);
    String all = "/notifications/read-all", unread = "/notifications?unreadOnly=true";
    alert(owner);
    alert(owner);
    UUID other = alert(viewer);
    losePatchReply(OWNER, all, null, 200);
    UUID arrival = alert(owner);
    var refreshed = result(get(JOINER, unread), 200);
    assertThat(refreshed.path("unreadCount").asInt()).isOne();
    assertThat(refreshed.path("items").findValuesAsText("id")).containsExactly(arrival.toString());
    assertThat(result(get(OWNER, "/notifications/unread-count"), 200).path("unreadCount").asInt()).isOne();
    assertThat(count("SELECT count(*) FROM notifications WHERE user_id=? AND read AND read_at IS NOT NULL", owner))
        .isEqualTo(2);

    // A new explicit choice on both devices may consume the arrival only once.
    var replies = concurrent(() -> patch(OWNER, all), () -> patch(JOINER, all));
    assertThat(List.of(result(replies.getFirst(), 200).path("updated").asInt(-1),
        result(replies.getLast(), 200).path("updated").asInt(-1))).containsExactlyInAnyOrder(0, 1);
    UUID pending = alert(owner);
    database.update("DELETE FROM policy_acceptances WHERE user_id=? AND document_type='terms'", owner);
    assertThat(get(OWNER, unread).statusCode()).isEqualTo(403);
    assertThat(patch(JOINER, all).statusCode()).isEqualTo(403);
    assertThat(count("SELECT count(*) FROM notifications WHERE id IN (?,?) AND NOT read AND read_at IS NULL",
        pending, other)).isEqualTo(2);
    assertThat(result(get(VIEWER, unread), 200).at("/items/0/id").asText()).isEqualTo(other.toString());
  }

  private UUID document(UUID member) {
    UUID id = UUID.randomUUID();
    database.update("""
        INSERT INTO media_assets(id, owner_user_id, profile_user_id, purpose, kind, bucket_name, object_key,
          content_type, file_size_bytes, checksum_sha256, completion_etag, screened_etag, screened_sha256,
          review_bucket, review_key, review_version, review_sha256, review_content_type, review_size_bytes, state)
        VALUES(?, ?, ?, 'verification_document', 'image', 'source', ?, 'image/png', 64, repeat('a',64),
          'tag', 'tag', repeat('a',64), 'private', ?, 'first', repeat('b',64), 'image/jpeg', 32, 'approved')
        """, id, member, member, id.toString(), "review/" + id);
    return id;
  }

  private String submission(String... ids) throws Exception {
    return json.writeValueAsString(Map.of("documentType", "identity", "documentMediaIds", ids));
  }

  @Test
  @DisplayName("TC-VER-010-A Only the chosen files are submitted and limits use stored bytes")
  void verificationAttachmentLimits() throws Exception {
    UUID omitted = document(owner);
    UUID video = document(owner);
    String[] ids = {document(owner).toString(), video.toString(), document(owner).toString(),
        document(owner).toString(), document(owner).toString()};
    result(send(OWNER, VERIFY, submission(ids[0], ids[1], ids[2], ids[3], ids[4], omitted.toString())), 400);
    long remaining = 100L * 1024 * 1024 - 4 * 64;
    database.update("UPDATE media_assets SET kind='video', content_type='video/mp4', review_content_type='video/mp4', file_size_bytes=? WHERE id=?",
        remaining + 1, video);
    var oversized = result(send(OWNER, VERIFY, submission(ids)), 400);
    assertThat(oversized.path("code").asText()).isEqualTo("VERIFICATION_ATTACHMENT_LIMIT");
    assertThat(oversized.toString()).doesNotContain(ids);
    assertThat(count("SELECT count(*) FROM verification_requests WHERE user_id=?", owner)).isZero();
    assertThat(count("SELECT count(*) FROM audit_events WHERE actor_user_id=? AND event_type='verification_request_submitted'",
        owner)).isZero();
    database.update("UPDATE media_assets SET file_size_bytes=? WHERE id=?", remaining, video);
    var saved = result(send(OWNER, VERIFY, submission(ids)), 201);
    assertThat(saved.path("documentMediaIds")).isEqualTo(json.readTree(submission(ids)).path("documentMediaIds"));
    assertThat(result(get(OWNER, VERIFY), 200).path("documentMediaIds")).isEqualTo(saved.path("documentMediaIds"));
    assertThat(count("SELECT count(*) FROM verification_requests WHERE user_id=? AND ?=ANY(document_media_ids)", owner, omitted)).isZero();
  }

  @DisplayName("TC-REL-004-A A lost verification reply can be recovered only by the current member")
  @Test void verificationAfterLostReply() throws Exception {
    identity(owner, JOINER);
    String id = document(owner).toString();
    String body = submission(id);
    loseReply(OWNER, VERIFY, body, null, 201);
    var latest = result(get(JOINER, VERIFY), 200);
    assertThat(latest.path("status").asText()).isEqualTo("pending");
    assertThat(latest.path("documentMediaIds")).isEqualTo(json.createArrayNode().add(id));
    assertThat(result(get(VIEWER, VERIFY), 200).isNull()).isTrue();
    assertThat(result(send(JOINER, VERIFY, body, null), 409).path("code").asText()).isEqualTo("VERIFICATION_PENDING");
    assertThat(result(get(OWNER, VERIFY), 200).path("id")).isEqualTo(latest.path("id"));
    database.update("DELETE FROM policy_acceptances WHERE user_id=? AND document_type='terms'", owner);
    for (var denied : List.of(get(JOINER, VERIFY), send(OWNER, VERIFY, body, null))) {
      assertThat(denied.statusCode()).isEqualTo(403);
      assertThat(denied.body()).doesNotContain(id, latest.path("id").asText());
    }
    assertThat(count("SELECT count(*) FROM verification_requests WHERE user_id=?", owner)).isOne();
    assertThat(count("SELECT count(*) FROM audit_events WHERE actor_user_id=? AND event_type='verification_request_submitted'",
        owner)).isOne();
  }

  @DisplayName("TC-VER-002-A Private verification document and text boundaries")
  @ParameterizedTest @ValueSource(ints = {1, 50})
  void verificationSelection(int length) throws Exception {
    String valid = document(owner).toString();
    var payload = json.createObjectNode().put("documentType", "x".repeat(length));
    payload.putArray("documentMediaIds").add(valid);
    for (String type : List.of("", "   ", "x".repeat(51))) {
      result(send(OWNER, VERIFY, payload.deepCopy().put("documentType", type).toString()), 400);
    }
    result(send(OWNER, VERIFY, payload.deepCopy().put("notes", "a".repeat(501)).toString()), 400);
    var unfinished = document(owner);
    var rejected = document(owner);
    var gallery = document(owner);
    database.update("UPDATE media_assets SET state='uploaded' WHERE id=?", unfinished);
    database.update("UPDATE media_assets SET state='rejected' WHERE id=?", rejected);
    database.update("UPDATE media_assets SET purpose='profile' WHERE id=?", gallery);
    for (UUID invalid : List.of(unfinished, rejected, gallery, document(viewer), UUID.randomUUID())) {
      for (String body : List.of(submission(invalid.toString()), submission(valid, invalid.toString()))) {
        assertThat(result(send(OWNER, VERIFY, body), 400).path("code").asText()).isEqualTo("INVALID_DOCUMENT_SELECTION");
      }
    }
    assertThat(count("SELECT count(*) FROM verification_requests WHERE user_id=?", owner)).isZero();
    if (length == 50) payload.put("notes", "a".repeat(500));
    var saved = result(send(OWNER, VERIFY, payload.toString()), 201);
    assertThat(saved.path("documentType").asText()).isEqualTo("x".repeat(length));
    assertThat(saved.path("notes").asText("")).isEqualTo(length == 50 ? "a".repeat(500) : "");
  }

  @DisplayName("TC-INT-005-H52 TC-VER-002-B TC-REL-004-A One private verification survives concurrency and a lost response")
  @Test void verificationRecovery() throws Exception {
    connect(true);
    String id = document(owner).toString();
    for (String invalid : List.of("{\"documentType\":\"identity\"}",
        "{\"documentType\":\"identity\",\"documentMediaIds\":null}",
        submission(), submission("1-1-1-1-1"), submission(id, id.toUpperCase()),
        submission(id, document(viewer).toString()))) {
      result(send(OWNER, VERIFY, invalid), 400);
    }
    assertThat(count("SELECT count(*) FROM verification_requests WHERE user_id=?", owner)).isZero();
    identity(owner, JOINER);
    String alternative = document(owner).toString();
    var responses = concurrent(() -> send(OWNER, VERIFY, submission(id)),
        () -> send(JOINER, VERIFY, submission(alternative)));
    assertThat(responses).extracting(HttpResponse::statusCode).containsExactlyInAnyOrder(201, 409);
    var conflict = responses.stream().filter(r -> r.statusCode() == 409).findFirst().orElseThrow();
    assertThat(result(conflict, 409).path("code").asText()).isEqualTo("VERIFICATION_PENDING");
    // Recover without relying on the winning response body or submitting again.
    var latest = result(get(OWNER, VERIFY), 200);
    boolean firstWon = responses.getFirst().statusCode() == 201;
    assertThat(latest.path("documentMediaIds").get(0).asText()).isEqualTo(firstWon ? id : alternative);
    assertThat(latest.path("documentMediaIds")).hasSize(1);
    assertThat(latest.path("status").asText()).isEqualTo("pending");
    String losingBody = submission(firstWon ? alternative : id);
    result(send(OWNER, VERIFY, losingBody), 409);
    database.update("UPDATE verification_requests SET status='under_review' WHERE user_id=?", owner);
    result(send(JOINER, VERIFY, losingBody), 409);
    var reviewing = result(get(JOINER, VERIFY), 200);
    assertThat(reviewing.path("id")).isEqualTo(latest.path("id"));
    assertThat(reviewing.path("documentMediaIds")).isEqualTo(latest.path("documentMediaIds"));
    assertThat(reviewing.path("status").asText()).isEqualTo("under_review");
    assertThat(result(get(VIEWER, VERIFY), 200).isNull()).isTrue();
    assertThat(count("SELECT count(*) FROM verification_requests WHERE user_id=?", owner)).isOne();
    assertThat(count("SELECT count(*) FROM audit_events WHERE actor_user_id=? AND event_type='verification_request_submitted'",
        owner)).isOne();
    assertThat(count("SELECT count(*) FROM users WHERE id=? AND verified", owner)).isZero();
    var peer = new AuthenticatedUser(viewer.toString(), handle(viewer), List.of(), "both", viewer.toString());
    assertThat(media.listProfileMedia(peer, ownerName, 20, null).items()).isEmpty();
    database.update("DELETE FROM policy_acceptances WHERE user_id=? AND document_type='terms'", owner);
    var denied = get(OWNER, VERIFY);
    assertThat(denied.statusCode()).isEqualTo(403);
    assertThat(denied.body()).doesNotContain(id, alternative, latest.path("id").asText());
  }
}
