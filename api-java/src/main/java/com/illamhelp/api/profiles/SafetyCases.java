package com.illamhelp.api.profiles;

import com.illamhelp.api.audit.AuditService;
import com.illamhelp.api.auth.StaffDecisionGuard;
import com.illamhelp.api.common.ApiException;
import com.illamhelp.api.common.AuthenticatedUser;
import com.illamhelp.api.common.ScopedListCursor;
import com.illamhelp.api.config.AppProperties;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.Base64;
import java.util.List;
import com.illamhelp.api.profiles.SafetyConflicts.Subject;
import java.util.Map;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class SafetyCases {
  private final JdbcClient db;
  private final StaffDecisionGuard guard;
  private final AuditService audit;
  private final ScopedListCursor cursors;
  private final ProfileContacts protection;
  private final SafetyConflicts conflicts;

  public SafetyCases(JdbcClient db, StaffDecisionGuard guard, AuditService audit, ScopedListCursor cursors,
      SafetyConflicts conflicts, AppProperties properties) {
    this.conflicts = conflicts;
    this.db = db;
    this.guard = guard;
    this.audit = audit;
    this.cursors = cursors;
    protection = ProfileContacts.forReports(properties.profilePiiEncryptionKey());
  }

  public record SafetyCaseItem(String id, String createdAt, String revision, String subjectType,
      String reason, String status, String assignee) {}
  public record SafetyCasePage(List<SafetyCaseItem> items, int limit, String nextCursor) {}
  public record SafetyCaseDetails(String subjectId, String details) {
    @Override public String toString() { return "Private safety case"; }
  }

  private record Candidate(SafetyCaseItem item, Subject subject) {}

  // An entire bounded page can be hidden. A signed-only seek key would then
  // disclose the time and report ID of a case the reviewer must never see.
  private String readPosition(String actor, String queue, String cursor) {
    if (cursor.length() > 256 || !cursor.matches("[a-zA-Z0-9_-]+")) throw ScopedListCursor.invalid();
    try {
      byte[] bytes = Base64.getUrlDecoder().decode(cursor);
      if (!Base64.getUrlEncoder().withoutPadding().encodeToString(bytes).equals(cursor)) throw ScopedListCursor.invalid();
      return protection.decrypt(actor, "queue:" + queue, bytes);
    } catch (IllegalArgumentException | ApiException badCursor) {
      throw ScopedListCursor.invalid();
    }
  }

  @Transactional
  public SafetyCasePage list(AuthenticatedUser actor, String queue, int limit, String cursor) {
    boolean lead = "assignment".equals(queue);
    guard.requireDuty(actor, lead ? "safety_lead" : "safety");
    // Bind the priority band to the signed timestamp and ID, even if the
    // preceding case closes before the next page is requested.
    String scope = actor.userId() + "/safety/" + queue + "/";
    if (cursor != null) cursor = readPosition(actor.userId(), queue, cursor);
    boolean standard = cursor != null && cursor.startsWith("1.");
    var token = cursor == null ? null : cursors.decodeToken(scope + cursor.charAt(0), cursor.substring(2));
    String seek = token == null ? "" : """
        AND ((r.reason NOT IN ('threat','privacy')), r.created_at, r.id) > (:standard,:after,:last)
        """;
    String filter = lead ? "" : " AND r.responder_id=:actor ";
    var query = db.sql("""
        SELECT r.id, r.created_at, r.case_revision, r.subject_type, r.reason, r.case_status,
          CASE WHEN :lead THEN u.username END AS assignee, r.reporter_id, r.subject_encrypted
        FROM safety_reports r LEFT JOIN users u ON u.id=r.responder_id
        WHERE r.case_status <> 'closed' AND r.reporter_id <> :actor
        """ + filter + seek + """
        ORDER BY (r.reason NOT IN ('threat','privacy')), r.created_at, r.id LIMIT :limit
        """).param("actor", UUID.fromString(actor.userId())).param("lead", lead).param("limit", limit + 1);
    if (token != null) {
      query = query.param("standard", standard).param("after", Timestamp.from(token.position().createdAt()))
          .param("last", token.position().id());
    }
    var rows = query.query((row, n) -> new Candidate(new SafetyCaseItem(row.getString(1), row.getTimestamp(2).toInstant().toString(),
        row.getString(3), row.getString(4), row.getString(5), row.getString(6), row.getString(7)),
        new Subject(row.getString(4), protection.decrypt(row.getString(8), row.getString(1) + ":subject", row.getBytes(9))))).list();
    String next = null;
    if (rows.size() > limit) {
      var last = rows.get(limit - 1).item();
      String band = switch (last.reason()) { case "threat", "privacy" -> "0"; default -> "1"; };
      var position = new ScopedListCursor.Position(Instant.parse(last.createdAt()), UUID.fromString(last.id()));
      Instant expiry = token == null ? cursors.now().plusSeconds(ScopedListCursor.TTL_SECONDS) : token.expiresAt();
      String anchor = band + "." + cursors.encodeUntil(scope + band, position, expiry);
      next = Base64.getUrlEncoder().withoutPadding().encodeToString(
          protection.encrypt(actor.userId(), "queue:" + queue, anchor));
      rows = rows.subList(0, limit);
    }
    var hidden = conflicts.involved(UUID.fromString(actor.userId()), rows.stream().map(Candidate::subject).toList());
    var visible = rows.stream().filter(row -> !hidden.contains(row.subject())).map(Candidate::item).toList();
    audit.logEvent(actor.userId(), null, "safety_queue_viewed", null, Map.of("count", visible.size(), "queue", queue));
    return new SafetyCasePage(visible, limit, next);
  }

  private record LockedCase(UUID id, UUID reporter, Subject subject, boolean opened) {}

  // Always lock the actor and the candidate's current grant before the report row.
  // A changed assignment, closed case and inaccessible reference fail identically.
  private LockedCase lock(AuthenticatedUser actor, String id, String revision, String duty) {
    var report = db.sql("""
        SELECT r.id, r.reporter_id, r.subject_type, r.subject_encrypted, r.opened_at IS NOT NULL
        FROM safety_reports r
        WHERE r.id=:id AND r.case_revision=:revision AND r.case_status <> 'closed'
          AND r.reporter_id<>:actor AND (:lead OR r.responder_id=:actor)
        FOR UPDATE OF r
        """).param("id", UUID.fromString(id)).param("revision", UUID.fromString(revision))
        .param("actor", UUID.fromString(actor.userId())).param("lead", "safety_lead".equals(duty))
        .query((r, n) -> new LockedCase(r.getObject(1, UUID.class), r.getObject(2, UUID.class),
            new Subject(r.getString(3), protection.decrypt(r.getString(2), r.getString(1) + ":subject", r.getBytes(4))),
            r.getBoolean(5)))
        .optional().orElseThrow(() -> conflict(actor, duty));
    if (!conflicts.involved(UUID.fromString(actor.userId()), List.of(report.subject())).isEmpty()) {
      throw conflict(actor, duty);
    }
    return report;
  }

  private ApiException conflict(AuthenticatedUser actor, String duty) {
    audit.reviewDenied(actor.userId(), duty);
    return new ApiException(HttpStatus.CONFLICT, "This case is unavailable. Refresh the queue and check the assignment.");
  }

  @Transactional
  public void assign(AuthenticatedUser actor, String id, String revision, String username) {
    guard.requireDuty(actor, "safety_lead");
    var responder = db.sql("""
        SELECT u.id FROM users u JOIN staff_review_grants g ON g.user_id=u.id
        WHERE lower(u.username)=lower(?) AND u.role IN ('admin','support') AND g.duty='safety'
          AND u.id<>? AND NOT EXISTS (
            SELECT 1 FROM account_deletions WHERE subject_hash=encode(digest(u.id::text,'sha256'),'hex'))
        FOR SHARE OF u,g
        """).params(username, UUID.fromString(actor.userId()))
        .query(UUID.class)
        .optional().orElseThrow(() -> conflict(actor, "safety_lead"));
    var report = lock(actor, id, revision, "safety_lead");
    if (responder.equals(report.reporter()) || !conflicts.involved(responder, List.of(report.subject())).isEmpty()) {
      throw conflict(actor, "safety_lead");
    }
    if (db.sql("""
        UPDATE safety_reports SET responder_id=:responder,
          case_status=CASE WHEN case_status='received' THEN 'in_review' ELSE case_status END
        WHERE id=:id AND responder_id IS DISTINCT FROM :responder AND escalated_by IS DISTINCT FROM :responder
        """).param("id", report.id()).param("responder", responder).update() != 1) {
      throw conflict(actor, "safety_lead");
    }
    audit.logEvent(actor.userId(), null, "safety_case_assigned", null,
        Map.of("caseId", report.id(), "responderId", responder));
  }

  @Transactional
  public SafetyCaseDetails open(AuthenticatedUser actor, String id, String revision) {
    guard.requireDuty(actor, "safety");
    var report = lock(actor, id, revision, "safety");
    byte[] note = db.sql("SELECT details_encrypted FROM safety_reports WHERE id=?")
        .param(report.id()).query((r, n) -> r.getBytes(1)).optional().orElse(null);
    var details = new SafetyCaseDetails(report.subject().value(),
        protection.decrypt(report.reporter().toString(), report.id() + ":details", note));
    db.sql("UPDATE safety_reports SET opened_at=COALESCE(opened_at,now()) WHERE id=?").param(report.id()).update();
    audit.logEvent(actor.userId(), null, "safety_case_opened", null, Map.of("caseId", report.id()));
    return details;
  }

  @Transactional
  public void decide(AuthenticatedUser actor, String id, String revision, String decision) {
    guard.requireDuty(actor, "safety");
    var report = lock(actor, id, revision, "safety");
    if (!report.opened()) throw conflict(actor, "safety");
    boolean escalate = "escalate".equals(decision);
    if (escalate) {
      db.sql("UPDATE safety_reports SET case_status='escalated', responder_id=NULL, escalated_by=? WHERE id=?")
          .params(UUID.fromString(actor.userId()), report.id()).update();
    } else {
      db.sql("UPDATE safety_reports SET case_status='closed', responder_id=NULL, disposition=? WHERE id=?")
          .params(decision, report.id()).update();
    }
    audit.logEvent(actor.userId(), null, escalate ? "safety_case_escalated" : "safety_case_closed",
        null, Map.of("caseId", report.id(), "decision", decision));
  }
}
