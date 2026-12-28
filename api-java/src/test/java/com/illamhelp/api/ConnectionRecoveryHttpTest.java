package com.illamhelp.api;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.when;

import com.fasterxml.jackson.databind.JsonNode;
import com.illamhelp.api.consent.OpaService;
import java.net.http.HttpResponse;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;

@EnabledIfEnvironmentVariable(named = "PEOPLE_TEST_DB_PORT", matches = "[0-9]+")
class ConnectionRecoveryHttpTest extends MemberHttpContract {
  private static final String WEB = "illamhelp-member-web";
  private static final String ANDROID = "illamhelp-member-android";
  private static final String IOS = "illamhelp-member-ios";
  private static final String REQUEST = "/connections/request";
  private static final String BLOCK = "/people/block";
  private final UUID sender = UUID.randomUUID(), recipient = UUID.randomUUID();
  private final String senderName = "sender_" + sender.toString().substring(0, 8);
  private final String recipientName = "invitee_" + recipient.toString().substring(0, 8);
  private final String invitation = "{\"targetUserId\":\"" + recipientName + "\"}";
  private final String targetSender = "{\"targetUserId\":\"" + senderName + "\"}";
  @MockitoBean OpaService policy;

  @BeforeEach void members() {
    member(recipient, recipientName, "Recipient");
    member(sender, senderName, "Sender");
    identity(recipient, WEB);
    identity(sender, ANDROID);
    identity(sender, IOS);
  }

  @AfterEach void cleanup() {
    database.update("DELETE FROM notifications WHERE user_id IN (?,?)", recipient, sender);
    database.update("DELETE FROM users WHERE id IN (?,?)", recipient, sender);
  }

  private JsonNode result(HttpResponse<String> response, int status) throws Exception {
    assertThat(response.statusCode()).as(response.body()).isEqualTo(status);
    return json.readTree(response.body());
  }

  private JsonNode relationship(String token, String expected) throws Exception {
    var items = result(get(token, "/connections"), 200).get("items");
    assertThat(items.size()).isOne();
    assertThat(items.get(0).get("status").asText()).isEqualTo(expected);
    return items.get(0);
  }

  private void assertEvents(String edge, String... expected) {
    assertThat(database.queryForList("""
        SELECT event_type FROM audit_events WHERE metadata->>'connectionId' = ?
        """, String.class, edge)).containsExactlyInAnyOrder(expected);
  }

  private void assertNotices(UUID user, String... expected) {
    assertThat(database.queryForList("SELECT type::text FROM notifications WHERE user_id = ?",
        String.class, user)).containsExactlyInAnyOrder(expected);
  }

  private void assertDecisionLog(String... expected) {
    assertThat(database.queryForList("""
        SELECT metadata->>'allowed' FROM audit_events WHERE actor_user_id=? AND target_user_id=?
          AND event_type='pii_access_checked' AND metadata->>'field'='phone'
        """, String.class, sender, recipient)).containsExactlyInAnyOrder(expected);
  }

  @ParameterizedTest
  @ValueSource(ints = {3, 40, 41, 64})
  @DisplayName("TC-IDN-004-A A member ID round trips through lookup, invitation and consent without truncation")
  void publicIdBoundaries(int size) throws Exception {
    String handle = "x" + "a".repeat(size - 2) + "-";
    database.update("UPDATE users SET username=? WHERE id=?", handle, recipient);
    String query = handle.toUpperCase(java.util.Locale.ROOT);
    var lookup = result(get(IOS, "/people/members?q=" + query), 200);
    assertThat(lookup.path("items").findValuesAsText("userId")).contains(handle);
    assertThat(get(IOS, "/profiles/" + query).statusCode()).isEqualTo(200);
    String target = json.createObjectNode().put("targetUserId", query).toString();
    var pending = result(send(ANDROID, REQUEST, target), 201);
    assertThat(List.of(pending.get("userAId").asText(), pending.get("userBId").asText())).contains(handle);
    String edge = pending.get("id").asText();
    result(send(WEB, "/connections/" + pending.get("invitationId").asText() + "/accept", "{}"), 201);
    var request = result(send(ANDROID, "/consent/request-access", """
        {"ownerUserId":"%s","connectionId":"%s","requestedFields":["phone"],"purpose":"Arrange fixture visit"}
        """.formatted(query, edge)), 201);
    assertThat(request.path("ownerUserId").asText()).isEqualTo(handle);
    String check = json.createObjectNode().put("ownerUserId", query).put("field", "phone").toString();
    assertThat(result(send(IOS, "/consent/can-view", check, null), 201).get("allowed").booleanValue()).isFalse();
    result(send(WEB, "/consent/" + request.get("id").asText() + "/grant", """
        {"grantedFields":["phone"],"purpose":"Arrange fixture visit"}
        """), 201);
    when(policy.canViewPii(any())).thenReturn(true);
    assertThat(result(send(IOS, "/consent/can-view", check, null), 201).get("allowed").booleanValue()).isTrue();
    result(send(ANDROID, BLOCK, target), 200);
    assertThat(send(IOS, REQUEST, target).statusCode()).isEqualTo(404);
    assertThat(result(send(IOS, "/consent/can-view", check, null), 201).get("allowed").booleanValue()).isFalse();
    assertThat(result(get(IOS, "/people/members?q=" + query), 200).path("items").findValuesAsText("userId"))
        .doesNotContain(handle);
  }

  @Test
  @DisplayName("TC-IDN-004-A A UUID-shaped invitation only targets its public handle owner")
  void uuidShapedHandle() throws Exception {
    String key = recipient.toString();
    String body = json.createObjectNode().put("targetUserId", key).toString();
    assertThat(send(ANDROID, REQUEST, body).statusCode()).isEqualTo(404);
    var other = UUID.randomUUID();
    try {
      member(other, key, "Public handle");
      result(send(ANDROID, REQUEST, body), 201);
      assertNotices(other, "connection_request_received");
      assertNotices(recipient);
    } finally {
      database.update("DELETE FROM notifications WHERE user_id=?", other);
      database.update("DELETE FROM users WHERE id=?", other);
    }
  }

  @Test
  @DisplayName("TC-IDN-004-A Invalid IDs and free text cannot target an invitation or access request")
  void rejectsInvalidTargets() throws Exception {
    assertThat(send(ANDROID, REQUEST, "{}").statusCode()).isEqualTo(400);
    for (var name : List.of("ab", "A".repeat(65), "a b", "a/b", "abc ", "Kab")) {
      assertThat(send(ANDROID, REQUEST, json.createObjectNode().put("targetUserId", name).toString()).statusCode())
          .as(name).isEqualTo(400);
      assertThat(send(IOS, "/consent/request-access", """
          {"ownerUserId":"%s","connectionId":"%s","requestedFields":["phone"],"purpose":"Arrange fixture visit"}
          """.formatted(name, UUID.randomUUID())).statusCode()).isEqualTo(400);
      String check = json.createObjectNode().put("ownerUserId", name).put("field", "phone").toString();
      assertThat(send(WEB, "/consent/can-view", check, null).statusCode()).as(name).isEqualTo(400);
    }
    assertNotices(recipient);
    assertNotices(sender);
  }

  @DisplayName("TC-PPL-010-A Blocking a stranger is private and never creates an invitation")
  @Test void privateBlockSurvivesLostReplyAndCrossDeviceRetries() throws Exception {
    var expected = json.createObjectNode().put("status", "blocked");
    String key = newCommandKey();
    loseReply(ANDROID, BLOCK, invitation, key, 200);
    assertThat(result(send(IOS, BLOCK, invitation, key), 200)).isEqualTo(expected);
    assertThat(result(send(IOS, BLOCK, invitation), 200)).isEqualTo(expected);
    assertThat(send(IOS, BLOCK, targetSender, key).statusCode()).isEqualTo(409);

    var edge = relationship(ANDROID, "blocked");
    assertThat(result(get(WEB, "/connections"), 200).get("items")).isEmpty();
    assertThat(result(get(WEB, "/people/incoming"), 200).get("items")).isEmpty();
    assertThat(result(get(IOS, "/people/sent"), 200).get("items")).isEmpty();
    assertThat(result(get(WEB, "/people/members?q=" + senderName), 200).get("items")).isEmpty();
    assertThat(result(get(IOS, "/people/members?q=" + recipientName), 200).get("items")).isEmpty();
    assertThat(get(IOS, "/profiles/" + recipientName).statusCode()).isEqualTo(404);
    assertThat(get(WEB, "/profiles/" + senderName).statusCode()).isEqualTo(404);
    assertThat(send(ANDROID, REQUEST, invitation).statusCode()).isEqualTo(404);
    assertThat(send(WEB, REQUEST, targetSender).statusCode()).isEqualTo(404);
    assertThat(database.queryForObject("SELECT count(*) FROM invitation_pressure WHERE recipient_id IN (?,?)",
        Integer.class, recipient, sender)).isZero();
    assertEvents(edge.get("id").asText(), "connection_blocked");
    assertNotices(recipient);
    assertNotices(sender);
  }

  @Test void directBlockRequiresAnotherMembersPublicHandleAndACommandKey() throws Exception {
    assertThat(send(ANDROID, BLOCK, "{}", newCommandKey()).statusCode()).isEqualTo(400);
    assertThat(send(ANDROID, BLOCK, invitation, null).statusCode()).isEqualTo(400);
    assertThat(send(ANDROID, BLOCK, targetSender).statusCode()).isEqualTo(400);
    assertThat(send(ANDROID, BLOCK, "{\"targetUserId\":\"" + recipient + "\"}").statusCode()).isEqualTo(404);
    database.update("UPDATE users SET role='support' WHERE id=?", recipient);
    assertThat(send(IOS, BLOCK, invitation).statusCode()).isEqualTo(404);
    assertThat(result(get(IOS, "/connections"), 200).get("items")).isEmpty();
    assertNotices(recipient);
  }

  @ParameterizedTest @ValueSource(booleans = {true, false})
  void blockingAnIncomingOrDeclinedInvitationPreventsReplayAndReinvitation(boolean decline) throws Exception {
    String key = newCommandKey();
    var request = result(send(ANDROID, REQUEST, invitation, key), 201);
    String path = "/connections/" + request.get("invitationId").asText();
    if (decline) result(post(WEB, path + "/decline"), 201);
    result(send(WEB, BLOCK, targetSender), 200);
    assertThat(relationship(WEB, "blocked").get("id")).isEqualTo(request.get("id"));
    assertThat(result(get(IOS, "/connections"), 200).get("items")).isEmpty();
    assertThat(send(IOS, REQUEST, invitation, key).statusCode()).isEqualTo(404);
    assertThat(send(IOS, REQUEST, invitation).statusCode()).isEqualTo(404);
    assertThat(post(WEB, path + "/accept").statusCode()).isEqualTo(400);
    assertNotices(recipient, "connection_request_received");
    if (decline) assertNotices(sender, "connection_request_declined");
    else assertNotices(sender);
  }

  @DisplayName("TC-REL-004-A A lost block reply invalidates past invitations and a lost positive contact check")
  @ParameterizedTest @ValueSource(booleans = {true, false})
  void invitationAndSharingRecoveryRespectCurrentBlock(boolean byHandle) throws Exception {
    String requestKey = newCommandKey();
    loseReply(ANDROID, REQUEST, invitation, requestKey, 201);
    var pending = relationship(IOS, "pending");
    assertThat(result(send(IOS, REQUEST, invitation, requestKey), 201)).isEqualTo(pending);
    String edge = pending.get("id").asText();
    String accept = "/connections/" + pending.get("invitationId").asText() + "/accept";
    String acceptKey = newCommandKey();
    loseReply(WEB, accept, "{}", acceptKey, 201);
    var accepted = relationship(WEB, "accepted");
    assertThat(result(send(WEB, accept, "{}", acceptKey), 201)).isEqualTo(accepted);
    assertThat(relationship(IOS, "accepted")).isEqualTo(accepted);

    var request = result(send(ANDROID, "/consent/request-access", """
        {"ownerUserId":"%s","connectionId":"%s","requestedFields":["phone"],"purpose":"Arrange fixture visit"}
        """.formatted(recipientName, edge)), 201);
    result(send(WEB, "/consent/" + request.get("id").asText() + "/grant", """
        {"grantedFields":["phone"],"purpose":"Arrange fixture visit"}
        """), 201);
    var pendingAccess = result(send(WEB, "/consent/request-access", """
        {"ownerUserId":"%s","connectionId":"%s","requestedFields":["email"],"purpose":"Confirm visit"}
        """.formatted(senderName, edge)), 201);
    when(policy.canViewPii(any())).thenReturn(true);
    String check = "{\"ownerUserId\":\"" + recipientName + "\",\"field\":\"phone\"}";
    loseReply(ANDROID, "/consent/can-view", check, null, 201);
    assertDecisionLog("true");

    String block = byHandle ? BLOCK : "/connections/" + edge + "/block", blockKey = newCommandKey();
    String body = byHandle ? invitation : "{}";
    int status = byHandle ? 200 : 201;
    loseReply(ANDROID, block, body, blockKey, status);
    var blocked = relationship(IOS, "blocked");
    assertThat(result(send(IOS, block, body, blockKey), status))
        .isEqualTo(byHandle ? json.createObjectNode().put("status", "blocked") : blocked);
    assertThat(result(get(WEB, "/connections"), 200).get("items")).isEmpty();
    assertThat(database.queryForObject("SELECT status::text FROM pii_access_requests WHERE id=?",
        String.class, UUID.fromString(pendingAccess.get("id").asText()))).isEqualTo("closed");
    assertThat(send(IOS, REQUEST, invitation, requestKey).statusCode()).isEqualTo(404);
    assertThat(send(WEB, accept, "{}", acceptKey).statusCode()).isEqualTo(404);
    assertThat(result(get(IOS, "/consent/grants"), 200).at("/items/0/status").asText()).isEqualTo("revoked");
    assertThat(result(send(IOS, "/consent/can-view", check, null), 201))
        .isEqualTo(json.createObjectNode().put("allowed", false));
    assertDecisionLog("true", "false");
    assertThat(get(IOS, "/profiles/" + recipientName).statusCode()).isEqualTo(404);
    assertEvents(edge, "connection_requested", "connection_accepted", "connection_blocked", "pii_access_revoked");
    assertNotices(recipient, "connection_request_received", "consent_request_received");
    assertNotices(sender, "connection_request_accepted", "consent_grant_received", "consent_request_received");
  }

  @DisplayName("TC-REL-004-A A lost decline or withdrawal cannot resolve a renewed invitation")
  @ParameterizedTest @ValueSource(booleans = {true, false})
  void invitationRecoveryCannotAffectReplacement(boolean withdraw) throws Exception {
    var first = result(send(ANDROID, REQUEST, invitation), 201);
    String edge = first.get("id").asText();
    String decision = "/connections/" + first.get("invitationId").asText() + "/decline";
    String actor = withdraw ? ANDROID : WEB, key = newCommandKey();
    loseReply(actor, decision, "{}", key, 201);
    var resolved = relationship(actor, "declined");
    assertThat(result(send(actor, decision, "{}", key), 201)).isEqualTo(resolved);

    var renewed = result(send(ANDROID, REQUEST, invitation), 201);
    assertThat(renewed.get("id").asText()).isEqualTo(edge);
    assertThat(renewed.get("invitationId")).isNotEqualTo(first.get("invitationId"));
    assertThat(send(actor, decision, "{}", key).statusCode()).isEqualTo(404);
    assertThat(relationship(WEB, "pending")).isEqualTo(renewed);
    assertEvents(edge, "connection_requested", "connection_requested",
        withdraw ? "connection_withdrawn" : "connection_declined");
    assertNotices(recipient, "connection_request_received", "connection_request_received");
    if (withdraw) assertNotices(sender);
    else assertNotices(sender, "connection_request_declined");
  }
}
