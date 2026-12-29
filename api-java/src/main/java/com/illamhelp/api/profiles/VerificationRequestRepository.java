package com.illamhelp.api.profiles;

import java.util.List;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface VerificationRequestRepository extends JpaRepository<VerificationRequestEntity, UUID> {
  // Serialize the latest request and badge with both booking checks and staff withdrawal.
  @Query(value = "SELECT id FROM users WHERE id=cast(:userId AS uuid) FOR NO KEY UPDATE", nativeQuery = true)
  UUID lockSubject(@Param("userId") String userId);

  @Query(value = "SELECT worker_booking_eligible(cast(:userId AS uuid))", nativeQuery = true)
  boolean bookingEligible(@Param("userId") String userId);

  // Count each eligible document once and keep its state stable until submission commits.
  // A repeated ID, including a case variant, leaves the requested count unmatched.
  @Query(value = """
      SELECT cardinality(cast(:mediaIds as uuid[])) - count(*) FROM (
        SELECT ma.id FROM media_assets ma
        WHERE ma.id = ANY(cast(:mediaIds as uuid[]))
          AND ma.owner_user_id = cast(:userId as uuid)
          AND ma.profile_user_id = cast(:userId as uuid)
          AND ma.purpose = 'verification_document'::media_purpose
          AND ma.state NOT IN ('uploaded'::media_state, 'rejected'::media_state)
        ORDER BY ma.id FOR SHARE
      ) eligible
      """, nativeQuery = true)
  long countInvalidVerificationDocumentMedia(@Param("userId") String userId, @Param("mediaIds") String[] mediaIds);

  @Query(value = """
      WITH created AS (
        INSERT INTO verification_requests (user_id, document_media_ids, document_type, notes, created_at)
        VALUES (cast(:userId as uuid), cast(:documentMediaIds as uuid[]), :documentType, :notes, clock_timestamp())
        ON CONFLICT (user_id) WHERE status IN ('pending', 'under_review') DO NOTHING
        RETURNING id, user_id, document_media_ids, document_type, notes, status, reviewer_user_id, reviewer_notes,
                  reviewed_at, created_at, updated_at
      )
      SELECT id::text AS id, user_id::text AS "userId",
             ARRAY(SELECT media_id::text FROM unnest(document_media_ids) AS media_id) AS "documentMediaIds",
             document_type AS "documentType", notes, status::text, reviewer_user_id::text AS "reviewerUserId",
             reviewer_notes AS "reviewerNotes", reviewed_at::text AS "reviewedAt",
             created_at::text AS "createdAt", updated_at::text AS "updatedAt" FROM created
      """, nativeQuery = true)
  VerificationRecordRow insertRequest(@Param("userId") String userId, @Param("documentMediaIds") String[] documentMediaIds,
      @Param("documentType") String documentType, @Param("notes") Object notes);

  @Query(value = """
      SELECT id::text AS id, user_id::text AS "userId",
             ARRAY(SELECT media_id::text FROM unnest(document_media_ids) AS media_id) AS "documentMediaIds",
             document_type AS "documentType", notes, status::text, reviewer_user_id::text AS "reviewerUserId",
             reviewer_notes AS "reviewerNotes", reviewed_at::text AS "reviewedAt",
             created_at::text AS "createdAt", updated_at::text AS "updatedAt"
      FROM verification_requests WHERE user_id = cast(:userId as uuid) ORDER BY created_at DESC, id DESC LIMIT 1
      """, nativeQuery = true)
  VerificationRecordRow latestForUser(@Param("userId") String userId);

  String VERIFICATION_MATCHES = """
      FROM verification_requests v
      JOIN users u ON u.id = v.user_id
      WHERE (cast(:status as text) IS NULL OR v.status = cast(:status as verification_status))
        AND (:query = '' OR position(cast(:query as text) IN lower(concat_ws(' ',
          v.user_id, u.username, v.id, v.status, replace(v.status::text, '_', ' '), v.document_type,
          replace(v.document_type, '_', ' '), array_to_string(v.document_media_ids, ' ')))) > 0)
      """;

  @Query(value = "SELECT count(*) " + VERIFICATION_MATCHES, nativeQuery = true)
  long countForAdmin(@Param("status") String status, @Param("query") String query);

  @Query(value = """
      SELECT v.id::text AS id, v.user_id::text AS "userId",
             ARRAY(SELECT media_id::text FROM unnest(v.document_media_ids) AS media_id) AS "documentMediaIds",
             v.document_type AS "documentType", v.notes, v.status::text, v.reviewer_user_id::text AS "reviewerUserId",
             v.reviewer_notes AS "reviewerNotes", v.reviewed_at::text AS "reviewedAt",
             to_char(v.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "createdAt",
             v.updated_at::text AS "updatedAt"
      """ + VERIFICATION_MATCHES + """
        AND (cast(:cursorTime as text) IS NULL
          OR (:newestFirst AND (v.created_at, v.id) < (cast(:cursorTime as timestamptz), cast(:cursorId as uuid)))
          OR (NOT :newestFirst AND (v.created_at, v.id) > (cast(:cursorTime as timestamptz), cast(:cursorId as uuid))))
      ORDER BY
        CASE WHEN :newestFirst THEN v.created_at END DESC,
        CASE WHEN :newestFirst THEN v.id END DESC,
        CASE WHEN NOT :newestFirst THEN v.created_at END ASC,
        CASE WHEN NOT :newestFirst THEN v.id END ASC
      LIMIT :limit
      """, nativeQuery = true)
  List<VerificationRecordRow> listForAdmin(@Param("status") String status, @Param("query") String query,
      @Param("newestFirst") boolean newestFirst, @Param("cursorTime") String cursorTime,
      @Param("cursorId") String cursorId, @Param("limit") int limit);

  @Query(value = """
      SELECT id::text AS id, user_id::text AS "userId", status::text,
             ARRAY(SELECT media_id::text FROM unnest(document_media_ids) AS media_id) AS "documentMediaIds"
      FROM verification_requests WHERE id = cast(:id as uuid)
      """, nativeQuery = true)
  ReviewTargetRow findReviewTarget(@Param("id") String requestId);

  @Query(value = """
      WITH changed AS (
        UPDATE verification_requests v SET status = cast(:status as verification_status),
          approved_evidence_sha256 = CASE WHEN :status = 'approved' AND v.document_type = 'government_id'
            THEN encode(digest(cast(cast(:proof AS jsonb) AS text), 'sha256'), 'hex') END,
          reviewer_user_id = cast(:actorUserId as uuid), reviewer_notes = :notes, reviewed_at = now(), updated_at = now()
        WHERE id = cast(:id as uuid)
          AND v.user_id <> cast(:actorUserId as uuid)
          AND status IN ('pending'::verification_status, 'under_review'::verification_status)
          AND (cast(:status as text) = 'rejected' OR (
            cardinality(v.document_media_ids) > 0
            AND cardinality(v.document_media_ids) = jsonb_array_length(cast(:proof AS jsonb))
            AND NOT EXISTS (
              SELECT 1 FROM unnest(v.document_media_ids) WITH ORDINALITY AS doc(id, ord)
              WHERE NOT EXISTS (
                SELECT 1 FROM media_assets m
                WHERE m.id = doc.id AND m.owner_user_id = v.user_id AND m.profile_user_id = v.user_id
                  AND m.purpose = 'verification_document' AND m.state = 'approved'
                  AND m.screened_sha256 = m.checksum_sha256 AND m.screened_etag = m.completion_etag
                  AND (cast(:proof AS jsonb) -> cast(doc.ord - 1 AS integer)) = verification_document_proof(m)
                FOR SHARE
              )
            )
          ))
        RETURNING id, user_id, document_media_ids, document_type, notes, status, reviewer_user_id, reviewer_notes,
                  reviewed_at, created_at, updated_at
      )
      SELECT id::text AS id, user_id::text AS "userId",
             ARRAY(SELECT media_id::text FROM unnest(document_media_ids) AS media_id) AS "documentMediaIds",
             document_type AS "documentType", notes, status::text, reviewer_user_id::text AS "reviewerUserId",
             reviewer_notes AS "reviewerNotes", reviewed_at::text AS "reviewedAt",
             created_at::text AS "createdAt", updated_at::text AS "updatedAt" FROM changed
      """, nativeQuery = true)
  VerificationRecordRow reviewUpdate(@Param("id") String requestId, @Param("actorUserId") String actorUserId,
      @Param("status") String status, @Param("notes") Object notes, @Param("proof") String proof);

  interface ReviewTargetRow {
    String[] getDocumentMediaIds();

    String getId();

    String getUserId();

    String getStatus();
  }

  interface VerificationRecordRow {
    String getId();

    String getUserId();

    String[] getDocumentMediaIds();

    String getDocumentType();

    String getNotes();

    String getStatus();

    String getReviewerUserId();

    String getReviewerNotes();

    String getReviewedAt();

    String getCreatedAt();

    String getUpdatedAt();
  }
}
