package com.illamhelp.api;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import com.illamhelp.api.connections.ConnectionsService;
import java.net.http.HttpResponse;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.locks.LockSupport;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

@EnabledIfEnvironmentVariable(named = "PEOPLE_TEST_DB_PORT", matches = "[0-9]+")
class ConsentCommandHttpTest extends MemberHttpContract {
  private static final String OWNER = "illamhelp-member-web";
  private static final String REQUESTER = "illamhelp-member-android";
  private static final String OUTSIDER = "illamhelp-member-ios";
  private static final String REQUEST = "/consent/request-access";
  private static final String APPROVE = """
      {"grantedFields":["phone"],"purpose":"Arrange fixture visit"}
      """;
  private static final String STOP = """
      {"reason":"Fixture visit finished"}
      """;

  private final UUID owner = UUID.randomUUID(), requester = UUID.randomUUID(), edge = UUID.randomUUID();
  private final String ownerName = "owner_" + owner.toString().substring(0, 8);
  private final String requesterName = "viewer_" + requester.toString().substring(0, 8);

  @DynamicPropertySource static void settings(DynamicPropertyRegistry props) {
    // Keep two simultaneous contact commands inside the API admission limit.
    props.add("spring.datasource.hikari.maximum-pool-size", () -> 20);
    props.add("spring.datasource.hikari.connection-init-sql", () -> "SET lock_timeout = '4s'");
  }

  @BeforeEach void connectedMembers() {
    member(owner, ownerName, "Owner");
    member(requester, requesterName, "Requester");
    identity(owner, OWNER);
    identity(requester, REQUESTER);
    database.update("""
        INSERT INTO connections(id,user_a_id,user_b_id,requested_by_user_id,status,decided_at)
        VALUES (?,least(?,?),greatest(?,?),?,'accepted',now())
        """, edge, owner, requester, owner, requester, requester);
  }

  @AfterEach void cleanup() {
    database.update("DELETE FROM notifications WHERE user_id IN (?,?)", owner, requester);
    database.update("DELETE FROM users WHERE id IN (?,?)", owner, requester);
  }

  private String requestBody(String contactOwner) {
    return """
        {"ownerUserId":"%s","connectionId":"%s","requestedFields":["phone","email"],"purpose":"Arrange fixture visit"}
        """.formatted(contactOwner, edge);
  }

  private JsonNode result(HttpResponse<String> response, int status) throws Exception {
    assertThat(response.statusCode()).as(response.body()).isEqualTo(status);
    return json.readTree(response.body());
  }

  private String requestId() throws Exception {
    return result(send(REQUESTER, REQUEST, requestBody(ownerName)), 201).get("id").asText();
  }

  private int count(String sql, Object... args) {
    return database.queryForObject(sql, Integer.class, args);
  }

  private void oneEffect(UUID actor, UUID peer, String event, String notification, String resourceId) {
    assertThat(database.queryForList("""
        SELECT metadata::text FROM audit_events WHERE actor_user_id=? AND target_user_id=? AND event_type=?
        """, String.class, actor, peer, event)).singleElement().asString().contains(resourceId);
    assertThat(database.queryForList("""
        SELECT title || body || data::text FROM notifications WHERE user_id=? AND type::text=?
        """, String.class, peer, notification)).singleElement().asString()
        .doesNotContain("Arrange fixture visit", "Fixture visit finished");
  }

  private List<HttpResponse<String>> race(Callable<HttpResponse<String>> first,
                                          Callable<HttpResponse<String>> second) throws Exception {
    var gate = new CyclicBarrier(2);
    try (var pool = Executors.newVirtualThreadPerTaskExecutor()) {
      var left = pool.submit(() -> { gate.await(5, TimeUnit.SECONDS); return first.call(); });
      var right = pool.submit(() -> { gate.await(5, TimeUnit.SECONDS); return second.call(); });
      return List.of(left.get(15, TimeUnit.SECONDS), right.get(15, TimeUnit.SECONDS));
    }
  }

  @Test void blockedRecipientRequiresARefreshWithoutCreatingARequestOrNotice() throws Exception {
    result(post(OWNER, "/connections/" + edge + "/block"), 201);
    int notices = count("SELECT count(*) FROM notifications WHERE user_id=?", owner);
    result(send(REQUESTER, REQUEST, requestBody(ownerName)), 409);
    assertThat(count("SELECT count(*) FROM pii_access_requests WHERE connection_id=?", edge)).isZero();
    assertThat(count("SELECT count(*) FROM notifications WHERE user_id=?", owner)).isEqualTo(notices);
  }

  @Test void malformedIdentifiersAreRejectedBeforeWritingReceipts() throws Exception {
    String invalid = "a".repeat(36);
    assertThat(send(REQUESTER, REQUEST, requestBody(ownerName).replace(edge.toString(), invalid)).statusCode())
        .isEqualTo(400);
    String path = "/consent/" + invalid;
    assertThat(post(OWNER, path + "/decline").statusCode()).isEqualTo(400);
    assertThat(post(REQUESTER, path + "/withdraw").statusCode()).isEqualTo(400);
    assertThat(send(OWNER, path + "/grant", APPROVE).statusCode()).isEqualTo(400);
    assertThat(send(OWNER, path + "/revoke", STOP).statusCode()).isEqualTo(400);
    assertThat(count("SELECT count(*) FROM command_receipts WHERE actor_id IN (?,?)", owner, requester)).isZero();
  }

  @Test void unrelatedMemberCannotDistinguishForeignRequestsFromMissingOnes() throws Exception {
    UUID outsider = UUID.randomUUID();
    try {
      member(outsider, "other_" + outsider.toString().substring(0, 8), "Other");
      identity(outsider, OUTSIDER);
      String path = "/consent/" + requestId();
      for (String action : List.of("/decline", "/withdraw", "/grant")) {
        String body = action.equals("/grant") ? APPROVE : "{}";
        var denied = result(send(OUTSIDER, path + action, body), 404);
        var missing = result(send(OUTSIDER, "/consent/" + UUID.randomUUID() + action, body), 404);
        assertThat(denied).isEqualTo(missing);
      }
      assertThat(send(REQUESTER, path + "/grant", APPROVE).statusCode()).isEqualTo(403);
      assertThat(result(get(OUTSIDER, "/consent/requests"), 200).get("items").size()).isZero();
      assertThat(result(get(OWNER, "/consent/requests"), 200).at("/items/0/status").asText()).isEqualTo("pending");
      assertNoApproval();
    } finally {
      database.update("DELETE FROM notifications WHERE user_id=?", outsider);
      database.update("DELETE FROM users WHERE id=?", outsider);
    }
  }

  @Test void unknownOwnerReturnsOnlyADenialWithoutACommandKey() throws Exception {
    String body = """
        {"ownerUserId":"missing_%s","field":"phone"}
        """.formatted(ownerName);
    var decision = result(send(REQUESTER, "/consent/can-view", body, null), 201);
    assertThat(decision).isEqualTo(json.createObjectNode().put("allowed", false));
  }

  @DisplayName("TC-REL-004-A A lost sharing request stays closed when the connection is blocked")
  @Test void lostRequestCannotReopenSharingAfterBlock() throws Exception {
    String body = requestBody(ownerName), key = newCommandKey();
    loseReply(REQUESTER, REQUEST, body, key, 201);
    var pending = result(get(REQUESTER, "/consent/requests"), 200).at("/items/0");
    assertThat(pending.get("status").asText()).isEqualTo("pending");
    result(post(OWNER, "/connections/" + edge + "/block"), 201);
    var replay = result(send(REQUESTER, REQUEST, body, key), 201);
    assertThat(replay.get("id")).isEqualTo(pending.get("id"));
    assertThat(replay.get("status").asText()).isEqualTo("closed");
    assertThat(result(get(OWNER, "/consent/requests"), 200).at("/items/0")).isEqualTo(replay);
    assertThat(count("SELECT count(*) FROM pii_access_requests WHERE connection_id=?", edge)).isOne();
    oneEffect(requester, owner, "pii_access_requested", "consent_request_received", replay.get("id").asText());
    assertNoApproval();
  }

  @DisplayName("TC-REL-004-A Lost grant and revoke replies recover current permission without repeating effects")
  @Test void concurrentDeliveryAndLostRepliesPreserveTheFirstRequestGrantAndRevocation() throws Exception {
    String body = requestBody(ownerName), requestKey = newCommandKey();
    assertThat(send(REQUESTER, REQUEST, body, null).statusCode()).isEqualTo(400);
    var deliveries = race(() -> send(REQUESTER, REQUEST, body, requestKey),
                          () -> send(REQUESTER, REQUEST, body, requestKey));
    var pending = result(deliveries.getFirst(), 201);
    assertThat(result(deliveries.getLast(), 201)).isEqualTo(pending);
    assertThat(send(REQUESTER, REQUEST, body.replace("Arrange", "Change"), requestKey).statusCode()).isEqualTo(409);
    String request = pending.get("id").asText();
    String grantPath = "/consent/" + request + "/grant", grantKey = newCommandKey();
    assertThat(send(OWNER, grantPath, APPROVE, null).statusCode()).isEqualTo(400);
    loseReply(OWNER, grantPath, APPROVE, grantKey, 201);
    var grant = result(get(OWNER, "/consent/grants"), 200).at("/items/0");
    assertThat(grant.get("status").asText()).isEqualTo("active");
    assertThat(result(send(OWNER, grantPath, APPROVE, grantKey), 201)).isEqualTo(grant);
    assertThat(send(OWNER, grantPath, APPROVE.replace("phone", "email"), grantKey).statusCode()).isEqualTo(409);
    String grantId = grant.get("id").asText();
    String revokePath = "/consent/" + grantId + "/revoke", revokeKey = newCommandKey();
    assertThat(send(OWNER, revokePath, STOP, null).statusCode()).isEqualTo(400);
    loseReply(OWNER, revokePath, STOP, revokeKey, 201);
    var revoked = result(get(OWNER, "/consent/grants"), 200).at("/items/0");
    assertThat(revoked.get("id").asText()).isEqualTo(grantId);
    assertThat(revoked.get("status").asText()).isEqualTo("revoked");
    assertThat(revoked.get("revokedAt").isTextual()).isTrue();
    assertThat(revoked.get("revokeReason").asText()).isEqualTo("Fixture visit finished");
    String replacement = STOP.replace("finished", "cancelled");
    assertThat(send(OWNER, revokePath, replacement, revokeKey).statusCode()).isEqualTo(409);
    assertThat(send(OWNER, revokePath, replacement).statusCode()).isEqualTo(409);
    assertThat(result(send(OWNER, revokePath, STOP, revokeKey), 201)).isEqualTo(revoked);
    assertThat(result(send(OWNER, grantPath, APPROVE, grantKey), 201)).isEqualTo(revoked);
    var peerHistory = result(get(REQUESTER, "/consent/grants"), 200).at("/items/0");
    assertThat(peerHistory.get("revokedAt")).isEqualTo(revoked.get("revokedAt"));
    assertThat(peerHistory.get("revokeReason").isNull()).isTrue();
    assertThat(peerHistory.toString()).doesNotContain("Fixture visit finished");
    assertThat(count("SELECT count(*) FROM pii_access_requests WHERE connection_id=?", edge)).isOne();
    assertThat(count("SELECT count(*) FROM pii_consent_grants WHERE connection_id=?", edge)).isOne();
    assertThat(count("SELECT count(*) FROM command_receipts WHERE actor_id IN (?,?)", owner, requester)).isEqualTo(3);
    oneEffect(requester, owner, "pii_access_requested", "consent_request_received", request);
    oneEffect(owner, requester, "pii_access_granted", "consent_grant_received", grantId);
    oneEffect(owner, requester, "pii_access_revoked", "consent_grant_revoked", grantId);
    database.update("DELETE FROM policy_acceptances WHERE user_id=? AND document_type='terms'", owner);
    var denied = send(OWNER, revokePath, STOP, revokeKey);
    assertThat(denied.statusCode()).isEqualTo(403);
    assertThat(denied.body()).doesNotContain(grantId, "Fixture visit finished", "Arrange fixture visit");
  }

  @DisplayName("TC-REL-004-A Lost sharing declines and withdrawals reconcile to one decision and notice")
  @ParameterizedTest @ValueSource(strings = {"decline", "withdraw"})
  void onlyTheRightActorCanResolveAPendingRequest(String action) throws Exception {
    String id = requestId(), path = "/consent/" + id + "/" + action, key = newCommandKey();
    boolean decline = action.equals("decline");
    String actor = decline ? OWNER : REQUESTER;
    assertThat(send(actor, path, "{}", null).statusCode()).isEqualTo(400);
    assertThat(post(decline ? REQUESTER : OWNER, path).statusCode()).isEqualTo(403);
    loseReply(actor, path, "{}", key, 200);
    var resolved = result(get(actor, "/consent/requests"), 200).at("/items/0");
    assertThat(resolved.get("id").asText()).isEqualTo(id);
    assertThat(resolved.get("status").asText()).isEqualTo(decline ? "rejected" : "cancelled");
    assertThat(resolved.get("resolvedAt").isTextual()).isTrue();
    assertThat(result(send(actor, path, "{}", key), 200)).isEqualTo(resolved);
    assertThat(send(actor, "/consent/" + UUID.randomUUID() + "/" + action, "{}", key).statusCode()).isEqualTo(409);
    assertThat(send(OWNER, "/consent/" + id + "/grant", APPROVE).statusCode()).isEqualTo(409);
    for (String viewer : List.of(OWNER, REQUESTER)) {
      assertThat(result(get(viewer, "/consent/requests"), 200).at("/items/0")).isEqualTo(resolved);
    }
    assertNoApproval();
    if (decline) oneEffect(owner, requester, "pii_access_declined", "consent_request_declined", id);
    else oneEffect(requester, owner, "pii_access_withdrawn", "consent_request_withdrawn", id);
  }

  @Test
  @DisplayName("TC-CON-002-A A grant cannot substitute a different purpose or consume the pending request")
  void approvalBindsTheOriginalPurpose() throws Exception {
    String path = "/consent/" + requestId() + "/grant";
    String key = newCommandKey();
    for (String changed : List.of("Arrange  fixture visit", "arrange fixture visit", "Other use", "Arrange fixture visit!")) {
      String body = APPROVE.replace("Arrange fixture visit", changed);
      var refusal = result(send(OWNER, path, body, key), 409);
      assertThat(refusal.path("code").asText()).isEqualTo("CONSENT_PURPOSE_MISMATCH");
      assertThat(refusal.toString()).doesNotContain(changed, "Arrange fixture visit");
      assertThat(count("SELECT count(*) FROM command_receipts WHERE command_key=?", key)).isZero();
      assertNoApproval();
    }
    var pending = result(get(OWNER, "/consent/requests"), 200).at("/items/0");
    assertThat(pending.path("status").asText()).isEqualTo("pending");
    assertThat(pending.get("resolvedAt").isNull()).isTrue();
    String padded = APPROVE.replace("Arrange fixture visit", "\uFEFFArrange fixture visit\u00a0");
    var grant = result(send(OWNER, path, padded, key), 201);
    assertThat(grant.path("purpose").asText()).isEqualTo("Arrange fixture visit");
    assertThat(result(send(OWNER, path, APPROVE, key), 201)).isEqualTo(grant);
    result(send(OWNER, path, APPROVE.replace("Arrange fixture visit", "Different use"), key), 409);
    oneEffect(owner, requester, "pii_access_granted", "consent_grant_received", grant.path("id").asText());
    assertThat(database.queryForObject("""
        SELECT purpose FROM audit_events WHERE actor_user_id=? AND event_type='pii_access_granted'
        """, String.class, owner)).isEqualTo("Arrange fixture visit");
  }

  @Test
  @DisplayName("TC-CON-002-B Concurrent approval with a changed purpose never wins")
  void onlyTheMatchingPurposeCanWin() throws Exception {
    String path = "/consent/" + requestId() + "/grant";
    var replies = race(() -> send(OWNER, path, APPROVE.replace("Arrange fixture visit", "Different use")),
        () -> send(OWNER, path, APPROVE));
    result(replies.getFirst(), 409);
    var grant = result(replies.getLast(), 201);
    assertThat(grant.path("purpose").asText()).isEqualTo("Arrange fixture visit");
    oneEffect(owner, requester, "pii_access_granted", "consent_grant_received", grant.path("id").asText());
  }

  @Test void withdrawalAndApprovalCommitOnlyOneDecision() throws Exception {
    String path = "/consent/" + requestId();
    var replies = race(() -> send(OWNER, path + "/grant", APPROVE),
                       () -> post(REQUESTER, path + "/withdraw"));
    var stored = result(get(OWNER, "/consent/requests"), 200).at("/items/0");
    assertThat(stored.get("resolvedAt").isTextual()).isTrue();
    if (replies.getFirst().statusCode() == 201) {
      assertThat(replies.getLast().statusCode()).isEqualTo(409);
      assertThat(stored.get("status").asText()).isEqualTo("approved");
      assertThat(count("SELECT count(*) FROM pii_consent_grants WHERE connection_id=? AND status='active'", edge)).isOne();
      assertThat(count("SELECT count(*) FROM notifications WHERE user_id=? AND type='consent_request_withdrawn'", owner)).isZero();
    } else {
      assertThat(replies.getFirst().statusCode()).isEqualTo(409);
      assertThat(result(replies.getLast(), 200)).isEqualTo(stored);
      assertThat(stored.get("status").asText()).isEqualTo("cancelled");
      assertNoApproval();
    }
  }

  @Test void onlyOneApprovalWinsInEachDirection() throws Exception {
    String first = requestId(), second = requestId();
    var approvals = race(() -> send(OWNER, "/consent/" + first + "/grant", APPROVE),
                         () -> send(OWNER, "/consent/" + second + "/grant", APPROVE));
    assertThat(approvals).extracting(HttpResponse::statusCode).containsExactlyInAnyOrder(201, 409);
    assertThat(count("SELECT count(*) FROM pii_access_requests WHERE connection_id=? AND status='pending'", edge)).isOne();
    String reverse = result(send(OWNER, REQUEST, requestBody(requesterName)), 201).get("id").asText();
    result(send(REQUESTER, "/consent/" + reverse + "/grant", APPROVE), 201);
    assertThat(database.queryForList("""
        SELECT owner_user_id FROM pii_consent_grants WHERE connection_id=? AND status='active'
        """, UUID.class, edge)).containsExactlyInAnyOrder(owner, requester);
    assertThat(count("SELECT count(*) FROM notifications WHERE user_id=? AND type='consent_grant_received'", requester)).isOne();
    result(post(REQUESTER, "/connections/" + edge + "/block"), 201);
    assertThat(count("SELECT count(*) FROM pii_consent_grants WHERE connection_id=? AND status='revoked'", edge)).isEqualTo(2);
    assertThat(count("SELECT count(*) FROM pii_access_requests WHERE connection_id=? AND status='approved'", edge)).isEqualTo(2);
    assertThat(count("SELECT count(*) FROM pii_access_requests WHERE connection_id=? AND status='closed'", edge)).isOne();
  }

  @Test void blockReasonStaysInAuditAndOutOfGrantHistoryAndReplay() throws Exception {
    String path = "/consent/" + requestId() + "/grant", key = newCommandKey();
    var grant = result(send(OWNER, path, APPROVE, key), 201);
    result(post(REQUESTER, "/connections/" + edge + "/block"), 201);
    var replay = result(send(OWNER, path, APPROVE, key), 201);
    assertThat(replay.get("id")).isEqualTo(grant.get("id"));
    assertThat(replay.get("status").asText()).isEqualTo("revoked");
    assertThat(replay.get("revokedAt").isTextual()).isTrue();
    assertThat(replay.get("revokeReason").isNull()).isTrue();
    for (String actor : List.of(OWNER, REQUESTER)) {
      assertThat(result(get(actor, "/consent/grants"), 200).at("/items/0")).isEqualTo(replay);
    }
    assertThat(count("""
        SELECT count(*) FROM audit_events WHERE event_type='pii_access_revoked'
          AND purpose='connection_blocked' AND metadata->>'grantId'=?
          AND metadata->>'reason'='Connection blocked by participant'
        """, grant.get("id").asText())).isOne();
    assertThat(count("""
        SELECT count(*) FROM notifications WHERE user_id IN (?,?) AND type='consent_grant_revoked'
        """, owner, requester)).isZero();
  }

  @Test void blockClosesBothDirectionsWithoutAttributingAMemberDecision() throws Exception {
    String path = "/consent/" + requestId();
    result(send(OWNER, REQUEST, requestBody(requesterName)), 201);
    result(post(OWNER, "/connections/" + edge + "/block"), 201);
    for (String actor : List.of(OWNER, REQUESTER)) {
      var history = result(get(actor, "/consent/requests"), 200).get("items");
      assertThat(history.size()).isEqualTo(2);
      for (JsonNode item : history) {
        assertThat(item.get("status").asText()).isEqualTo("closed");
        assertThat(item.get("resolvedAt").isTextual()).isTrue();
      }
    }
    assertThat(post(OWNER, path + "/decline").statusCode()).isEqualTo(409);
    assertThat(post(REQUESTER, path + "/withdraw").statusCode()).isEqualTo(409);
    assertThat(count("""
        SELECT count(*) FROM notifications WHERE user_id IN (?,?)
          AND type IN ('consent_request_declined','consent_request_withdrawn')
        """, owner, requester)).isZero();
    assertNoApproval();
  }

  private void assertNoApproval() {
    assertThat(count("SELECT count(*) FROM pii_consent_grants WHERE connection_id=?", edge)).isZero();
    assertThat(count("SELECT count(*) FROM audit_events WHERE actor_user_id=? AND event_type='pii_access_granted'", owner)).isZero();
    assertThat(count("SELECT count(*) FROM notifications WHERE user_id=? AND type='consent_grant_received'", requester)).isZero();
  }

  @ParameterizedTest @ValueSource(booleans = {true, false})
  void approvalRechecksBlockOrElapsedExpiryAfterWaitingForTheRelationship(boolean block,
      @Autowired PlatformTransactionManager transactions, @Autowired ConnectionsService connections) throws Exception {
    String path = "/consent/" + requestId() + "/grant";
    if (!block) {
      // Use the same authority as expiry validation and the post-lock check below.
      // A suspended laptop can temporarily skew the Docker VM and host clocks.
      Instant expired = database.queryForObject("SELECT clock_timestamp() - interval '1 minute'",
          java.sql.Timestamp.class).toInstant();
      assertThat(send(OWNER, path, timedApproval(expired)).statusCode()).isEqualTo(400);
      assertNoApproval();
    }
    try (var pool = Executors.newSingleThreadExecutor()) {
      var pending = new TransactionTemplate(transactions).execute(status -> {
        int blocker = database.queryForObject("SELECT pg_backend_pid() FROM connections WHERE id=? FOR UPDATE",
            Integer.class, edge);
        if (block) connections.decide(edge.toString(), requester.toString(), "blocked");
        Instant expiry = database.queryForObject("SELECT clock_timestamp() + interval '2 seconds'",
            java.sql.Timestamp.class).toInstant();
        var attempt = pool.submit(() -> send(OWNER, path, block ? APPROVE : timedApproval(expiry)));
        // Wait for PostgreSQL to confirm contention before committing the block or crossing expiry.
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(3);
        while (!attempt.isDone() && System.nanoTime() < deadline) {
          if (Boolean.TRUE.equals(database.queryForObject("""
              SELECT (? OR clock_timestamp() >= cast(? AS timestamptz))
                 AND EXISTS (SELECT FROM pg_locks WHERE NOT granted AND ? = ANY(pg_blocking_pids(pid)))
              """, Boolean.class, block, expiry.toString(), blocker))) {
            return attempt;
          }
          LockSupport.parkNanos(TimeUnit.MILLISECONDS.toNanos(25));
        }
        throw new AssertionError("Approval did not wait for the relationship");
      });
      var reply = pending.get(5, TimeUnit.SECONDS);
      assertThat(reply.statusCode()).isEqualTo(409);
    }
    var state = result(get(OWNER, "/consent/requests"), 200).at("/items/0/status").asText();
    assertThat(state).isEqualTo(block ? "closed" : "pending");
    assertNoApproval();
  }

  private String timedApproval(Instant expiry) {
    return """
        {"grantedFields":["phone"],"purpose":"Arrange fixture visit","expiresAt":"%s"}
        """.formatted(expiry);
  }
}
