package com.illamhelp.api;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.when;

import com.fasterxml.jackson.databind.JsonNode;
import com.illamhelp.api.consent.OpaService;
import java.net.http.HttpResponse;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.test.context.bean.override.mockito.MockitoBean;

// TC-PRF-009-A/B and TC-CON-009-A. The two owner clients share a database identity.
@EnabledIfEnvironmentVariable(named = "PEOPLE_TEST_DB_PORT", matches = "[0-9]+")
class ProfileSharingHttpTest extends MemberHttpContract {
  private static final String WEB = "illamhelp-member-web", ANDROID = "illamhelp-member-android", IOS = "illamhelp-member-ios";
  private static final String ME = "/profiles/me", IMPACT = ME + "/sharing-impact?fields=";
  private static final String PHONE = "+910000001234", NEW_PHONE = "+910000005678";
  private static final String ADDRESS = "Private lane in Pune", PURPOSE = "Private visit notes";
  private final UUID owner = UUID.randomUUID(), viewer = UUID.randomUUID(), edge = UUID.randomUUID();
  private final String ownerName = "owner_" + owner.toString().substring(0, 8);
  private final String viewerName = "peer_" + viewer.toString().substring(0, 8);
  private final List<UUID> members = new ArrayList<>(List.of(owner, viewer));
  @MockitoBean OpaService policy;

  @BeforeEach void setup() {
    member(owner, ownerName, "Owner");
    member(viewer, viewerName, "Viewer");
    identity(owner, WEB);
    identity(owner, ANDROID);
    identity(viewer, IOS);
    connect(viewer, edge);
    when(policy.canViewPii(any())).thenReturn(true);
  }

  private void connect(UUID peer, UUID connection) {
    database.update("""
        INSERT INTO connections(id,user_a_id,user_b_id,requested_by_user_id,status,decided_at)
        VALUES (?,least(?,?),greatest(?,?),?,'accepted',now())
        """, connection, owner, peer, owner, peer, owner);
  }

  @AfterEach void cleanup() {
    UUID[] ids = members.toArray(UUID[]::new);
    database.update("DELETE FROM notifications WHERE user_id = ANY(?)", (Object) ids);
    database.update("DELETE FROM audit_events WHERE actor_user_id = ANY(?)", (Object) ids);
    database.update("DELETE FROM users WHERE id = ANY(?)", (Object) ids);
  }

  private JsonNode result(HttpResponse<String> response, int status) throws Exception {
    assertThat(response.statusCode()).as(response.body()).isEqualTo(status);
    return json.readTree(response.body());
  }

  private JsonNode read(String token, String path) throws Exception {
    return result(get(token, path), 200);
  }

  private String editToken() throws Exception {
    String value = read(WEB, ME).path("editToken").asText();
    assertThat(UUID.fromString(value).toString()).isEqualTo(value);
    return value;
  }

  private JsonNode save(String editToken, Map<String, ?> changes, int expected) throws Exception {
    var payload = json.createObjectNode().put("editToken", editToken);
    changes.forEach((key, value) -> payload.set(key, json.valueToTree(value)));
    return result(patch(WEB, ME, payload.toString()), expected);
  }

  private JsonNode fillProfile() throws Exception {
    return save(editToken(), Map.of("lastName", "Member", "area", "Kothrud", "city", "Pune",
        "email", "member@example.test", "phone", PHONE, "alternatePhone", "+910000000002",
        "fullAddress", ADDRESS), 200);
  }

  @DisplayName("TC-PRF-008-A Null and omitted services retain the selection and invalid edits never replace it")
  @Test void validateServiceEdits() throws Exception {
    var services = java.util.stream.IntStream.rangeClosed(1, 20).mapToObj(i -> "service " + i).toList();
    JsonNode expected = json.valueToTree(services);
    var chosen = save(editToken(), Map.of("serviceCategories", services), 200);
    assertThat(chosen.get("serviceCategories")).isEqualTo(expected);
    String token = chosen.get("editToken").asText();
    for (var invalid : List.of(new String[]{"cooking", null}, new String[]{""}, new String[]{"  ", "cooking"})) {
      var rejected = save(token, Map.of("serviceCategories", invalid), 400);
      assertThat(rejected.path("code").asText()).isEqualTo("INVALID_PROFILE_EDIT");
    }
    var tooMany = new ArrayList<>(services);
    tooMany.add("one more");
    save(token, Map.of("serviceCategories", tooMany), 400);
    save(token, Map.of("clearFields", List.of("serviceCategories")), 400);
    assertThat(editToken()).isEqualTo(token);
    var unchanged = save(token, Map.of("serviceCategories", json.readTree("null")), 200);
    assertThat(unchanged.get("serviceCategories")).isEqualTo(expected);
    var moved = save(unchanged.get("editToken").asText(), Map.of("city", "Pune"), 200);
    assertThat(moved.get("serviceCategories")).isEqualTo(expected);
    String latest = moved.get("editToken").asText();
    save(latest, Map.of("serviceCategories", List.of()), 200);
    save(latest, Map.of("serviceCategories", services), 409);
    assertThat(read(ANDROID, ME).get("serviceCategories")).isEqualTo(json.createArrayNode());
  }

  // Compare the exact stored bytes, including IVs. Retaining a value must not re-encrypt it.
  private Map<String, Object> stored() {
    return database.queryForMap("""
        SELECT p.first_name, p.last_name, p.city, p.area, u.username, u.email_masked, u.phone_masked,
               encode(p.pii_email_encrypted,'hex') email, encode(p.pii_phone_encrypted,'hex') phone,
               encode(p.pii_alternate_phone_encrypted,'hex') alternate, encode(p.pii_full_address_encrypted,'hex') address
        FROM profiles p JOIN users u ON p.user_id=u.id WHERE p.user_id=?
        """, owner);
  }

  @DisplayName("TC-REL-004-A Recover a disconnected profile edit on a second client and reject stale changes")
  @Test void savedEditIsRecoveredWithoutOverwritingNewerChanges() throws Exception {
    String before = editToken();
    String draft = json.writeValueAsString(Map.of("editToken", before, "city", "Mumbai", "phone", PHONE));
    losePatchReply(WEB, ME, draft, 200);
    var stored = read(ANDROID, ME);
    assertThat(stored.at("/contact/phone").asText()).isEqualTo(PHONE);
    String saved = stored.path("editToken").asText();
    assertThat(saved).isNotBlank().isNotEqualTo(before);
    save(saved, Map.of("phone", NEW_PHONE), 200);
    assertThat(patch(WEB, ME, draft).statusCode()).isEqualTo(409);
    assertThat(read(ANDROID, ME).at("/contact/phone").asText()).isEqualTo(NEW_PHONE);
    database.update("DELETE FROM policy_acceptances WHERE user_id=? AND document_type='terms'", owner);
    var blocked = get(WEB, ME);
    assertThat(blocked.statusCode()).isEqualTo(403);
    assertThat(blocked.body()).doesNotContain(PHONE, NEW_PHONE, saved);
    assertThat(patch(WEB, ME, draft).statusCode()).isEqualTo(403);
  }

  @DisplayName("TC-INT-005-H48 TC-PRF-009-A Retain, replace and remove individual contacts")
  @Test void retainReplaceAndClearOperateIndependentlyAndNeverChangeTheAccountIdentity() throws Exception {
    var initial = fillProfile();
    var original = stored();
    assertThat(original).containsEntry("email_masked", "m***@example.test").containsEntry("phone_masked", "****1234");
    var retained = result(patch(ANDROID, ME, """
        {"editToken":"%s","city":"Mumbai","phone":null,"email":null,"lastName":null}
        """.formatted(initial.get("editToken").asText())), 200);
    assertThat(retained.at("/contact/phone").asText()).isEqualTo(PHONE);
    original.put("city", "Mumbai");
    assertThat(stored()).isEqualTo(original);

    var updated = save(editToken(), Map.of("email", "new@example.test", "clearFields", List.of("alternatePhone", "area")), 200);
    assertThat(updated.at("/contact/email").asText()).isEqualTo("new@example.test");
    assertThat(updated.at("/contact/emailMasked").asText()).isEqualTo("n***@example.test");
    var state = stored();
    assertThat(state).containsEntry("area", null).containsEntry("alternate", null)
        .containsEntry("phone", original.get("phone")).containsEntry("address", original.get("address"))
        .containsEntry("username", ownerName).containsEntry("last_name", "Member");
    assertThat(state.get("email")).isNotEqualTo(original.get("email"));
    assertThat(read(ANDROID, ME).at("/contact/alternatePhone").isNull()).isTrue();

    save(editToken(), Map.of("clearFields", List.of("lastName", "city", "email", "phone", "fullAddress")), 200);
    var reopened = read(ANDROID, ME);
    for (String field : List.of("email","phone","alternatePhone","fullAddress","emailMasked","phoneMasked")) {
      assertThat(reopened.at("/contact/" + field).isNull()).as(field).isTrue();
    }
    assertThat(stored()).containsEntry("email_masked", null).containsEntry("phone_masked", null)
        .containsEntry("phone", null).containsEntry("email", null).containsEntry("address", null)
        .containsEntry("city", null).containsEntry("last_name", null).containsEntry("username", ownerName);
    var stranger = read(IOS, "/profiles/" + ownerName);
    assertThat(stranger.at("/contact/emailMasked").isNull()).isTrue();
    assertThat(stranger.at("/contact/phoneMasked").isNull()).isTrue();
    assertThat(stranger.path("editToken").asText(null)).isNull();
  }

  @Test void invalidOrAmbiguousEditsDoNotChangeDataOrConsumeTheToken() throws Exception {
    fillProfile();
    var before = stored();
    String token = editToken();
    result(patch(WEB, ME, "{\"city\":\"Mumbai\"}"), 400);
    for (String field : List.of("firstName", "area", "lastName", "city", "phone", "email", "alternatePhone", "fullAddress")) {
      save(token, Map.of(field, "     "), 400);
    }
    for (String field : List.of("firstName", "verified", "phoneMasked", "alternate_phone", "editToken")) {
      save(token, Map.of("clearFields", List.of(field)), 400);
    }
    save(token, Map.of("phone", NEW_PHONE, "clearFields", List.of("phone")), 400);
    save(read(IOS, ME).get("editToken").asText(), Map.of("phone", NEW_PHONE), 409);
    assertThat(editToken()).isEqualTo(token);
    assertThat(stored()).isEqualTo(before);
    for (String invalid : List.of("city", "full_address", "phone,username")) {
      result(get(WEB, IMPACT + invalid), 400);
    }
  }

  @DisplayName("TC-PRF-009-B Concurrent saves keep the winning update")
  @Test void onlyOneEditorCanCommitAndTheOtherMustReload() throws Exception {
    fillProfile();
    String token = editToken();
    assertThat(read(ANDROID, ME).get("editToken").asText()).isEqualTo(token);
    var start = new CyclicBarrier(2);
    try (var pool = Executors.newVirtualThreadPerTaskExecutor()) {
      var phone = pool.submit(() -> {
        start.await(5, TimeUnit.SECONDS);
        return patch(WEB, ME, json.writeValueAsString(Map.of("editToken", token, "phone", NEW_PHONE)));
      });
      var area = pool.submit(() -> {
        start.await(5, TimeUnit.SECONDS);
        return patch(ANDROID, ME, json.writeValueAsString(Map.of("editToken", token, "area", "Baner")));
      });
      int phoneStatus = phone.get(15, TimeUnit.SECONDS).statusCode();
      int areaStatus = area.get(15, TimeUnit.SECONDS).statusCode();
      assertThat(List.of(phoneStatus, areaStatus)).containsExactlyInAnyOrder(200, 409);
      var accepted = read(ANDROID, ME);
      assertThat(accepted.at("/contact/phone").asText()).isEqualTo(phoneStatus == 200 ? NEW_PHONE : PHONE);
      assertThat(accepted.get("area").asText()).isEqualTo(areaStatus == 200 ? "Baner" : "Kothrud");
      assertThat(accepted.get("editToken").asText()).isNotEqualTo(token);
      save(token, Map.of("clearFields", List.of("phone")), 409);
      save(accepted.get("editToken").asText(), Map.of("area", "Baner", "phone", NEW_PHONE), 200);
      assertThat(read(WEB, ME).at("/contact/phone").asText()).isEqualTo(NEW_PHONE);
    }
  }

  @DisplayName("TC-PRF-009-B Unreadable contacts prevent partial saves")
  @Test void corruptedContactBlocksPartialSavesAndPreservesAllCiphertextAndMasks() throws Exception {
    String token = fillProfile().get("editToken").asText();
    database.update("""
        UPDATE profiles SET pii_email_encrypted=set_byte(pii_email_encrypted,0,get_byte(pii_email_encrypted,0) # 1)
        WHERE user_id=?
        """, owner);
    var original = stored();
    assertThat(result(get(WEB, ME), 503).toString()).doesNotContain("member@example.test", PHONE);
    var error = save(token, Map.of("phone", NEW_PHONE, "city", "Mumbai"), 503);
    assertThat(error.toString()).doesNotContain(PHONE, NEW_PHONE, "member@example.test", "AES");
    assertThat(stored()).isEqualTo(original);
  }

  private String requestAccess() throws Exception {
    var request = Map.of("ownerUserId", ownerName, "connectionId", edge, "purpose", PURPOSE,
        "requestedFields", List.of("phone", "alternate_phone", "full_address"));
    return result(send(IOS, "/consent/request-access", json.writeValueAsString(request)), 201).get("id").asText();
  }

  private String grant(String request) throws Exception {
    var approval = Map.of("grantedFields", List.of("phone", "alternate_phone", "full_address"), "purpose", PURPOSE);
    return result(send(WEB, "/consent/" + request + "/grant", json.writeValueAsString(approval)), 201).get("id").asText();
  }

  private JsonNode preview(String fields) throws Exception {
    var review = read(ANDROID, IMPACT + fields);
    assertThat(review.get("editToken").asText()).isEqualTo(editToken());
    assertThat(review.toString()).doesNotContain(PHONE, NEW_PHONE, ADDRESS, PURPOSE, "member@example.test",
        owner.toString(), viewer.toString(), edge.toString());
    return review;
  }

  @DisplayName("TC-CON-009-A Unchanged grants follow reviewed values only")
  @Test void onlyTheReviewedFieldsCanChangeAndCurrentGrantsFollowTheNewValues() throws Exception {
    fillProfile();
    var request = requestAccess();
    assertThat(preview("phone").get("items").size()).isZero();
    save(editToken(), Map.of("phone", NEW_PHONE), 200);
    assertThat(read(IOS, "/profiles/" + ownerName).at("/contact/phone").isNull()).isTrue();
    String beforeApproval = editToken();
    var grant = grant(request);
    String token = editToken();
    assertThat(token).isNotEqualTo(beforeApproval);
    save(beforeApproval, Map.of("phone", PHONE), 409);
    var before = stored();
    var review = preview("phone");
    assertThat(review.get("items")).isEqualTo(json.valueToTree(List.of(Map.of("userId", viewerName, "fields", List.of("phone")))));
    assertThat(review.toString()).doesNotContain(grant, request);
    String proof = review.get("sharingToken").asText(null);
    assertThat(proof).isNotBlank();
    assertThat(preview("email").get("items").size()).isZero();
    assertThat(read(IOS, IMPACT + "phone").get("items").size()).isZero();
    assertThat(save(token, Map.of("phone", PHONE), 409).toString()).doesNotContain(PHONE, NEW_PHONE, viewerName);
    save(token, Map.of("phone", PHONE, "sharingToken", "invalid"), 409);
    save(token, Map.of("phone", PHONE, "fullAddress", "Changed address", "sharingToken", proof), 409);
    save(token, Map.of("clearFields", List.of("alternatePhone"), "sharingToken", proof), 409);
    assertThat(stored()).isEqualTo(before);

    // An unchanged submitted address is not part of the reviewed change.
    save(token, Map.of("phone", PHONE, "fullAddress", ADDRESS, "sharingToken", proof), 200);
    assertThat(stored().get("address")).isEqualTo(before.get("address"));
    var viewerProfile = read(IOS, "/profiles/" + ownerName);
    assertThat(viewerProfile.at("/contact/phone").asText()).isEqualTo(PHONE);
    assertThat(viewerProfile.at("/contact/email").isNull()).isTrue();
    assertThat(viewerProfile.path("editToken").asText(null)).isNull();
    save(editToken(), Map.of("phone", NEW_PHONE, "sharingToken", proof), 409);
    var clear = preview("alternatePhone,fullAddress");
    var fields = List.of("fullAddress", "alternatePhone");
    assertThat(json.treeToValue(clear.at("/items/0/fields"), String[].class)).containsExactlyInAnyOrderElementsOf(fields);
    save(editToken(), Map.of("clearFields", fields), 409);
    save(editToken(), Map.of("clearFields", fields, "sharingToken", clear.get("sharingToken").asText()), 200);
    var cleared = read(IOS, "/profiles/" + ownerName);
    for (var field : fields) {
      assertThat(cleared.at("/contact/" + field).isNull()).isTrue();
      assertThat(cleared.at("/visibility/" + field).asBoolean()).isTrue();
    }
    assertThat(cleared.at("/contact/phone").asText()).isEqualTo(PHONE);
    var stillShared = read(IOS, "/consent/grants").at("/items/0");
    assertThat(stillShared.path("status").asText()).isEqualTo("active");
    assertThat(stillShared.path("id").asText()).isEqualTo(grant);
    assertThat(stillShared.path("purpose").asText()).isEqualTo(PURPOSE);
  }

  @Test void revocationAndRegrantInvalidateAnEarlierReviewEvenForTheSameRecipient() throws Exception {
    fillProfile();
    String firstGrant = grant(requestAccess());
    var review = preview("phone");
    String token = review.get("editToken").asText(), proof = review.get("sharingToken").asText();
    result(send(ANDROID, "/consent/" + firstGrant + "/revoke", "{\"reason\":\"No longer needed\"}"), 201);
    assertThat(editToken()).isNotEqualTo(token);
    assertThat(preview("phone").get("items").size()).isZero();
    save(token, Map.of("phone", NEW_PHONE, "sharingToken", proof), 409);
    save(editToken(), Map.of("phone", NEW_PHONE), 200);
    assertThat(read(IOS, "/profiles/" + ownerName).at("/contact/phone").isNull()).isTrue();
    assertThat(grant(requestAccess())).isNotEqualTo(firstGrant);
    save(editToken(), Map.of("phone", PHONE, "sharingToken", proof), 409);
    assertThat(read(IOS, "/profiles/" + ownerName).at("/contact/phone").asText()).isEqualTo(NEW_PHONE);
  }

  @Test void expiredAndBlockedGrantsDoNotExposeRecipientsOrRequireAReview() throws Exception {
    fillProfile();
    database.update("""
        INSERT INTO pii_consent_grants(owner_user_id,grantee_user_id,connection_id,granted_fields,purpose,granted_at,expires_at)
        VALUES (?,?,?,ARRAY['phone'],?,now()-interval '2 hours',now()-interval '1 hour')
        """, owner, viewer, edge, PURPOSE);
    assertThat(preview("phone").get("items").size()).isZero();
    save(editToken(), Map.of("phone", NEW_PHONE), 200);
    assertThat(read(IOS, "/profiles/" + ownerName).at("/contact/phone").isNull()).isTrue();
    grant(requestAccess());
    // A stale active row alone cannot reauthorize a blocked pair.
    database.update("UPDATE connections SET status='blocked' WHERE id=?", edge);
    assertThat(preview("phone").get("items").size()).isZero();
    save(editToken(), Map.of("phone", PHONE), 200);
    result(get(IOS, "/profiles/" + ownerName), 404);
  }

  @DisplayName("TC-INT-006-H65 Only a complete owner review confirms affected fields")
  @Test void onlyTheFinalPageAuthorizesChangesAndCursorsCannotCrossMembersOrFields() throws Exception {
    fillProfile();
    var expected = new HashSet<String>();
    for (int n = 0; n < 51; n++) {
      UUID memberId = UUID.randomUUID(), connection = UUID.randomUUID();
      String name = viewerName + "_" + n;
      members.add(memberId);
      expected.add(name);
      member(memberId, name, "Neighbour");
      connect(memberId, connection);
      database.update("""
          INSERT INTO pii_consent_grants(owner_user_id,grantee_user_id,connection_id,granted_fields,purpose)
          VALUES (?,?,?,ARRAY['phone','email'],?)
          """, owner, memberId, connection, PURPOSE);
    }
    var first = preview("phone");
    String cursor = first.get("nextCursor").asText(null);
    assertThat(cursor).isNotBlank();
    assertThat(first.get("items").size()).isEqualTo(50);
    assertThat(first.get("sharingToken").isNull()).isTrue();
    save(editToken(), Map.of("phone", NEW_PHONE, "sharingToken", cursor), 409);
    String continuation = IMPACT + "phone&cursor=" + cursor;
    result(get(IOS, continuation), 400);
    result(get(WEB, IMPACT + "email&cursor=" + cursor), 400);
    var last = read(WEB, continuation);
    assertThat(last.get("nextCursor").isNull()).isTrue();
    assertThat(last.get("items").size()).isOne();
    assertThat(last.get("sharingToken").asText(null)).isNotBlank();
    for (var page : List.of(first, last)) {
      for (var item : page.get("items")) {
        assertThat(expected.remove(item.get("userId").asText())).isTrue();
        assertThat(item.get("fields")).isEqualTo(json.valueToTree(List.of("phone")));
      }
    }
    assertThat(expected).isEmpty();
    var reviewed = Map.of("phone", NEW_PHONE, "sharingToken", last.get("sharingToken").asText());
    grant(requestAccess());
    result(get(WEB, continuation), 400);
    save(editToken(), reviewed, 409);
    var current = preview("phone");
    var end = read(WEB, IMPACT + "phone&cursor=" + current.get("nextCursor").asText());
    assertThat(end.get("items").size()).isEqualTo(2);
    save(editToken(), Map.of("phone", NEW_PHONE, "sharingToken", end.get("sharingToken").asText()), 200);
    assertThat(read(IOS, "/profiles/" + ownerName).at("/contact/phone").asText()).isEqualTo(NEW_PHONE);
  }
}
