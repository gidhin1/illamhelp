package com.illamhelp.api.connections;

import java.util.List;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface ConnectionRepository extends JpaRepository<ConnectionEntity, UUID> {
  @Query(value = """
      SELECT c.id::text AS id, c.invitation_id::text AS "invitationId", c.user_a_id::text AS "userAId", c.user_b_id::text AS "userBId", c.requested_by_user_id::text AS "requestedByUserId",
             c.status::text, c.requested_at::text AS "requestedAt", c.decided_at::text AS "decidedAt",
             coalesce(nullif(trim(a.username), ''), 'member_' || substring(md5(a.id::text) FROM 1 FOR 10)) AS "userAPublicId",
             coalesce(nullif(trim(b.username), ''), 'member_' || substring(md5(b.id::text) FROM 1 FOR 10)) AS "userBPublicId",
             coalesce(nullif(trim(requester.username), ''), 'member_' || substring(md5(requester.id::text) FROM 1 FOR 10)) AS "requestedByPublicId"
      FROM connections c JOIN users a ON a.id = c.user_a_id JOIN users b ON b.id = c.user_b_id
      JOIN users requester ON requester.id = c.requested_by_user_id
      WHERE (c.user_a_id = cast(:userId as uuid) OR c.user_b_id = cast(:userId as uuid))
        AND (c.status <> 'blocked' OR c.blocked_by_user_id = cast(:userId as uuid))
        AND (cast(:cursorCreatedAt as text) IS NULL
          OR (c.requested_at, c.id) < (cast(:cursorCreatedAt as timestamptz), cast(:cursorId as uuid)))
      ORDER BY c.requested_at DESC, c.id DESC
      LIMIT :limit
      """, nativeQuery = true)
  List<ConnectionRow> listForUser(@Param("userId") String userId,
      @Param("cursorCreatedAt") String cursorCreatedAt, @Param("cursorId") String cursorId, @Param("limit") int limit);

  @Query(value = """
      WITH changed AS (
        INSERT INTO connections (user_a_id, user_b_id, requested_by_user_id)
        VALUES (least(cast(:requesterUserId as uuid), cast(:targetUserId as uuid)),
                greatest(cast(:requesterUserId as uuid), cast(:targetUserId as uuid)), cast(:requesterUserId as uuid))
        ON CONFLICT (user_a_id, user_b_id)
        DO UPDATE SET status = 'pending', invitation_id=gen_random_uuid(), requested_by_user_id = EXCLUDED.requested_by_user_id,
          requested_at = now(), decided_at = null
        WHERE connections.status = 'declined'::connection_status
        RETURNING id, invitation_id, user_a_id, user_b_id, requested_by_user_id, status, requested_at, decided_at
      )
      SELECT id::text AS id, invitation_id::text AS "invitationId", user_a_id::text AS "userAId", user_b_id::text AS "userBId", requested_by_user_id::text AS "requestedByUserId",
             status::text, requested_at::text AS "requestedAt", decided_at::text AS "decidedAt" FROM changed
      """, nativeQuery = true)
  ConnectionRow requestConnection(@Param("requesterUserId") String requesterUserId, @Param("targetUserId") String targetUserId);

  // Compete with invitations on the same unique pair. Only the first transition has side effects.
  @Query(value = """
      WITH changed AS (
        INSERT INTO connections (user_a_id, user_b_id, requested_by_user_id, status, blocked_by_user_id, decided_at)
        VALUES (least(cast(:actor as uuid), cast(:target as uuid)),
                greatest(cast(:actor as uuid), cast(:target as uuid)),
                cast(:actor as uuid), 'blocked', cast(:actor as uuid), now())
        ON CONFLICT (user_a_id, user_b_id) DO UPDATE
          SET status = 'blocked', blocked_by_user_id = EXCLUDED.blocked_by_user_id, decided_at = now()
          WHERE connections.status <> 'blocked'
        RETURNING id
      )
      SELECT id::text FROM changed
      """, nativeQuery = true)
  String blockMember(@Param("actor") String actor, @Param("target") String target);

  @Query(value = """
      SELECT id::text AS id, invitation_id::text AS "invitationId", user_a_id::text AS "userAId", user_b_id::text AS "userBId", requested_by_user_id::text AS "requestedByUserId",
             status::text, requested_at::text AS "requestedAt", decided_at::text AS "decidedAt"
      FROM connections
      WHERE user_a_id = least(cast(:requesterUserId as uuid), cast(:targetUserId as uuid))
        AND user_b_id = greatest(cast(:requesterUserId as uuid), cast(:targetUserId as uuid))
      """, nativeQuery = true)
  ConnectionRow findBetween(@Param("requesterUserId") String requesterUserId, @Param("targetUserId") String targetUserId);

  @Query(value = """
      SELECT id::text AS id, invitation_id::text AS "invitationId", user_a_id::text AS "userAId", user_b_id::text AS "userBId", requested_by_user_id::text AS "requestedByUserId",
             status::text, requested_at::text AS "requestedAt", decided_at::text AS "decidedAt"
      FROM connections WHERE id = cast(:id as uuid) FOR UPDATE
      """, nativeQuery = true)
  ConnectionRow findConnection(@Param("id") String id);

  @Query(value = """
      SELECT id::text AS id, invitation_id::text AS "invitationId", user_a_id::text AS "userAId",
             user_b_id::text AS "userBId", requested_by_user_id::text AS "requestedByUserId",
             status::text, requested_at::text AS "requestedAt", decided_at::text AS "decidedAt"
      FROM connections WHERE invitation_id=cast(:id as uuid) FOR UPDATE
      """, nativeQuery = true)
  ConnectionRow lockInvitation(@Param("id") String id);

  @Query(value = """
      WITH quota AS (
        INSERT INTO invitation_pressure(recipient_id, window_start, received)
        VALUES (cast(:recipient as uuid),date_trunc('hour',statement_timestamp(),'UTC'),1)
        ON CONFLICT(recipient_id) DO UPDATE SET window_start=excluded.window_start,
          received=CASE WHEN invitation_pressure.window_start=excluded.window_start THEN invitation_pressure.received+1 ELSE 1 END
        WHERE invitation_pressure.window_start < excluded.window_start
           OR (invitation_pressure.window_start = excluded.window_start AND invitation_pressure.received < 30)
        RETURNING 1
      ) SELECT EXISTS (SELECT FROM quota)
      """, nativeQuery = true)
  boolean reserveInvitation(@Param("recipient") String recipient);

  @Query(value = """
      WITH changed AS (
        UPDATE connections SET status = cast(:status as connection_status), decided_at = now(),
          blocked_by_user_id = CASE WHEN cast(:status as text) = 'blocked' THEN cast(:actorUserId as uuid) END
        WHERE id = cast(:id as uuid)
          AND (user_a_id = cast(:actorUserId as uuid) OR user_b_id = cast(:actorUserId as uuid))
          AND (cast(:status as text) = 'blocked' OR status = 'pending'::connection_status)
          AND (cast(:status as text) <> 'accepted' OR requested_by_user_id <> cast(:actorUserId as uuid))
        RETURNING id, invitation_id, user_a_id, user_b_id, requested_by_user_id, status, requested_at, decided_at
      )
      SELECT id::text AS id, invitation_id::text AS "invitationId", user_a_id::text AS "userAId", user_b_id::text AS "userBId", requested_by_user_id::text AS "requestedByUserId",
             status::text, requested_at::text AS "requestedAt", decided_at::text AS "decidedAt" FROM changed
      """, nativeQuery = true)
  ConnectionRow decideConnection(@Param("id") String id, @Param("actorUserId") String actorUserId,
      @Param("status") String status);

  @Query(value = "SELECT user_id::text FROM people_public_members WHERE lower(username) = lower(:identifier) OR user_id = cast(:internalId as uuid) ORDER BY lower(username) = lower(:identifier) DESC LIMIT 1", nativeQuery = true)
  String findMember(@Param("identifier") String identifier, @Param("internalId") String internalId);

  @Query(value = """
      SELECT coalesce(nullif(trim(username), ''), 'member_' || substring(md5(id::text) FROM 1 FOR 10))
      FROM users WHERE id = cast(:userId as uuid)
      """, nativeQuery = true)
  String findPublicUserId(@Param("userId") String userId);

  interface ConnectionRow {
    String getId();
    String getInvitationId();
    String getUserAId();
    String getUserBId();
    String getRequestedByUserId();
    String getStatus();
    String getRequestedAt();
    String getDecidedAt();
    String getUserAPublicId();
    String getUserBPublicId();
    String getRequestedByPublicId();
  }

}
