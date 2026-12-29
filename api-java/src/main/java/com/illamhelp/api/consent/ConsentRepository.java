package com.illamhelp.api.consent;

import java.util.List;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface ConsentRepository extends JpaRepository<ConsentGrantEntity, UUID> {
  // Use the same clock as the conditional INSERT after the connection lock.
  @Query(value = "SELECT cast(:expiry as timestamptz) > clock_timestamp()", nativeQuery = true)
  boolean futureExpiry(@Param("expiry") String expiry);

  @Query(value = """
      SELECT id::text AS id, user_a_id::text AS "userAId", user_b_id::text AS "userBId", status::text
      FROM connections WHERE id = cast(:connectionId as uuid) FOR UPDATE
      """, nativeQuery = true)
  ConnectionForConsentRow connectionForConsent(@Param("connectionId") String connectionId);

  String REQUEST_HISTORY = """
      SELECT r.id::text AS id, r.requester_user_id::text AS "requesterUserId", r.owner_user_id::text AS "ownerUserId", r.connection_id::text AS "connectionId",
             r.requested_fields AS "requestedFields", r.purpose, r.status::text, r.created_at::text AS "createdAt", r.resolved_at::text AS "resolvedAt",
             requester.username AS "requesterPublicUserId", owner.username AS "ownerPublicUserId"
      FROM pii_access_requests r JOIN users requester ON requester.id = r.requester_user_id
      JOIN users owner ON owner.id = r.owner_user_id
      WHERE (r.requester_user_id = cast(:userId as uuid) OR r.owner_user_id = cast(:userId as uuid))
      """;

  @Query(value = REQUEST_HISTORY + """
        AND (cast(:cursorCreatedAt as text) IS NULL
          OR (r.created_at, r.id) < (cast(:cursorCreatedAt as timestamptz), cast(:cursorId as uuid)))
      ORDER BY r.created_at DESC, r.id DESC LIMIT :limit
      """, nativeQuery = true)
  List<AccessRequestRow> requests(@Param("userId") String userId, @Param("cursorCreatedAt") String cursorCreatedAt,
      @Param("cursorId") String cursorId, @Param("limit") int limit);

  @Query(value = REQUEST_HISTORY + " AND r.id = cast(:id as uuid)", nativeQuery = true)
  AccessRequestRow requestForReplay(@Param("userId") String userId, @Param("id") String id);

  String GRANT_HISTORY = """
      SELECT g.id::text AS id, g.access_request_id::text AS "accessRequestId", g.owner_user_id::text AS "ownerUserId", g.grantee_user_id::text AS "granteeUserId",
             g.connection_id::text AS "connectionId", g.granted_fields AS "grantedFields", g.purpose,
             effective_grant_status(g) AS status,
             g.granted_at::text AS "grantedAt", g.expires_at::text AS "expiresAt", g.revoked_at::text AS "revokedAt",
             CASE WHEN g.owner_user_id = cast(:userId as uuid) THEN g.revoke_reason END AS "revokeReason",
             owner.username AS "ownerPublicUserId", grantee.username AS "granteePublicUserId"
      FROM pii_consent_grants g JOIN users owner ON owner.id = g.owner_user_id
      JOIN users grantee ON grantee.id = g.grantee_user_id
      WHERE (g.owner_user_id = cast(:userId as uuid) OR g.grantee_user_id = cast(:userId as uuid))
      """;

  @Query(value = GRANT_HISTORY + """
        AND (cast(:cursorCreatedAt as text) IS NULL
          OR (g.granted_at, g.id) < (cast(:cursorCreatedAt as timestamptz), cast(:cursorId as uuid)))
      ORDER BY g.granted_at DESC, g.id DESC LIMIT :limit
      """, nativeQuery = true)
  List<GrantRow> grants(@Param("userId") String userId, @Param("cursorCreatedAt") String cursorCreatedAt,
      @Param("cursorId") String cursorId, @Param("limit") int limit);

  @Query(value = GRANT_HISTORY + " AND g.id = cast(:id as uuid) AND g.owner_user_id = cast(:userId as uuid)", nativeQuery = true)
  GrantRow grantForReplay(@Param("userId") String userId, @Param("id") String id);

  @Query(value = """
      WITH created AS (
        INSERT INTO pii_access_requests (requester_user_id, owner_user_id, connection_id, requested_fields, purpose)
        VALUES (cast(:requesterUserId as uuid), cast(:ownerUserId as uuid), cast(:connectionId as uuid),
                cast(:requestedFields as text[]), :purpose)
        RETURNING id, requester_user_id, owner_user_id, connection_id, requested_fields, purpose, status, created_at, resolved_at
      )
      SELECT id::text AS id, requester_user_id::text AS "requesterUserId", owner_user_id::text AS "ownerUserId", connection_id::text AS "connectionId",
             requested_fields AS "requestedFields", purpose, status::text, created_at::text AS "createdAt",
             resolved_at::text AS "resolvedAt" FROM created
      """, nativeQuery = true)
  AccessRequestRow insertAccessRequest(@Param("requesterUserId") String requesterUserId, @Param("ownerUserId") String ownerUserId,
      @Param("connectionId") Object connectionId, @Param("requestedFields") String[] requestedFields, @Param("purpose") Object purpose);

  @Query(value = """
      SELECT id::text AS id, requester_user_id::text AS "requesterUserId", owner_user_id::text AS "ownerUserId",
             connection_id::text AS "connectionId", requested_fields AS "requestedFields", purpose, status::text
      FROM pii_access_requests WHERE id = cast(:requestId as uuid)
      """, nativeQuery = true)
  AccessRequestCoreRow findAccessRequest(@Param("requestId") String requestId);

  @Query(value = """
      WITH changed AS (
        UPDATE pii_access_requests SET status = cast(:decision as pii_request_status), resolved_at = clock_timestamp()
        WHERE id = cast(:id as uuid) AND status = 'pending'
          AND ((:decision = 'rejected' AND owner_user_id = cast(:actor as uuid))
            OR (:decision = 'cancelled' AND requester_user_id = cast(:actor as uuid)))
        RETURNING *
      )
      SELECT id::text AS id, requester_user_id::text AS "requesterUserId", owner_user_id::text AS "ownerUserId",
             connection_id::text AS "connectionId", requested_fields AS "requestedFields", purpose, status::text,
             created_at::text AS "createdAt", resolved_at::text AS "resolvedAt" FROM changed
      """, nativeQuery = true)
  AccessRequestRow resolvePending(@Param("id") String id, @Param("actor") String actor, @Param("decision") String decision);

  // Retire a previous grant before the unique active-grant check, under the connection lock.
  @Modifying
  @Query(value = """
      UPDATE pii_consent_grants SET status = 'revoked', revoked_at = clock_timestamp()
      WHERE connection_id = cast(:connectionId as uuid) AND owner_user_id = cast(:ownerId as uuid)
        AND grantee_user_id = cast(:recipientId as uuid) AND status = 'active' AND expires_at <= clock_timestamp()
      """, nativeQuery = true)
  void expirePriorGrant(@Param("connectionId") String connectionId, @Param("ownerId") String ownerId,
      @Param("recipientId") String recipientId);

  @Query(value = """
      WITH approved AS (
        UPDATE pii_access_requests SET status = 'approved', resolved_at = clock_timestamp()
        WHERE id = cast(:requestId as uuid) AND owner_user_id = cast(:ownerUserId as uuid)
          AND status = 'pending' AND purpose = :expectedPurpose
        RETURNING requester_user_id, owner_user_id, connection_id, purpose, resolved_at
      ), created AS (
        INSERT INTO pii_consent_grants (access_request_id, owner_user_id, grantee_user_id, connection_id,
                                         granted_fields, purpose, granted_at, expires_at)
        SELECT cast(:requestId as uuid), owner_user_id, requester_user_id, connection_id,
               cast(:grantedFields as text[]), purpose, resolved_at, cast(:expiresAt as timestamptz)
        FROM approved
        WHERE cast(:expiresAt as timestamptz) IS NULL OR cast(:expiresAt as timestamptz) > resolved_at
        ON CONFLICT (owner_user_id, grantee_user_id, connection_id)
          WHERE status = 'active'::pii_grant_status DO NOTHING
        RETURNING id, access_request_id, owner_user_id, grantee_user_id, connection_id, granted_fields, purpose,
                  status, granted_at, expires_at, revoked_at, revoke_reason
      )
      SELECT id::text AS id, access_request_id::text AS "accessRequestId", owner_user_id::text AS "ownerUserId", grantee_user_id::text AS "granteeUserId",
             connection_id::text AS "connectionId", granted_fields AS "grantedFields", purpose, status::text,
             granted_at::text AS "grantedAt", expires_at::text AS "expiresAt", revoked_at::text AS "revokedAt", revoke_reason AS "revokeReason"
      FROM created
      """, nativeQuery = true)
  GrantRow grantPendingRequest(@Param("requestId") String requestId, @Param("ownerUserId") String ownerUserId,
      @Param("grantedFields") String[] grantedFields, @Param("expectedPurpose") String expectedPurpose, @Param("expiresAt") String expiresAt);

  @Query(value = """
      WITH changed AS (
        UPDATE pii_consent_grants SET status = 'revoked', revoked_at = clock_timestamp(), revoke_reason = cast(:reason as text)
        WHERE id = cast(:grantId as uuid) AND owner_user_id = cast(:ownerUserId as uuid) AND status = 'active'
          AND (expires_at IS NULL OR expires_at > clock_timestamp())
        RETURNING id, access_request_id, owner_user_id, grantee_user_id, connection_id, granted_fields, purpose,
                  status, granted_at, expires_at, revoked_at, revoke_reason
      )
      SELECT id::text AS id, access_request_id::text AS "accessRequestId", owner_user_id::text AS "ownerUserId", grantee_user_id::text AS "granteeUserId",
             connection_id::text AS "connectionId", granted_fields AS "grantedFields", purpose, status::text,
             granted_at::text AS "grantedAt", expires_at::text AS "expiresAt", revoked_at::text AS "revokedAt", revoke_reason AS "revokeReason"
      FROM changed
      """, nativeQuery = true)
  GrantRow revokeGrant(@Param("grantId") String grantId, @Param("ownerUserId") String ownerUserId, @Param("reason") Object reason);

  @Modifying
  @Query(value = """
      UPDATE pii_access_requests SET status = 'closed', resolved_at = clock_timestamp()
      WHERE connection_id = cast(:connectionId as uuid) AND status = 'pending'
      """, nativeQuery = true)
  void closePendingForConnection(@Param("connectionId") String connectionId);

  @Query(value = """
      WITH revoked AS (
        UPDATE pii_consent_grants SET status = 'revoked', revoked_at = clock_timestamp()
        WHERE connection_id = cast(:connectionId as uuid) AND status = 'active'::pii_grant_status
        RETURNING id, owner_user_id, grantee_user_id
      )
      SELECT id::text AS id, owner_user_id::text AS "ownerUserId", grantee_user_id::text AS "granteeUserId" FROM revoked
      """, nativeQuery = true)
  List<RevokedGrantRow> revokeActiveForConnection(@Param("connectionId") String connectionId);

  @Query(value = """
      SELECT g.id::text AS "grantId", g.status::text AS "grantStatus", g.granted_fields AS "grantedFields",
             to_char(g.expires_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "expiresAt",
             c.status::text AS "relationshipStatus"
      FROM pii_consent_grants g JOIN connections c ON c.id = g.connection_id
      WHERE g.owner_user_id = cast(:ownerUserId as uuid) AND g.grantee_user_id = cast(:viewerUserId as uuid)
        AND c.status = 'accepted' AND g.status = 'active'
        AND ((c.user_a_id = g.owner_user_id AND c.user_b_id = g.grantee_user_id)
          OR (c.user_b_id = g.owner_user_id AND c.user_a_id = g.grantee_user_id))
        AND (g.expires_at IS NULL OR g.expires_at > clock_timestamp())
      ORDER BY g.granted_at DESC LIMIT 1
      """, nativeQuery = true)
  ActiveGrantRow activeGrant(@Param("ownerUserId") String ownerUserId, @Param("viewerUserId") String viewerUserId);

  @Query(value = "SELECT username FROM users WHERE id = cast(:userId as uuid)", nativeQuery = true)
  String findUsername(@Param("userId") String userId);

  @Query(value = "SELECT id::text FROM users WHERE role <> 'pending_email' AND lower(username) = lower(:identifier) LIMIT 1", nativeQuery = true)
  String findUserIdByUsername(@Param("identifier") String identifier);

  interface ConnectionForConsentRow {
    String getUserAId();
    String getUserBId();
    String getStatus();
  }

  interface AccessRequestRow extends AccessRequestCoreRow {
    String getCreatedAt();
    String getResolvedAt();
    String getRequesterPublicUserId();
    String getOwnerPublicUserId();
  }

  interface AccessRequestCoreRow {
    String getId();
    String getRequesterUserId();
    String getOwnerUserId();
    String getConnectionId();
    Object getRequestedFields();
    String getPurpose();
    String getStatus();
  }

  interface GrantRow {
    String getId();
    String getAccessRequestId();
    String getOwnerUserId();
    String getGranteeUserId();
    String getConnectionId();
    Object getGrantedFields();
    String getPurpose();
    String getStatus();
    String getGrantedAt();
    String getExpiresAt();
    String getRevokedAt();
    String getRevokeReason();
    String getOwnerPublicUserId();
    String getGranteePublicUserId();
  }

  interface RevokedGrantRow {
    String getId();
    String getOwnerUserId();
    String getGranteeUserId();
  }

  interface ActiveGrantRow {
    String getGrantId();
    String getGrantStatus();
    Object getGrantedFields();
    String getExpiresAt();
    String getRelationshipStatus();
  }
}
