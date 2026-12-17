package com.illamhelp.api;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.when;

import com.fasterxml.jackson.databind.JsonNode;
import com.illamhelp.api.consent.OpaService;
import java.net.http.HttpResponse;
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
  private final UUID sender = UUID.randomUUID(), recipient = UUID.randomUUID();
  private final String recipientName = "invitee_" + recipient.toString().substring(0, 8);
  private final String invitation = "{\"targetUserId\":\"" + recipientName + "\"}";
  @MockitoBean OpaService policy;

  @BeforeEach void members() {
    member(recipient, recipientName, "Recipient");
    member(sender, "sender_" + sender.toString().substring(0, 8), "Sender");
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

  @DisplayName("TC-REL-004-A A lost block reply invalidates past invitations and a lost positive contact check")
  @Test void invitationAndSharingRecoveryRespectCurrentBlock() throws Exception {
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
    when(policy.canViewPii(any())).thenReturn(true);
    String check = "{\"ownerUserId\":\"" + recipientName + "\",\"field\":\"phone\"}";
    loseReply(ANDROID, "/consent/can-view", check, null, 201);
    assertDecisionLog("true");

    String block = "/connections/" + edge + "/block", blockKey = newCommandKey();
    loseReply(ANDROID, block, "{}", blockKey, 201);
    var blocked = relationship(IOS, "blocked");
    assertThat(result(send(IOS, block, "{}", blockKey), 201)).isEqualTo(blocked);
    assertThat(send(IOS, REQUEST, invitation, requestKey).statusCode()).isEqualTo(404);
    assertThat(send(WEB, accept, "{}", acceptKey).statusCode()).isEqualTo(404);
    assertThat(result(get(IOS, "/consent/grants"), 200).at("/items/0/status").asText()).isEqualTo("revoked");
    assertThat(result(send(IOS, "/consent/can-view", check, null), 201))
        .isEqualTo(json.createObjectNode().put("allowed", false));
    assertDecisionLog("true", "false");
    assertThat(get(IOS, "/profiles/" + recipientName).statusCode()).isEqualTo(404);
    assertEvents(edge, "connection_requested", "connection_accepted", "connection_blocked", "pii_access_revoked");
    assertNotices(recipient, "connection_request_received", "consent_request_received");
    assertNotices(sender, "connection_request_accepted", "consent_grant_received");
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
