package com.illamhelp.api.connections;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import com.illamhelp.api.MemberHttpContract;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;

@EnabledIfEnvironmentVariable(named = "PEOPLE_TEST_DB_PORT", matches = "[0-9]+")
class PeopleSearchHttpTest extends MemberHttpContract {
  @Test
  void servesCompatibleCardsAndRechecksBlocksOnTheNextRead() throws Exception {
    UUID viewer = UUID.randomUUID();
    UUID worker = UUID.randomUUID();
    UUID outsider = UUID.randomUUID();
    try {
      member(viewer, "search_viewer", "Viewer");
      member(worker, "local_worker", "Asha");
      member(outsider, "search_outsider", "Outsider");
      database.update("UPDATE profiles SET city='Pune', service_categories=ARRAY['plumbing','Heating, ventilation'] WHERE user_id=?", worker);
      database.update("""
          INSERT INTO jobs(seeker_user_id, category, title, description, location_text, visibility)
          VALUES (?, 'plastering', 'Repair a wall', 'Patch plaster', 'PrivateLocality', 'connections_only')
          """, worker);

      JsonNode expected = json.readTree(Path.of("../tests/postgres/fixtures/people-search-response.json").toFile());
      for (String clientId : List.of("illamhelp-api", "illamhelp-member-web", "illamhelp-member-android", "illamhelp-member-ios")) {
        identity(viewer, clientId);
        assertThat(search(clientId, "plumbing")).isEqualTo(expected);
      }
      String token = "illamhelp-member-web";
      for (String query : List.of("PrivateLocality", "plastering", "%")) {
        assertThat(search(token, query)).isEqualTo(json.createArrayNode());
      }
      assertThat(search(token, "local_worker")).isEqualTo(expected);

      database.update("""
          INSERT INTO connections(user_a_id,user_b_id,requested_by_user_id,status,decided_at)
          VALUES (least(?::uuid, ?::uuid), greatest(?::uuid, ?::uuid), ?, 'blocked', now())
          """, worker, viewer, worker, viewer, worker);
      assertThat(search(token, "local_worker")).isEqualTo(json.createArrayNode());
      identity(worker, token);
      assertThat(search(token, "search_viewer")).isEqualTo(json.createArrayNode());
      identity(outsider, token);
      assertThat(search(token, "local_worker")).isEqualTo(expected);
    } finally {
      database.update("DELETE FROM users WHERE id IN (?,?,?)", viewer, worker, outsider);
    }
  }

  @Test
  void separatesInvitationsEvenWhenThereAreMoreRecentConnectionsAndScopesEveryCursor() throws Exception {
    List<UUID> ids = new ArrayList<>();
    String token = "illamhelp-member-web";
    try {
      UUID me = seed(ids, "p08_viewer", "Viewer");
      identity(me, token);
      List<UUID> incoming = new ArrayList<>();
      for (int i = 0; i < 9; i++) {
        UUID other = seed(ids, "p08_peer_" + i, "Peer");
        database.update("UPDATE profiles SET service_categories=ARRAY['plumbing'] WHERE user_id=?", other);
        UUID id = edge(me, other, i < 3 ? other : me, i < 6 ? "pending" : "accepted");
        if (i < 3) incoming.add(id);
      }
      List<UUID> newer = database.queryForList("""
          INSERT INTO users(id,username,role) SELECT gen_random_uuid(),'p08_new_'||i,'both' FROM generate_series(1,105) i
          RETURNING id
          """, UUID.class);
      ids.addAll(newer);
      database.update("""
          INSERT INTO connections(user_a_id,user_b_id,requested_by_user_id,status)
          SELECT least(?::uuid,id),greatest(?::uuid,id),?,'pending' FROM users WHERE starts_with(username,'p08_new_')
          """, me,me,me);
      for (String section : List.of("incoming", "sent", "accepted")) {
        String path = "/people/" + section + (section.equals("sent") ? "?limit=20" : "?limit=1");
        var seen = new HashSet<String>();
        var page = body(token, path);
        do {
          assertThat(page.path("items")).isNotEmpty();
          for (JsonNode row : page.get("items")) assertThat(seen.add(row.get("id").asText())).isTrue();
          if (page.get("nextCursor").isNull()) break;
          page = body(token, path + "&cursor=" + page.get("nextCursor").asText());
        } while (true);
        assertThat(seen).hasSize(section.equals("sent") ? 108 : 3);
        if (section.equals("incoming")) assertThat(seen).containsExactlyInAnyOrderElementsOf(incoming.stream().map(UUID::toString).toList());
      }
      assertThat(body(token, "/people/workers?q=plumbing").get("items")).isEmpty();
      var namePage = body(token, "/people/members?q=Peer&limit=2");
      var handles = new ArrayList<String>();
      while (true) {
        handles.addAll(namePage.get("items").findValuesAsText("userId"));
        if (namePage.get("nextCursor").isNull()) break;
        namePage = body(token, "/people/members?q=Peer&limit=2&cursor=" + namePage.get("nextCursor").asText());
      }
      assertThat(handles).hasSize(9).doesNotHaveDuplicates();
      assertThat(handles).containsExactlyElementsOf(body(token, "/people/members?q=Peer").get("items").findValuesAsText("userId"));
      String cursor = body(token, "/people/incoming?limit=1").get("nextCursor").asText();
      assertThat(get(token, "/people/accepted?cursor=" + cursor).statusCode()).isEqualTo(400);
      assertThat(get(token, "/people/incoming?cursor=x" + cursor).statusCode()).isEqualTo(400);
      identity(ids.get(1), "illamhelp-member-android");
      assertThat(get("illamhelp-member-android", "/people/incoming?cursor=" + cursor).statusCode()).isEqualTo(400);
      var match = body(token, "/people/members?q=p08_peer_1").at("/items/0");
      assertThat(match.get("action").asText()).isEqualTo("respond");
      String invitationId = database.queryForObject("SELECT invitation_id::text FROM connections WHERE id=?", String.class, incoming.get(1));
      assertThat(match.get("invitationId").asText()).isEqualTo(invitationId);
      assertThat(post(token, "/connections/" + invitationId + "/accept").statusCode()).isEqualTo(201);
      assertThat(body(token, "/people/incoming").get("items")).hasSize(2);
      assertThat(body(token, "/people/accepted").get("items")).hasSize(4);
      assertThat(body(token, "/people/members?q=p08_peer_1").at("/items/0/action").asText()).isEqualTo("connected");
      assertThat(body(token, "/people/members?q=p08_peer_4").at("/items/0/action").asText()).isEqualTo("requested");
    } finally { clean(ids); }
  }

  @Test
  @DisplayName("TC-PRF-008-A Only selected services appear in worker searches, including on a saved page")
  void indexesOnlyCurrentOfferings() throws Exception {
    List<UUID> ids = new ArrayList<>();
    String owner = "illamhelp-member-android", viewer = "illamhelp-member-ios";
    try {
      identity(seed(ids, "offers_viewer", "Viewer"), viewer);
      UUID household = seed(ids, "offers_owner", "Asha");
      identity(household, owner);
      database.update("UPDATE profiles SET city='Pune' WHERE user_id=?", household);
      assertOfferings(owner, viewer, List.of());
      for (var services : List.of(List.of("cooking"), List.of("cooking", "housekeeping"), List.of("housekeeping"))) {
        saveOfferings(owner, services);
        assertOfferings(owner, viewer, services);
      }

      // The closer worker takes the first slot so the owner's ID is still in the saved window.
      UUID closer = seed(ids, "offers_closer", "Sita");
      database.update("UPDATE profiles SET city='Mumbai',service_categories=ARRAY['housekeeping'] WHERE user_id=?", closer);
      String path = "/people/workers?q=housekeeping&area=Mumbai&widerArea=Pune";
      var first = body(viewer, path + "&limit=1");
      assertThat(first.get("items").findValuesAsText("userId")).containsExactly("offers_closer");
      assertThat(first.get("nextCursor").isTextual()).isTrue();
      saveOfferings(owner, List.of());
      assertOfferings(owner, viewer, List.of());
      assertThat(body(viewer, path + "&cursor=" + first.get("nextCursor").asText()).get("items")).isEmpty();
      assertThat(body(viewer, path).get("items").findValuesAsText("userId")).containsExactly("offers_closer");
    } finally { clean(ids); }
  }

  private void saveOfferings(String owner, List<String> services) throws Exception {
    String token = body(owner, "/profiles/me").get("editToken").asText();
    var payload = Map.of("editToken", token, "serviceCategories", services);
    var result = patch(owner, "/profiles/me", json.writeValueAsString(payload));
    assertThat(result.statusCode()).as(result.body()).isEqualTo(200);
  }

  private void assertOfferings(String owner, String viewer, List<String> services) throws Exception {
    JsonNode expected = json.valueToTree(services);
    assertThat(body(owner, "/profiles/me").get("serviceCategories")).isEqualTo(expected);
    var member = body(viewer, "/people/members?q=offers_owner").at("/items/0");
    assertThat(member.get("userId").asText()).isEqualTo("offers_owner");
    assertThat(member.get("serviceCategories")).isEqualTo(expected);
    String path = "/people/workers?area=Pune";
    var local = body(viewer, path).get("items").findValuesAsText("userId");
    assertThat(local.contains("offers_owner")).isEqualTo(!services.isEmpty());
    for (String service : List.of("housekeeping", "cooking", "elder_care", "child_care")) {
      var matches = body(viewer, path + "&q=" + service).get("items").findValuesAsText("userId");
      assertThat(matches.contains("offers_owner")).as(service).isEqualTo(services.contains(service));
    }
  }

  @Test
  void discoversOnlyOfferedWorkAndRechecksVisibilityWhilePaging() throws Exception {
    List<UUID> ids = new ArrayList<>();
    String token = "illamhelp-member-ios";
    try {
      UUID viewer = seed(ids, "p08_local", "Viewer");
      identity(viewer, token);
      UUID exact = seed(ids, "p08_worker", "Anita");
      UUID alias = seed(ids, "p08_alias", "p08_worker");
      UUID wider = seed(ids, "p08_wider", "Anita");
      for (UUID id : List.of(exact, alias, wider)) {
        database.update("UPDATE profiles SET city=?,service_categories=ARRAY[?],last_name='PrivateSurname' WHERE user_id=?",
            id.equals(wider) ? "Mumbai" : "Pune", id.equals(alias) ? "plumber" : "plumbing", id);
      }
      // An exact handle wins even outside a name search's selected area.
      assertThat(body(token, "/people/members?q=P08_WORKER&area=Mumbai").at("/items/0/userId").asText()).isEqualTo("p08_worker");
      assertThat(body(token, "/people/members?q=Anit&area=Poona").at("/items/0/userId").asText()).isEqualTo("p08_worker");
      assertThat(body(token, "/people/members?q=Anitaa&area=Pune").at("/items/0/userId").asText()).isEqualTo("p08_worker");
      assertThat(body(token, "/people/members?q=PrivateSurname").get("items")).isEmpty();
      for (String path : List.of("/people/workers", "/people/members?q=A&limit=0", "/people/workers?area=Pune&limit=21",
          "/people/incoming?limit=51", "/people/accepted?limit=invalid", "/people/members?q=" + "a".repeat(121))) {
        assertThat(get(token, path).statusCode()).as(path).isEqualTo(400);
      }
      assertThat(get(token, "/people/workers?q=plumbing&area=Aurangabad").statusCode()).isEqualTo(400);
      assertThat(body(token, "/people/workers?q=plumbing&area=Goa").get("items")).isEmpty();
      String path = "/people/workers?q=plumbing&area=Poona&widerArea=Mumbai";
      var items = body(token, path).get("items");
      assertThat(items.findValuesAsText("userId")).containsExactly("p08_worker", "p08_wider", "p08_alias");
      String cursor = body(token, path + "&limit=1").get("nextCursor").asText();
      assertThat(get(token, "/people/workers?q=carpenter&cursor=" + cursor).statusCode()).isEqualTo(400);
      assertThat(edge(viewer, wider, wider, "blocked")).isNotNull();
      assertThat(body(token, path + "&cursor=" + cursor).get("items").findValuesAsText("userId")).containsExactly("p08_alias");
      UUID declined = edge(viewer, alias, viewer, "declined");
      assertThat(body(token, path).get("items").findValuesAsText("userId")).containsExactly("p08_worker");
      database.update("UPDATE connections SET decided_at=now()-interval '31 days' WHERE id=?", declined);
      assertThat(body(token, path).get("items").findValuesAsText("userId")).containsExactly("p08_worker","p08_alias");
      database.update("INSERT INTO account_deletions(subject_hash,user_id) VALUES (encode(digest(?::text,'sha256'),'hex'),?)", exact,exact);
      assertThat(body(token, path).get("items").findValuesAsText("userId")).containsExactly("p08_alias");
      assertThat(body(token, "/people/members?q=Anita").get("items")).isEmpty();
      for (String unavailable : List.of("p08_wider", "p08_worker", exact.toString(), "p08_missing")) {
        var response = send(token, "/connections/request", json.writeValueAsString(java.util.Map.of("targetUserId", unavailable)));
        assertThat(response.statusCode()).isEqualTo(404);
        assertThat(json.readTree(response.body()).get("message").asText()).isEqualTo("Member unavailable");
      }
      database.update("DELETE FROM account_deletions WHERE user_id=?", exact);
    } finally { clean(ids); }
  }

  private UUID seed(List<UUID> ids, String username, String name) {
    UUID id = UUID.randomUUID();
    ids.add(id);
    member(id, username, name);
    return id;
  }

  private UUID edge(UUID a, UUID b, UUID requester, String status) {
    return database.queryForObject("""
        INSERT INTO connections(user_a_id,user_b_id,requested_by_user_id,status,requested_at,decided_at)
        VALUES (least(?::uuid,?::uuid), greatest(?::uuid,?::uuid), ?, ?::connection_status,'2026-11-20T12:00Z',CASE WHEN ?='pending' THEN NULL ELSE now() END)
        RETURNING id
        """, UUID.class, a,b,a,b,requester,status,status);
  }

  private void clean(List<UUID> ids) {
    for (UUID id : ids) {
      database.update("DELETE FROM account_deletions WHERE user_id=?",id);
      database.update("DELETE FROM notifications WHERE user_id=?",id);
      database.update("DELETE FROM users WHERE id=?",id);
    }
  }

  private JsonNode body(String token, String path) throws Exception {
    var response = get(token, path);
    assertThat(response.statusCode()).as("%s returned %s", path, response.body()).isEqualTo(200);
    return json.readTree(response.body());
  }

  private JsonNode search(String token, String query) throws Exception {
    String encoded = URLEncoder.encode(query, StandardCharsets.UTF_8);
    var response = get(token, "/people/" + (query.equals("plumbing") ? "workers" : "members") + "?limit=8&q=" + encoded);
    assertThat(response.statusCode()).as("Search response for %s: %s", query, response.body()).isEqualTo(200);
    return json.readTree(response.body()).get("items");
  }
}
