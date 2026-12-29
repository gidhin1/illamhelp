package com.illamhelp.api.audit;

import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface AuditEventRepository extends JpaRepository<AuditEventEntity, UUID> {
  @Query(value = """
      SELECT id AS "userId", username AS "publicUserId", role::text AS role,
             created_at AS "createdAt", updated_at AS "updatedAt"
      FROM users WHERE id = cast(:memberId as uuid)
      """, nativeQuery = true)
  Map<String, Object> memberById(@Param("memberId") String memberId);

  @Query(value = """
      SELECT id AS "userId", username AS "publicUserId", role::text AS role,
             created_at AS "createdAt", updated_at AS "updatedAt"
      FROM users WHERE lower(username) = lower(:memberId)
      """, nativeQuery = true)
  Map<String, Object> memberByUsername(@Param("memberId") String memberId);

  // Resolve public names only, including names that look like UUIDs. Keep the
  // subject and its eligibility stable through a first write or receipt replay.
  @Query(value = """
      SELECT u.id AS "userId", u.verified
      FROM users u JOIN profiles p ON p.user_id=u.id
      WHERE lower(u.username)=lower(:handle) AND u.role IN ('both','seeker','provider')
        AND NOT EXISTS (SELECT FROM account_deletions WHERE subject_hash=encode(digest(u.id::text,'sha256'),'hex'))
      FOR NO KEY UPDATE OF u FOR SHARE OF p
      """, nativeQuery = true)
  Map<String, Object> lockBadgeTarget(@Param("handle") String handle);

  @Query(value = """
      SELECT r.id, requester.username AS "requesterUserId", owner.username AS "ownerUserId",
             r.requested_fields AS "requestedFields", r.status::text,
             r.created_at AS "createdAt", r.resolved_at AS "resolvedAt"
      FROM pii_access_requests r
      JOIN users requester ON requester.id = r.requester_user_id JOIN users owner ON owner.id = r.owner_user_id
      WHERE (r.requester_user_id = cast(:userId as uuid) OR r.owner_user_id = cast(:userId as uuid))
        AND (cast(:cursorTime as text) IS NULL
          OR (r.created_at, r.id) < (cast(:cursorTime as timestamptz), cast(:cursorId as uuid)))
      ORDER BY r.created_at DESC, r.id DESC LIMIT :limit
      """, nativeQuery = true)
  List<Map<String, Object>> accessRequests(@Param("userId") String userId, @Param("cursorTime") String cursorTime,
      @Param("cursorId") String cursorId, @Param("limit") int limit);

  @Query(value = """
      SELECT g.id, owner.username AS "ownerUserId", grantee.username AS "granteeUserId",
             g.granted_fields AS "grantedFields", effective_grant_status(g) AS status,
             g.granted_at AS "grantedAt", g.expires_at AS "expiresAt",
             g.revoked_at AS "revokedAt"
      FROM pii_consent_grants g
      JOIN users owner ON owner.id = g.owner_user_id JOIN users grantee ON grantee.id = g.grantee_user_id
      WHERE (g.owner_user_id = cast(:userId as uuid) OR g.grantee_user_id = cast(:userId as uuid))
        AND (cast(:cursorTime as text) IS NULL
          OR (g.granted_at, g.id) < (cast(:cursorTime as timestamptz), cast(:cursorId as uuid)))
      ORDER BY g.granted_at DESC, g.id DESC LIMIT :limit
      """, nativeQuery = true)
  List<Map<String, Object>> consentGrants(@Param("userId") String userId, @Param("cursorTime") String cursorTime,
      @Param("cursorId") String cursorId, @Param("limit") int limit);

  @Query(value = """
      SELECT ae.id, ae.event_type AS "eventType", actor.username AS "actorUserId",
             target.username AS "targetUserId", ae.created_at AS "createdAt",
             CASE WHEN ae.event_type = 'member_verification_changed'
                    AND jsonb_typeof(ae.metadata->'verified') = 'boolean'
                  THEN (ae.metadata->>'verified')::boolean END AS verified
      FROM audit_events ae LEFT JOIN users actor ON actor.id = ae.actor_user_id LEFT JOIN users target ON target.id = ae.target_user_id
      WHERE (ae.actor_user_id = cast(:userId as uuid) OR ae.target_user_id = cast(:userId as uuid))
        AND (cast(:cursorTime as text) IS NULL
          OR (ae.created_at, ae.id) < (cast(:cursorTime as timestamptz), cast(:cursorId as uuid)))
      ORDER BY ae.created_at DESC, ae.id DESC LIMIT :limit
      """, nativeQuery = true)
  List<Map<String, Object>> timelineEvents(@Param("userId") String userId, @Param("cursorTime") String cursorTime,
      @Param("cursorId") String cursorId, @Param("limit") int limit);
}
