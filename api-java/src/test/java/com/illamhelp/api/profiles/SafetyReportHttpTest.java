package com.illamhelp.api.profiles;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.illamhelp.api.MemberHttpContract;
import com.illamhelp.api.common.ApiException;
import com.illamhelp.api.common.ScopedListCursor;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Executors;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;

@EnabledIfEnvironmentVariable(named = "PEOPLE_TEST_DB_PORT", matches = "[0-9]+")
class SafetyReportHttpTest extends MemberHttpContract {
  private static final String PATH = "/safety/reports";
  private static final String CURSOR = "X-Report-Cursor";
  private static final String WEB = "illamhelp-member-web";
  private static final String ANDROID = "illamhelp-member-android";
  private static final String IOS = "illamhelp-member-ios";
  private final UUID reporter = UUID.randomUUID(), other = UUID.randomUUID();
  private final String target = "subject_" + other.toString().substring(0, 8);
  @Autowired ScopedListCursor cursors;

  @BeforeEach void setup() {
    member(reporter, "reporter_" + reporter.toString().substring(0, 8), "Reporter");
    member(other, target, "Other");
    identity(reporter, WEB);
    identity(reporter, IOS);
    identity(other, ANDROID);
  }

  @AfterEach void cleanup() {
    database.update("DELETE FROM users WHERE id IN (?, ?)", reporter, other);
  }

  private String body(String type, String subject, String reason, String note) throws Exception {
    var fields = new java.util.HashMap<>(Map.of("subjectType", type, "subjectId", subject, "reason", reason));
    if (note != null) fields.put("details", note);
    return json.writeValueAsString(fields);
  }

  @DisplayName("TC-SUP-002-A A blocked person cannot see the report or its receipt")
  @Test void privateReceipt() throws Exception {
    var block = send(WEB, "/people/block", json.writeValueAsString(Map.of("targetUserId", target)));
    assertThat(block.statusCode()).isEqualTo(200);
    String key = newCommandKey(), details = "private synthetic note";
    String report = body("member", target, "harassment", " " + details + " ");
    loseReply(WEB, PATH, report, key, 201);
    var retry = send(IOS, PATH, report, key);
    assertThat(retry.statusCode()).isEqualTo(201);
    assertThat(retry.body()).doesNotContain(target, details, reporter.toString(), "harassment");
    var receipt = json.readTree(retry.body());
    assertThat(receipt.size()).isEqualTo(3);
    assertThat(receipt.path("status").asText()).isEqualTo("received");
    assertThat(Instant.parse(receipt.path("createdAt").asText())).isBeforeOrEqualTo(Instant.now());
    UUID id = UUID.fromString(receipt.path("id").asText());
    String path = PATH + "/" + id;
    assertThat(get(WEB, path).body()).isEqualTo(retry.body());
    assertThat(get(null, path).statusCode()).isEqualTo(401);
    assertThat(get(null, PATH).statusCode()).isEqualTo(401);
    assertThat(json.readTree(get(ANDROID, PATH).body())).isEqualTo(json.readTree("""
        {"items":[],"nextCursor":null}
        """));
    var forbidden = get(ANDROID, path);
    assertThat(forbidden.statusCode()).isEqualTo(404);
    assertThat(forbidden.body()).isEqualTo(get(ANDROID, PATH + "/" + UUID.randomUUID()).body());
    assertThat(send(WEB, PATH, report.replace("harassment", "other"), key).statusCode()).isEqualTo(409);
    assertThat(database.queryForObject("SELECT count(*) FROM notifications WHERE user_id=?", Integer.class, other)).isZero();
    var row = database.queryForMap("SELECT subject_encrypted, details_encrypted FROM safety_reports WHERE reporter_id=?", reporter);
    byte[] ref = (byte[]) row.get("subject_encrypted"), note = (byte[]) row.get("details_encrypted");
    var protection = ProfileContacts.forReports("directory-contract-test-key");
    assertThat(protection.decrypt(reporter.toString(), id + ":subject", ref)).isEqualTo(target);
    assertThat(protection.decrypt(reporter.toString(), id + ":details", note)).isEqualTo(details);
    assertThatThrownBy(() -> protection.decrypt(other.toString(), id + ":details", note)).isInstanceOf(ApiException.class);
    assertThatThrownBy(() -> protection.decrypt(reporter.toString(), UUID.randomUUID() + ":subject", ref))
        .isInstanceOf(ApiException.class);
    assertThatThrownBy(() -> protection.decrypt(reporter.toString(), id + ":subject", note)).isInstanceOf(ApiException.class);
    assertThatThrownBy(() -> new ProfileContacts("directory-contract-test-key")
        .decrypt(reporter.toString(), id + ":subject", ref)).isInstanceOf(ApiException.class);
    database.update("DELETE FROM users WHERE id=?", other);
    assertThat(json.readTree(get(WEB, PATH).body()).path("items").path(0)).isEqualTo(receipt);
    assertThat(send(WEB, PATH, report, key).body()).isEqualTo(retry.body());
    assertThat(send(WEB, PATH, body("member", target, "fraud", null)).statusCode()).isEqualTo(201);
    database.update("DELETE FROM users WHERE id=?", reporter);
    assertThat(database.queryForObject("SELECT count(*) FROM safety_reports WHERE reporter_id=?", Integer.class, reporter)).isZero();
    assertThat(get(WEB, PATH).statusCode()).isEqualTo(403);
  }

  @DisplayName("TC-INT-006-H69 Private receipt pages are stable across ties, new filings and changes of client")
  @Test void receiptHistory() throws Exception {
    String report = body("member", target, "harassment", "synthetic confidential note");
    var ids = new ArrayList<String>();
    for (int i = 0; i < 10; i++) {
      var created = send(WEB, PATH, report);
      assertThat(created.statusCode()).isEqualTo(201);
      ids.add(json.readTree(created.body()).get("id").asText());
    }
    ids.sort(Comparator.reverseOrder());
    var unrelated = send(ANDROID, PATH, report);
    assertThat(unrelated.statusCode()).isEqualTo(201);
    database.update("""
        UPDATE safety_reports SET created_at='2025-01-01T10:00:00.123456Z' WHERE reporter_id IN (?, ?)
        """, reporter, other);

    var first = get(IOS, PATH);
    assertThat(first.statusCode()).isEqualTo(200);
    assertThat(first.headers().firstValue("Cache-Control").orElseThrow()).contains("private", "no-store");
    assertThat(first.body()).doesNotContain(target, reporter.toString(), "harassment", "synthetic confidential note",
        json.readTree(unrelated.body()).get("id").asText());
    var page = json.readTree(first.body());
    assertThat(page.size()).isEqualTo(2);
    assertThat(page.get("items").size()).isEqualTo(5);
    String cursor = page.get("nextCursor").asText();
    assertThat(cursor).isNotBlank();

    var latest = send(WEB, PATH, report);
    assertThat(latest.statusCode()).isEqualTo(201);
    var second = get(WEB, PATH, CURSOR, cursor);
    assertThat(second.statusCode()).isEqualTo(200);
    var older = json.readTree(second.body());
    assertThat(older.get("items").size()).isEqualTo(5);
    assertThat(older.get("nextCursor").isNull()).isTrue();
    for (int i = 0; i < ids.size(); i++) {
      var item = (i < 5 ? page : older).get("items").get(i % 5);
      assertThat(item.size()).isEqualTo(3);
      assertThat(item.get("id").asText()).isEqualTo(ids.get(i));
      assertThat(item.get("status").asText()).isEqualTo("received");
      assertThat(item.get("createdAt").asText()).isEqualTo("2025-01-01T10:00:00.123456Z");
    }
    assertThat(json.readTree(get(IOS, PATH).body()).get("items").get(0)).isEqualTo(json.readTree(latest.body()));

    String scope = reporter + "/safety-receipts";
    String expired = cursors.encodeUntil(scope, cursors.decode(scope, cursor), cursors.now().minusSeconds(1));
    for (var invalid : java.util.List.of(get(ANDROID, PATH, CURSOR, cursor), get(IOS, PATH, CURSOR, expired),
        get(WEB, PATH, CURSOR, "private-marker"))) {
      assertThat(invalid.statusCode()).isEqualTo(400);
      assertThat(json.readTree(invalid.body()).path("code").asText()).isEqualTo("PAGE_RESTART_REQUIRED");
      assertThat(invalid.body()).doesNotContain("private-marker", cursor, expired, ids.getFirst());
    }
  }

  @Test void longestRegisteredHandleCanBeReportedAndBlocked() throws Exception {
    String handle = "safe" + other.toString().replace("-", "") + "x".repeat(28);
    assertThat(handle).hasSize(64);
    database.update("UPDATE users SET username=? WHERE id=?", handle, other);
    for (String invalid : new String[]{handle + "x", "aa", "not a handle"}) {
      assertThat(send(WEB, PATH, body("member", invalid, "fraud", null)).statusCode()).isEqualTo(400);
      assertThat(send(WEB, "/people/block", json.writeValueAsString(Map.of("targetUserId", invalid))).statusCode())
          .isEqualTo(400);
    }
    assertThat(send(WEB, PATH, body("member", handle, "fraud", null)).statusCode()).isEqualTo(201);
    assertThat(send(WEB, "/people/block", json.writeValueAsString(Map.of("targetUserId", handle))).statusCode())
        .isEqualTo(200);
  }

  @Test void concurrentReceiptsAndNoTargetLookup() throws Exception {
    for (String type : new String[]{"job", "interaction", "media"}) {
      String report = body(type, UUID.randomUUID().toString(), "privacy", null);
      String key = newCommandKey();
      try (var pool = Executors.newFixedThreadPool(2)) {
        var left = pool.submit(() -> send(WEB, PATH, report, key));
        var right = pool.submit(() -> send(IOS, PATH, report, key));
        assertThat(left.get().statusCode()).isEqualTo(201);
        assertThat(right.get().statusCode()).isEqualTo(201);
        assertThat(right.get().body()).isEqualTo(left.get().body());
        assertThat(send(ANDROID, PATH, report, key).body()).isNotEqualTo(left.get().body());
      }
    }
    assertThat(database.queryForObject("SELECT count(*) FROM safety_reports WHERE reporter_id IN (?,?) AND details_encrypted IS NULL",
        Integer.class, reporter, other)).isEqualTo(6);
    assertThat(database.queryForObject("SELECT count(*) FROM connections WHERE user_a_id IN (?,?)",
        Integer.class, reporter, other)).isZero();
  }

  @Test void validationAndIndependentLimits() throws Exception {
    String valid = body("member", target, "threat", "x".repeat(500));
    assertThat(send(null, PATH, valid).statusCode()).isEqualTo(401);
    assertThat(send(WEB, PATH, valid, null).statusCode()).isEqualTo(400);
    for (String bad : new String[]{body("member", "private marker", "other", null),
        body("job", "1-1-1-1-1", "threat", null), body("unknown", target, "threat", null),
        body("media", "private marker", "privacy", null), body("member", target, "invalid", null),
        body("member", target, "other", "  "), body("member", target, "other", "\u00a0\ufeff"),
        body("member", target, "other", "x".repeat(501))}) {
      var response = send(WEB, PATH, bad);
      assertThat(response.statusCode()).isEqualTo(400);
      assertThat(response.body()).doesNotContain("private marker", "xxx");
    }
    assertThat(database.queryForObject("SELECT count(*) FROM safety_reports WHERE reporter_id=?", Integer.class, reporter)).isZero();
    String key = newCommandKey();
    assertThat(send(WEB, PATH, valid, key).statusCode()).isEqualTo(201);
    for (int i = 0; i < 30; i++) {
      var reply = send(WEB, PATH, valid, key);
      if (reply.statusCode() == 429) {
        assertThat(reply.headers().firstValue("Retry-After")).isPresent();
        assertThat(send(WEB, "/people/block", json.writeValueAsString(Map.of("targetUserId", target))).statusCode()).isEqualTo(200);
        return;
      }
      assertThat(reply.statusCode()).isEqualTo(201);
    }
    throw new AssertionError("Report requests must be bounded");
  }
}
