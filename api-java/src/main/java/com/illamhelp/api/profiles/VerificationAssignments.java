package com.illamhelp.api.profiles;

import com.illamhelp.api.audit.AuditService;
import com.illamhelp.api.auth.StaffDecisionGuard;
import com.illamhelp.api.common.ApiException;
import com.illamhelp.api.common.AuthenticatedUser;
import com.illamhelp.api.common.ScopedListCursor;
import com.illamhelp.api.common.StaffWindow;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class VerificationAssignments {
  private final JdbcClient db;
  private final StaffDecisionGuard guard;
  private final ScopedListCursor cursors;
  private final AuditService audit;

  public VerificationAssignments(JdbcClient db, StaffDecisionGuard guard, ScopedListCursor cursors, AuditService audit) {
    this.db = db;
    this.guard = guard;
    this.cursors = cursors;
    this.audit = audit;
  }

  public record AssignmentItem(String id, String createdAt, String revision, String assignedVerifier) {}
  public record AssignmentPage(List<AssignmentItem> items, int limit, String nextCursor) {}
  private record Verifier(UUID id, String username) {}

  // Supervisors can distribute work without seeing the applicant, notes or evidence.
  @Transactional
  public AssignmentPage list(AuthenticatedUser actor, int limit, String cursor) {
    guard.requireDuty(actor, "assignment");
    var window = new StaffWindow(cursors, actor.userId() + "/assignments", cursor);
    var rows = db.sql("""
        SELECT v.id, v.created_at, v.assignment_id, u.username
        FROM verification_requests v LEFT JOIN users u ON u.id=v.assigned_verifier_user_id
        WHERE v.status IN ('pending','under_review') AND v.user_id<>cast(:actor AS uuid)
          AND (cast(:afterTime AS timestamptz) IS NULL OR
            (v.created_at,v.id) > (cast(:afterTime AS timestamptz),cast(:afterId AS uuid)))
        ORDER BY v.created_at, v.id LIMIT :size
        """).param("actor", actor.userId()).param("afterTime", window.afterTime()).param("afterId", window.afterId())
        .param("size", limit + 1).query((rs, n) -> new AssignmentItem(rs.getString(1), rs.getTimestamp(2).toInstant().toString(),
            rs.getString(3), rs.getString(4))).list();
    var page = window.slice(rows, limit, AssignmentItem::createdAt, AssignmentItem::id);
    audit.logEvent(actor.userId(), null, "verification_assignments_viewed", null, Map.of("count", page.items().size()));
    return new AssignmentPage(page.items(), limit, page.nextCursor());
  }

  @Transactional
  public AssignmentItem assign(AuthenticatedUser actor, String caseId, String username, String revision) {
    guard.requireDuty(actor, "assignment");
    var candidate = db.sql("""
        SELECT u.id, u.username FROM users u JOIN staff_review_grants g ON g.user_id=u.id
        WHERE lower(u.username) = lower(?) AND u.role IN ('admin','support') AND g.duty='verification'
          AND u.id<>cast(? AS uuid)
          AND NOT EXISTS (SELECT 1 FROM account_deletions WHERE subject_hash=encode(digest(u.id::text,'sha256'),'hex'))
        FOR SHARE OF u,g
        """).params(username, actor.userId()).query((rs, n) -> new Verifier(rs.getObject(1, UUID.class), rs.getString(2)))
        .optional();
    if (candidate.isEmpty()) {
      audit.reviewDenied(actor.userId(), "assignment");
      throw new ApiException(HttpStatus.CONFLICT, "Choose another eligible verifier.");
    }
    var verifier = candidate.get();
    // Rotate the revision even when a previous reviewer is assigned again.
    var item = db.sql("""
        UPDATE verification_requests SET assigned_verifier_user_id=:verifier,
          assignment_id=gen_random_uuid(), updated_at=now()
        WHERE id=cast(:id AS uuid) AND assignment_id=cast(:revision AS uuid)
          AND status IN ('pending','under_review') AND user_id<>cast(:actor AS uuid) AND user_id<>:verifier
          AND assigned_verifier_user_id IS DISTINCT FROM :verifier
        RETURNING id, created_at, assignment_id
        """).param("verifier", verifier.id()).param("id", caseId).param("revision", revision)
        .param("actor", actor.userId()).query((rs, n) -> new AssignmentItem(rs.getString(1),
            rs.getTimestamp(2).toInstant().toString(), rs.getString(3), verifier.username())).optional();
    if (item.isEmpty()) {
      audit.reviewDenied(actor.userId(), "assignment");
      throw new ApiException(HttpStatus.CONFLICT, "Refresh the assignments and choose an active request.");
    }
    audit.logEvent(actor.userId(), verifier.id().toString(), "verification_assigned", null,
        Map.of("verificationRequestId", caseId));
    return item.get();
  }
}
