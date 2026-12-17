package com.illamhelp.api;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.when;

import com.fasterxml.jackson.databind.JsonNode;
import com.illamhelp.api.consent.OpaService;
import com.illamhelp.api.profiles.ProfilesService;
import java.net.http.HttpResponse;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.test.context.bean.override.mockito.MockitoBean;

@EnabledIfEnvironmentVariable(named = "PEOPLE_TEST_DB_PORT", matches = "[0-9]+")
class DashboardContactHttpTest extends MemberHttpContract {
  private static final String WEB = "illamhelp-member-web", PHONE = "illamhelp-member-android", IOS = "illamhelp-member-ios";
  private static final String DASHBOARD = "/profiles/me/dashboard";
  private final UUID owner = UUID.randomUUID(), viewer = UUID.randomUUID(), edge = UUID.randomUUID();
  private final String prefix = "contact" + owner.toString().substring(0, 8);
  private final String ownerName = prefix + "owner";
  private final List<UUID> members = new ArrayList<>(List.of(owner, viewer));
  @Autowired ProfilesService profiles;
  @MockitoBean OpaService policy;

  @BeforeEach void members() {
    member(owner, ownerName, "Owner");
    member(viewer, prefix + "viewer", "Viewer");
    identity(owner, WEB);
    identity(viewer, PHONE);
    identity(viewer, IOS);
    database.update("""
        INSERT INTO connections(id,user_a_id,user_b_id,requested_by_user_id,status,requested_at,decided_at)
        VALUES (?,least(?,?),greatest(?,?),?,'accepted',now() - interval '1 year',now() - interval '1 year')
        """, edge, owner, viewer, owner, viewer, owner);
  }

  @AfterEach void cleanup() {
    database.update("DELETE FROM notifications WHERE user_id IN (?,?)", owner, viewer);
    database.update("DELETE FROM users WHERE id = ANY(?)", (Object) members.toArray(UUID[]::new));
  }

  private JsonNode result(HttpResponse<String> response, int expected) throws Exception {
    assertThat(response.statusCode()).as(response.body()).isEqualTo(expected);
    return json.readTree(response.body());
  }

  private JsonNode read(String token, String path) throws Exception {
    return result(get(token, path), 200);
  }

  private void connect(int n, String status, boolean sentByOwner) {
    UUID peer = UUID.randomUUID();
    members.add(peer);
    member(peer, prefix + n, "Neighbour");
    database.update("""
        INSERT INTO connections(user_a_id,user_b_id,requested_by_user_id,status,decided_at)
        VALUES (least(?,?),greatest(?,?),?,cast(? as connection_status),CASE WHEN ? THEN NULL ELSE now() END)
        """, owner, peer, owner, peer, sentByOwner ? owner : peer, status, status.equals("pending"));
  }

  @Test void dashboardMatchesAcceptedAndIncomingListsAndExpiresGrantsAtReadTime() throws Exception {
    connect(1,"declined",true);
    connect(2,"blocked",true);
    connect(3,"pending",false);
    connect(4,"pending",true);
    UUID grant = UUID.randomUUID();
    database.update("""
        INSERT INTO pii_consent_grants(id,owner_user_id,grantee_user_id,connection_id,granted_fields,purpose,granted_at,expires_at)
        VALUES (?,?,?,?,ARRAY['phone'],'Visit',now()-interval '2 hours',now()-interval '1 hour')
        """, grant, owner, viewer, edge);
    var counts = read(WEB, DASHBOARD).get("metrics");
    assertThat(counts.get("totalConnections").asInt()).isEqualTo(1).isEqualTo(read(WEB, "/people/accepted").get("items").size());
    assertThat(counts.get("pendingConnections").asInt()).isEqualTo(1).isEqualTo(read(WEB, "/people/incoming").get("items").size());
    assertThat(read(WEB, "/people/sent").get("items").size()).isOne();
    assertThat(counts.get("activeConsentGrants").asInt()).isZero();
    for (String client : List.of(WEB, PHONE, IOS)) {
      assertThat(read(client, "/consent/grants").at("/items/0/status").asText()).isEqualTo("expired");
    }
    when(policy.canViewPii(any())).thenReturn(true);
    assertThat(read(IOS, "/profiles/" + ownerName).at("/visibility/phone").asBoolean()).isFalse();
    result(send(WEB, "/consent/" + grant + "/revoke", "{\"reason\":\"Finished\"}"), 409);
    assertThat(read(PHONE, "/notifications").get("items").size()).isZero();
  }

  @Test void recentPostsOpenByIdWithDeterministicTiesAndKeepCancelledHistory() throws Exception {
    database.update("""
        INSERT INTO jobs(seeker_user_id,category,title,description,location_text,status,created_at)
        SELECT ?, 'Repair', 'Job '||n, 'Fixture', 'Pune', 'cancelled', now()
        FROM generate_series(1,4) AS n
        """, owner);
    var expected = database.queryForList("SELECT id::text FROM jobs WHERE seeker_user_id=? ORDER BY id DESC LIMIT 3", String.class, owner);
    var dashboard = read(WEB, DASHBOARD);
    assertThat(dashboard.at("/metrics/totalJobs").asInt()).isEqualTo(4);
    assertThat(dashboard.get("recentJobs").size()).isEqualTo(3);
    for (int i = 0; i < 3; i++) {
      String id = dashboard.at("/recentJobs/" + i + "/id").asText();
      assertThat(id).isEqualTo(expected.get(i));
      assertThat(read(WEB, "/jobs/" + id).get("status").asText()).isEqualTo("cancelled");
      result(get(PHONE, "/jobs/" + id), 404);
    }
  }

  @Test void olderRecipientAndTiedRequestAndGrantHistoriesRemainReachable() throws Exception {
    for (int i = 0; i < 101; i++) connect(i, i < 20 ? "accepted" : "declined", true);
    var first = read(WEB, "/people/accepted");
    assertThat(first.get("items").size()).isEqualTo(20);
    assertThat(first.toString()).doesNotContain(edge.toString());
    var last = read(WEB, "/people/accepted?cursor=" + first.get("nextCursor").asText());
    assertThat(last.at("/items/0/id").asText()).isEqualTo(edge.toString());
    assertThat(last.at("/items/0/displayName").asText()).isEqualTo("Viewer");
    assertThat(last.toString()).doesNotContain("emailMasked", "phoneMasked", "verificationRequestId");
    database.update("""
        WITH requests AS (
          INSERT INTO pii_access_requests(requester_user_id,owner_user_id,connection_id,requested_fields,purpose,status,created_at,resolved_at)
          SELECT ?,?,?,ARRAY['alternate_phone'],'Job visit','approved',now(),now() FROM generate_series(1,101)
          RETURNING id,owner_user_id,requester_user_id,connection_id,requested_fields,purpose
        )
        INSERT INTO pii_consent_grants(access_request_id,owner_user_id,grantee_user_id,connection_id,granted_fields,purpose,status,granted_at,revoked_at)
        SELECT id,owner_user_id,requester_user_id,connection_id,requested_fields,purpose,'revoked',now(),now() FROM requests
        """, viewer, owner, edge);
    for (String path : List.of("/consent/requests", "/consent/grants")) {
      for (String suffix : List.of("", "?limit=100", "?limit=101")) {
        var page = read(PHONE, path + suffix);
        int limit = suffix.isEmpty() ? 50 : 100;
        assertThat(page.get("items").size()).isEqualTo(limit);
        var ids = new ArrayList<String>();
        for (int i = 0; i < 3; i++) {
          for (var item : page.get("items")) {
            assertThat(item.get("ownerUserId").asText()).isEqualTo(ownerName);
            ids.add(item.get("id").asText());
          }
          if (page.get("nextCursor").isNull()) break;
          page = read(IOS, path + "?limit=" + limit + "&cursor=" + page.get("nextCursor").asText());
        }
        assertThat(ids).hasSize(101).doesNotHaveDuplicates().isSortedAccordingTo(java.util.Comparator.reverseOrder());
      }
    }
  }

  @ParameterizedTest
  @ValueSource(booleans = {false, true})
  void acceptedMemberUsesPublicUsernameEvenWhenItMatchesAnotherSubject(boolean uuidShaped) throws Exception {
    String username = uuidShaped ? viewer.toString() : prefix + "x".repeat(40 - prefix.length());
    database.update("UPDATE users SET username = ? WHERE id = ?", username, owner);
    profiles.updateOwnProfile(owner.toString(), new ProfilesService.UpdateProfileRequest(null, null, "Pune", null,
        null, null, "+910000000001", null, null, profiles.getOwnProfile(owner.toString()).editToken(), null, null));
    when(policy.canViewPii(any())).thenReturn(true);

    var peer = read(PHONE, "/people/accepted").at("/items/0");
    String publicId = peer.get("requestedByUserId").asText();
    assertThat(publicId).isEqualTo(username);
    var before = read(IOS, "/profiles/" + publicId);
    assertThat(before.get("firstName").asText()).isEqualTo("Owner");
    assertThat(before.at("/visibility/phone").asBoolean()).isFalse();
    String body = """
        {"ownerUserId":"%s","connectionId":"%s","requestedFields":["phone"],"purpose":"Arrange the booking"}
        """;
    String check = """
        {"ownerUserId":"%s","field":"phone"}
        """;
    result(send(PHONE, "/consent/request-access", body.formatted(owner, edge)), 409);
    var request = result(send(PHONE, "/consent/request-access", body.formatted(publicId, peer.get("id").asText())), 201);
    assertThat(request.get("ownerUserId").asText()).isEqualTo(publicId);
    result(send(WEB, "/consent/" + request.get("id").asText() + "/grant", """
        {"grantedFields":["phone"],"purpose":"Arrange the booking"}
        """), 201);
    assertThat(result(send(IOS, "/consent/can-view", check.formatted(publicId)), 201).get("allowed").asBoolean()).isTrue();
    assertThat(read(PHONE, "/profiles/" + publicId).at("/contact/phone").asText()).isEqualTo("+910000000001");
    assertThat(result(send(IOS, "/consent/can-view", check.formatted(owner)), 201).get("allowed").asBoolean()).isFalse();
    result(get(PHONE, "/profiles/" + owner), 404);
  }

  @Test void consentRejectsNamesBeyondThePublicUsernameLimit() throws Exception {
    String tooLong = "x".repeat(41);
    result(send(PHONE, "/consent/request-access", """
        {"ownerUserId":"%s","connectionId":"%s","requestedFields":["phone"],"purpose":"Arrange the booking"}
        """.formatted(tooLong, edge)), 400);
    result(send(IOS, "/consent/can-view", """
        {"ownerUserId":"%s","field":"phone"}
        """.formatted(tooLong)), 400);
  }

  @ParameterizedTest
  @CsvSource({"email,email", "phone,phone", "alternate_phone,alternatePhone", "full_address,fullAddress"})
  void eachPermissionRevealsExactlyTheSelectedField(String field, String visible) throws Exception {
    var values = Map.of("email","owner@example.test","phone","+910000000001","alternatePhone","+910000000002","fullAddress","Test lane in Pune");
    profiles.updateOwnProfile(owner.toString(), new ProfilesService.UpdateProfileRequest(null, null, "Pune", null,
        null, values.get("email"), values.get("phone"), values.get("alternatePhone"), values.get("fullAddress"),
        profiles.getOwnProfile(owner.toString()).editToken(), null, null));
    database.update("UPDATE profiles SET rating_average=5, rating_count=0 WHERE user_id=?",owner);
    when(policy.canViewPii(any())).thenReturn(true);
    var request = result(send(PHONE, "/consent/request-access", """
        {"ownerUserId":"%s","connectionId":"%s","requestedFields":["%s"],"purpose":"Arrange the booking"}
        """.formatted(ownerName,edge,field)), 201);
    assertThat(read(WEB, DASHBOARD).at("/metrics/consentRequests").asInt()).isOne();
    assertThat(read(IOS, DASHBOARD).at("/metrics/consentRequests").asInt()).isZero();
    var grant = result(send(WEB, "/consent/" + request.get("id").asText() + "/grant", """
        {"grantedFields":["%s"],"purpose":"Arrange the booking"}
        """.formatted(field)), 201);
    var dashboard = read(WEB, DASHBOARD);
    assertThat(dashboard.at("/metrics/consentRequests").asInt()).isZero();
    assertThat(dashboard.at("/metrics/activeConsentGrants").asInt()).isOne();
    var profile = read(IOS,"/profiles/" + ownerName);
    assertThat(profile.get("ratingAverage").isNull()).isTrue();
    assertThat(profile.toString()).doesNotContain("documentMediaIds", "documentType", "reviewerNotes");
    for (var entry : values.entrySet()) {
      var key = entry.getKey();
      assertThat(profile.at("/visibility/" + key).asBoolean()).isEqualTo(key.equals(visible));
      assertThat(profile.at("/contact/" + key).asText(null)).isEqualTo(key.equals(visible) ? entry.getValue() : null);
    }
    result(send(WEB, "/consent/" + grant.get("id").asText() + "/revoke", "{\"reason\":\"Finished\"}"),201);
    assertThat(read(PHONE,"/profiles/" + ownerName).at("/contact/" + visible).isNull()).isTrue();
  }
}
