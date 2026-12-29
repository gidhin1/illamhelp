package com.illamhelp.api.media;

import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface MediaAssetRepository extends JpaRepository<MediaAssetEntity, UUID> {
  // Keep storage paths out of the review history.
  String REVIEW_PROOF = """
      encode(digest(jsonb_build_array(
        ma.id, ma.owner_user_id, ma.profile_user_id, ma.job_id, ma.purpose, ma.kind,
        ma.bucket_name, ma.object_key, ma.content_type, ma.file_size_bytes, ma.screened_sha256, ma.screened_etag,
        ma.review_bucket, ma.review_key, ma.review_version, ma.review_sha256, ma.review_content_type, ma.review_size_bytes
      )::text, 'sha256'), 'hex')
      """;

  String APPEAL_ELIGIBLE = """
      purpose IN ('profile', 'job') AND state = 'rejected'::media_state AND review_sha256 IS NOT NULL
      AND moderation_reason_codes[array_upper(moderation_reason_codes, 1)] = 'technical_photo_format_mismatch'
      AND EXISTS (SELECT 1 FROM moderation_jobs automated WHERE automated.media_asset_id = ma.id
        AND automated.stage = 'ai_review' AND automated.status = 'rejected'
        AND automated.reason_code = 'technical_photo_format_mismatch')
      AND NOT EXISTS (SELECT 1 FROM moderation_jobs reviewed WHERE reviewed.media_asset_id = ma.id
        AND reviewed.stage = 'human_review')
      """;

  String OWNED_MEDIA = """
      SELECT id, owner_user_id AS "ownerUserId", profile_user_id AS "profileUserId", job_id AS "jobId",
             purpose::text, kind::text, bucket_name AS "bucketName",
             object_key AS "objectKey", content_type AS "contentType", file_size_bytes AS "fileSizeBytes",
             checksum_sha256 AS "checksumSha256", completion_etag AS "completionEtag", state::text, created_at AS "createdAt", updated_at AS "updatedAt",
             contact_second AS "contactSecond",
             CASE WHEN state = 'rejected'::media_state THEN
               moderation_reason_codes[array_upper(moderation_reason_codes, 1)] END AS "rejectionReasonCode",
             coalesce((
      """ + APPEAL_ELIGIBLE + """
      ), false) AS "appealEligible"
      FROM media_assets ma WHERE owner_user_id = cast(:userId as uuid)
      """;

  @Query(value = OWNED_MEDIA + """
        AND (cast(:cursorCreatedAt as text) IS NULL
          OR (created_at, id) < (cast(:cursorCreatedAt as timestamptz), cast(:cursorId as uuid)))
      ORDER BY created_at DESC, id DESC LIMIT :limit
      """, nativeQuery = true)
  List<Map<String, Object>> listMine(@Param("userId") String userId, @Param("cursorCreatedAt") String cursorCreatedAt,
      @Param("cursorId") String cursorId, @Param("limit") int limit);

  @Query(value = OWNED_MEDIA + " AND id = cast(:mediaId as uuid)", nativeQuery = true)
  Map<String, Object> findOwnedMedia(@Param("userId") String userId, @Param("mediaId") String mediaId);

  @Modifying
  @Query(value = """
      WITH appealed AS (
        UPDATE media_assets ma SET state = 'appeal_pending'::media_state, updated_at = now()
        WHERE ma.id = cast(:mediaId as uuid) AND owner_user_id = cast(:userId as uuid) AND (
      """ + APPEAL_ELIGIBLE + """
        )
        RETURNING id
      )
      INSERT INTO moderation_jobs (media_asset_id, stage, status, details)
      SELECT id, 'human_review', 'pending', '{"source":"owner_appeal"}'::jsonb FROM appealed
      """, nativeQuery = true)
  int enqueueOwnerAppeal(@Param("userId") String userId, @Param("mediaId") String mediaId);

  @Query(value = """
      SELECT ma.id, uploader.username AS "ownerUserId", member.username AS "profileUserId", ma.job_id AS "jobId",
             ma.purpose::text, ma.kind::text, ma.review_bucket AS "bucketName", ma.review_key AS "objectKey", ma.review_version AS "reviewVersion",
             ma.review_content_type AS "contentType", ma.review_size_bytes AS "fileSizeBytes", ma.state::text,
             ma.created_at AS "createdAt", ma.updated_at AS "updatedAt"
      FROM media_assets ma
      JOIN users uploader ON uploader.id = ma.owner_user_id
      JOIN users member ON member.id = ma.profile_user_id
      WHERE ma.purpose = 'profile'::media_purpose
        AND ma.profile_user_id = cast(:profileUserId as uuid) AND ma.state = 'approved'
        AND review_sha256 IS NOT NULL AND screened_sha256 = checksum_sha256
        AND EXISTS (SELECT 1 FROM moderation_jobs accepted WHERE accepted.media_asset_id = ma.id
          AND accepted.stage = 'human_review' AND accepted.status = 'approved'
          AND accepted.details->>'reviewedSha256' = review_sha256 AND accepted.details->>'reviewVersion' = review_version
          AND accepted.details->>'reviewProof' =
      """ + REVIEW_PROOF + """
        )
        AND (cast(:cursorCreatedAt as text) IS NULL
          OR (ma.created_at, ma.id) < (cast(:cursorCreatedAt as timestamptz), cast(:cursorId as uuid)))
      ORDER BY ma.created_at DESC, ma.id DESC LIMIT :limit
      """, nativeQuery = true)
  List<Map<String, Object>> listApprovedForProfile(@Param("profileUserId") String profileUserId,
      @Param("cursorCreatedAt") String cursorCreatedAt, @Param("cursorId") String cursorId, @Param("limit") int limit);

  @Query(value = """
      SELECT id, owner_user_id AS "ownerUserId", profile_user_id AS "profileUserId", job_id AS "jobId",
             purpose::text, kind::text, review_bucket AS "bucketName", review_key AS "objectKey", review_version AS "reviewVersion",
             review_content_type AS "contentType", review_size_bytes AS "fileSizeBytes", state::text,
             created_at AS "createdAt", updated_at AS "updatedAt"
      FROM media_assets ma WHERE purpose = 'job'::media_purpose
        AND job_id = cast(:jobId as uuid) AND state = 'approved'
        AND review_sha256 IS NOT NULL AND screened_sha256 = checksum_sha256
        AND EXISTS (SELECT 1 FROM moderation_jobs accepted WHERE accepted.media_asset_id = ma.id
          AND accepted.stage = 'human_review' AND accepted.status = 'approved'
          AND accepted.details->>'reviewedSha256' = review_sha256 AND accepted.details->>'reviewVersion' = review_version
          AND accepted.details->>'reviewProof' =
      """ + REVIEW_PROOF + """
        )
        AND (cast(:cursorCreatedAt as text) IS NULL
          OR (created_at, id) < (cast(:cursorCreatedAt as timestamptz), cast(:cursorId as uuid)))
      ORDER BY created_at DESC, id DESC LIMIT :limit
      """, nativeQuery = true)
  List<Map<String, Object>> listApprovedForJob(@Param("jobId") String jobId,
      @Param("cursorCreatedAt") String cursorCreatedAt, @Param("cursorId") String cursorId, @Param("limit") int limit);

  @Query(value = """
      SELECT id, owner_user_id AS "ownerUserId", profile_user_id AS "profileUserId", job_id AS "jobId",
             purpose::text, kind::text, bucket_name AS "bucketName", object_key AS "objectKey",
             content_type AS "contentType", file_size_bytes AS "fileSizeBytes",
             checksum_sha256 AS "checksumSha256", state::text, created_at AS "createdAt", updated_at AS "updatedAt"
             ,CASE WHEN state='rejected' THEN moderation_reason_codes[array_upper(moderation_reason_codes, 1)] END AS "rejectionReasonCode"
      FROM media_assets WHERE purpose = 'verification_document'::media_purpose
        AND owner_user_id = cast(:userId as uuid)
        AND (cast(:cursorCreatedAt as text) IS NULL
          OR (created_at, id) < (cast(:cursorCreatedAt as timestamptz), cast(:cursorId as uuid)))
      ORDER BY created_at DESC, id DESC LIMIT :limit
      """, nativeQuery = true)
  List<Map<String, Object>> listVerificationDocuments(@Param("userId") String userId,
      @Param("cursorCreatedAt") String cursorCreatedAt, @Param("cursorId") String cursorId, @Param("limit") int limit);

  @Query(value = "SELECT id::text FROM users WHERE id=cast(:userId as uuid) FOR UPDATE", nativeQuery = true)
  String lockUploadOwner(@Param("userId") String userId);

  @Query(value = "SELECT id::text FROM users WHERE id=cast(:userId as uuid) FOR KEY SHARE", nativeQuery = true)
  String lockReviewOwner(@Param("userId") String userId);

  @Query(value = """
      SELECT EXISTS (SELECT 1 FROM media_assets WHERE owner_user_id=cast(:userId as uuid)
        AND state='uploaded' OFFSET 15 LIMIT 1)
      """, nativeQuery = true)
  boolean outstandingUploadLimitReached(@Param("userId") String userId);

  @Query(value = """
      SELECT EXISTS (
        SELECT 1 FROM media_assets WHERE owner_user_id=cast(:userId as uuid)
          AND (purpose='verification_document')=:verification
          AND state IN ('uploaded','scanning','ai_reviewed','human_review_pending','appeal_pending')
        OFFSET 63 LIMIT 1
      )
      """, nativeQuery = true)
  boolean reviewBacklogFull(@Param("userId") String userId, @Param("verification") boolean verification);

  @Modifying
  @Query(value = """
      INSERT INTO media_assets (
        id, owner_user_id, profile_user_id, job_id, purpose, kind, bucket_name, object_key,
        content_type, file_size_bytes, checksum_sha256
      )
      VALUES (
        cast(:id as uuid), cast(:userId as uuid), cast(:profileUserId as uuid), cast(:jobId as uuid),
        cast(:purpose as media_purpose), cast(:kind as media_kind), :bucket, :objectKey,
        :contentType, cast(:fileSizeBytes as bigint), :checksumSha256
      )
      """, nativeQuery = true)
  void insertAsset(@Param("id") String id, @Param("userId") String userId, @Param("profileUserId") String profileUserId,
      @Param("jobId") String jobId, @Param("purpose") String purpose, @Param("kind") String kind,
      @Param("bucket") String bucket, @Param("objectKey") String objectKey,
      @Param("contentType") String contentType, @Param("fileSizeBytes") Long fileSizeBytes,
      @Param("checksumSha256") String checksumSha256);

  @Modifying
  @Query(value = """
      INSERT INTO moderation_jobs (media_asset_id, stage, status, details)
      VALUES (cast(:id as uuid), 'technical_validation'::moderation_stage, 'pending'::moderation_status, cast(:details as jsonb))
      """, nativeQuery = true)
  void enqueueTechnicalValidation(@Param("id") String mediaId, @Param("details") String details);

  @Query(value = """
      SELECT id, owner_user_id AS "ownerUserId", profile_user_id AS "profileUserId", job_id AS "jobId",
             purpose::text, bucket_name AS "bucketName", object_key AS "objectKey",
             content_type AS "contentType", file_size_bytes AS "fileSizeBytes", checksum_sha256 AS "checksumSha256",
             completion_etag AS "completionEtag", (created_at + interval '24 hours' <= now()) AS expired, state::text
      FROM media_assets WHERE id = cast(:mediaId as uuid) AND owner_user_id = cast(:userId as uuid)
      """, nativeQuery = true)
  Map<String, Object> findOwnedAsset(@Param("userId") String userId, @Param("mediaId") String mediaId);

  @Query(value = """
      WITH changed AS (
        UPDATE media_assets SET state = 'scanning'::media_state, completion_etag = :etag, updated_at = now()
        WHERE id = cast(:mediaId as uuid) AND owner_user_id = cast(:userId as uuid)
          AND state = 'uploaded'::media_state AND created_at > now() - interval '24 hours' AND upload_cleanup_token IS NULL
        RETURNING id, owner_user_id, profile_user_id, job_id, purpose, kind, bucket_name, object_key, content_type, file_size_bytes,
                  checksum_sha256, state, created_at, updated_at, contact_second, moderation_reason_codes
      )
      SELECT id, owner_user_id AS "ownerUserId", profile_user_id AS "profileUserId", job_id AS "jobId",
             purpose::text, kind::text, bucket_name AS "bucketName",
             object_key AS "objectKey", content_type AS "contentType", file_size_bytes AS "fileSizeBytes",
             checksum_sha256 AS "checksumSha256", state::text, created_at AS "createdAt", updated_at AS "updatedAt"
      FROM changed
      """, nativeQuery = true)
  Map<String, Object> completeUpload(@Param("userId") String userId, @Param("mediaId") String mediaId, @Param("etag") String etag);

  @Query(value = "SELECT id::text FROM users WHERE role <> 'pending_email' AND lower(username) = lower(:identifier) LIMIT 1", nativeQuery = true)
  String findInternalUserIdByUsername(@Param("identifier") String identifier);

  String HUMAN_MATCHES = """
      FROM moderation_jobs mj
      JOIN media_assets ma ON mj.media_asset_id = ma.id
      JOIN users u ON u.id = ma.owner_user_id
      LEFT JOIN profiles p ON p.user_id = u.id
      WHERE (mj.stage = 'human_review' OR (cast(:status as text) = 'error'
        AND mj.stage = 'ai_review' AND mj.status = 'error' AND mj.reason_code = 'scanner_unavailable'))
        AND (cast(:stage as text) IS NULL OR mj.stage::text = cast(:stage as text))
        AND (cast(:status as text) IS NULL OR mj.status = cast(:status as moderation_status))
        AND ma.purpose IN ('profile', 'job')
        AND (cast(:purpose as text) IS NULL OR ma.purpose = cast(:purpose as media_purpose))
        AND (:query = '' OR position(cast(:query as text) IN lower(concat_ws(' ',
          mj.id, ma.id, u.id, u.username, p.first_name, p.last_name, p.city, p.area,
          array_to_string(p.service_categories, ' '), ma.kind,
          CASE WHEN ma.kind::text = 'image' THEN 'photo' ELSE 'video' END,
          replace(ma.purpose::text, '_', ' '), replace(ma.state::text, '_', ' '),
          ma.purpose, ma.state, mj.status, mj.reason_code
        ))) > 0)
      """;

  @Query(value = "SELECT count(*) " + HUMAN_MATCHES, nativeQuery = true)
  long countModerationQueue(@Param("stage") String stage, @Param("status") String status,
      @Param("purpose") String purpose, @Param("query") String query);

  @Query(value = """
      SELECT mj.id AS "moderationJobId", ma.id AS "mediaId", mj.stage::text, mj.status::text, mj.reason_code AS "reasonCode",
             mj.created_at AS "moderationCreatedAt", ma.state::text AS "mediaState", ma.owner_user_id AS "ownerUserId",
             ma.kind::text, ma.purpose::text, ma.content_type AS "contentType", ma.file_size_bytes AS "fileSizeBytes",
             trim(concat_ws(' ', p.first_name, p.last_name)) AS "ownerDisplayName"
      """ + HUMAN_MATCHES + """
        AND (cast(:cursorTime as text) IS NULL
          OR (:newestFirst AND (mj.created_at, mj.id) < (cast(:cursorTime as timestamptz), cast(:cursorId as uuid)))
          OR (NOT :newestFirst AND (mj.created_at, mj.id) > (cast(:cursorTime as timestamptz), cast(:cursorId as uuid))))
      ORDER BY
        CASE WHEN :newestFirst THEN mj.created_at END DESC,
        CASE WHEN :newestFirst THEN mj.id END DESC,
        CASE WHEN NOT :newestFirst THEN mj.created_at END ASC,
        CASE WHEN NOT :newestFirst THEN mj.id END ASC
      LIMIT :limit
      """, nativeQuery = true)
  List<Map<String, Object>> listModerationQueue(@Param("stage") String stage, @Param("status") String status,
      @Param("purpose") String purpose, @Param("query") String query, @Param("newestFirst") boolean newestFirst,
      @Param("cursorTime") String cursorTime, @Param("cursorId") String cursorId, @Param("limit") int limit);

  // Stable across a decision, but changes with either file, the owner or the audience binding.
  @Query(value = """
      SELECT id, owner_user_id AS "ownerUserId", profile_user_id AS "profileUserId", job_id AS "jobId",
             purpose::text, kind::text, bucket_name AS "bucketName", object_key AS "objectKey",
             content_type AS "contentType", file_size_bytes AS "fileSizeBytes", checksum_sha256 AS "checksumSha256",
             completion_etag AS "completionEtag", screened_sha256 AS "screenedSha256", screened_etag AS "screenedEtag",
             review_bucket AS "reviewBucket", review_key AS "reviewKey", review_version AS "reviewVersion",
             review_sha256 AS "reviewSha256", review_content_type AS "reviewContentType", review_size_bytes AS "reviewSizeBytes",
      """ + REVIEW_PROOF + """
             AS "reviewProof",
             state::text, moderation_reason_codes AS "moderationReasonCodes", ai_scores AS "aiScores",
             contact_second AS "contactSecond",
             CASE WHEN state='rejected' THEN moderation_reason_codes[array_upper(moderation_reason_codes, 1)] END AS "rejectionReasonCode",
             created_at AS "createdAt", updated_at AS "updatedAt"
      FROM media_assets ma WHERE id = cast(:mediaId as uuid) FOR SHARE OF ma
      """, nativeQuery = true)
  Map<String, Object> findModerationMedia(@Param("mediaId") String mediaId);

  @Query(value = """
      SELECT id, media_asset_id AS "mediaAssetId", stage::text, status::text, assigned_moderator_user_id AS "assignedModeratorUserId",
             reason_code AS "reasonCode", details, created_at AS "createdAt", completed_at AS "completedAt"
      FROM moderation_jobs WHERE media_asset_id = cast(:mediaId as uuid) ORDER BY created_at
      """, nativeQuery = true)
  List<Map<String, Object>> listModerationJobs(@Param("mediaId") String mediaId);

  @Query(value = """
      WITH candidate AS (
        SELECT id FROM moderation_jobs
        WHERE EXISTS (SELECT 1 FROM media_assets asset
          WHERE asset.id = media_asset_id AND asset.state = 'scanning'::media_state)
          AND ((status = 'pending'::moderation_status AND screening_available_at <= now()
            AND stage IN ('technical_validation'::moderation_stage, 'ai_review'::moderation_stage))
          OR (status = 'error' AND reason_code='scanner_unavailable' AND stage='ai_review' AND screening_available_at <= now())
          OR (status = 'running'::moderation_status AND stage = 'ai_review'::moderation_stage
            AND screening_lease_until <= now()))
        ORDER BY created_at ASC, id ASC LIMIT 1 FOR UPDATE SKIP LOCKED
      ), claimed AS (
        UPDATE moderation_jobs mj SET status = 'running'::moderation_status,
          screening_lease_token = gen_random_uuid(),
          screening_lease_until = now() + interval '7 minutes',
          screening_attempts = screening_attempts + 1
        FROM candidate c WHERE mj.id = c.id
        RETURNING mj.id, mj.media_asset_id, mj.stage, mj.screening_lease_token, mj.screening_attempts
      )
      SELECT id::text, media_asset_id::text AS "mediaId", stage::text, screening_lease_token::text AS "leaseToken",
             screening_attempts AS "attempts" FROM claimed
      """, nativeQuery = true)
  Map<String, Object> claimNextAutomatedJob();

  @Query(value = """
      SELECT id::text FROM moderation_jobs
      WHERE id = cast(:id as uuid) AND status = 'running'::moderation_status
        AND screening_lease_token = cast(:lease as uuid) AND screening_lease_until > now()
      FOR UPDATE
      """, nativeQuery = true)
  String lockScreeningLease(@Param("id") String id, @Param("lease") String lease);

  @Modifying
  @Query(value = """
      UPDATE moderation_jobs SET status = 'pending'::moderation_status,
        screening_available_at = now() + make_interval(mins => :delay),
        screening_lease_until = NULL, screening_lease_token = NULL
      WHERE id = cast(:id as uuid)
      """, nativeQuery = true)
  void retryScreening(@Param("id") String id, @Param("delay") int delayMinutes);

  @Modifying
  @Query(value = """
      UPDATE moderation_jobs SET status = 'error'::moderation_status, reason_code = 'processing_error',
        completed_at = now() WHERE id = cast(:id as uuid)
      """, nativeQuery = true)
  void markModerationJobError(@Param("id") String id);

  @Query(value = """
      SELECT id::text FROM moderation_jobs WHERE media_asset_id = cast(:mediaId as uuid)
        AND stage = 'human_review'::moderation_stage AND status = 'pending'::moderation_status
      ORDER BY created_at LIMIT 1
      """, nativeQuery = true)
  String findPendingHumanReviewJobId(@Param("mediaId") String mediaId);

  @Query(value = """
      SELECT EXISTS (SELECT 1 FROM moderation_jobs mj JOIN media_assets ma ON ma.id=mj.media_asset_id
        WHERE media_asset_id=cast(:mediaId as uuid) AND ma.state::text=:decision
        AND stage='human_review' AND status::text=:decision AND assigned_moderator_user_id=cast(:actor as uuid)
        AND reason_code IS NOT DISTINCT FROM cast(:reason as text) AND details->>'notes'=:notes
        AND details->>'reviewProof'=:proof AND
      """ + REVIEW_PROOF + """
        = :proof FOR SHARE OF ma)
      """, nativeQuery = true)
  boolean matchesCompletedReview(@Param("mediaId") String mediaId, @Param("decision") String decision,
      @Param("actor") String actor, @Param("reason") String reason, @Param("notes") String notes,
      @Param("proof") String proof);

  @Modifying
  @Query(value = """
      UPDATE moderation_jobs SET status = cast(:status as moderation_status),
        assigned_moderator_user_id = cast(:moderatorUserId as uuid), reason_code = :reasonCode,
        details = coalesce(details, '{}'::jsonb) || cast(:details as jsonb), completed_at = now()
      WHERE id = cast(:jobId as uuid) AND status = 'pending'::moderation_status
      """, nativeQuery = true)
  int completeHumanReviewJob(@Param("jobId") String jobId, @Param("status") String status,
      @Param("moderatorUserId") String moderatorUserId, @Param("reasonCode") String reasonCode, @Param("details") String details);

  @Query(value = """
      WITH changed AS (
        UPDATE media_assets ma SET state = cast(:state as media_state),
          moderation_reason_codes = CASE WHEN cast(:reasonCode as text) IS NULL THEN moderation_reason_codes
            WHEN moderation_reason_codes @> ARRAY[cast(:reasonCode as text)] THEN moderation_reason_codes
            ELSE array_append(moderation_reason_codes, cast(:reasonCode as text)) END, updated_at = now()
        WHERE id = cast(:mediaId as uuid) AND state IN ('human_review_pending'::media_state, 'appeal_pending'::media_state)
          AND purpose IN ('profile', 'job') AND review_sha256 IS NOT NULL AND
      """ + REVIEW_PROOF + """
          = :proof
        RETURNING id, owner_user_id, profile_user_id, job_id, purpose, kind, bucket_name, object_key, content_type, file_size_bytes,
                  checksum_sha256, state, created_at, updated_at, contact_second, moderation_reason_codes
      )
      SELECT id, owner_user_id AS "ownerUserId", profile_user_id AS "profileUserId", job_id AS "jobId",
             purpose::text, kind::text, bucket_name AS "bucketName",
             object_key AS "objectKey", content_type AS "contentType", file_size_bytes AS "fileSizeBytes",
             checksum_sha256 AS "checksumSha256", state::text, created_at AS "createdAt", updated_at AS "updatedAt"
             ,contact_second AS "contactSecond",
             CASE WHEN state='rejected' THEN moderation_reason_codes[array_upper(moderation_reason_codes, 1)] END AS "rejectionReasonCode"
      FROM changed
      """, nativeQuery = true)
  Map<String, Object> updateHumanReviewState(@Param("mediaId") String mediaId, @Param("state") String state,
      @Param("reasonCode") String reasonCode, @Param("proof") String proof);

  @Query(value = """
      SELECT EXISTS (
        SELECT 1 FROM connections c
        WHERE c.status = 'accepted'::connection_status
          AND ((c.user_a_id = cast(:viewerUserId as uuid) AND c.user_b_id = cast(:profileUserId as uuid))
            OR (c.user_b_id = cast(:viewerUserId as uuid) AND c.user_a_id = cast(:profileUserId as uuid)))
      )
      """, nativeQuery = true)
  boolean isAcceptedConnection(@Param("viewerUserId") String viewerUserId, @Param("profileUserId") String profileUserId);

  @Query(value = """
      SELECT EXISTS (
        SELECT 1 FROM jobs j WHERE j.id = cast(:jobId as uuid) AND (
          j.seeker_user_id = cast(:viewerUserId as uuid)
          OR j.assigned_provider_user_id = cast(:viewerUserId as uuid)
          OR (j.status = 'posted' AND job_audience_allows(j.seeker_user_id, cast(:viewerUserId as uuid), j.visibility))
        )
      )
      """, nativeQuery = true)
  boolean canViewJob(@Param("viewerUserId") String viewerUserId, @Param("jobId") String jobId);

  @Query(value = """
      SELECT EXISTS (
        SELECT 1 FROM jobs j WHERE j.id = cast(:jobId as uuid)
          AND (
            j.seeker_user_id = cast(:userId as uuid)
            OR j.assigned_provider_user_id = cast(:userId as uuid)
            OR (job_audience_allows(j.seeker_user_id, cast(:userId as uuid), j.visibility) AND EXISTS (
              SELECT 1 FROM job_applications ja
              WHERE ja.job_id = j.id AND ja.provider_user_id = cast(:userId as uuid)
                AND ja.status IN ('applied'::application_status, 'shortlisted'::application_status, 'accepted'::application_status)
            ))
          )
      )
      """, nativeQuery = true)
  boolean canAttachJobMedia(@Param("userId") String userId, @Param("jobId") String jobId);

  // A queue lease protects one job, not other jobs for the same upload. Recheck and lock
  // the asset in the short decision transaction before changing state or notifying its owner.
  @Query(value = """
      SELECT owner_user_id AS "ownerUserId", kind::text, content_type AS "contentType", file_size_bytes AS "fileSizeBytes"
      FROM media_assets WHERE id = cast(:id as uuid) AND state = 'scanning' FOR UPDATE
      """, nativeQuery = true)
  Map<String, Object> findTechnicalMedia(@Param("id") String mediaId);

  @Modifying
  @Query(value = """
      UPDATE moderation_jobs SET status = 'rejected'::moderation_status, reason_code = :reasonCode,
        completed_at = now() WHERE id = cast(:jobId as uuid)
      """, nativeQuery = true)
  void rejectTechnicalJob(@Param("jobId") String jobId, @Param("reasonCode") String reasonCode);

  @Modifying
  @Query(value = """
      UPDATE media_assets SET state = 'rejected'::media_state,
        moderation_reason_codes = CASE WHEN moderation_reason_codes @> ARRAY[cast(:reasonCode as text)]
          THEN moderation_reason_codes ELSE array_append(moderation_reason_codes, cast(:reasonCode as text)) END,
        updated_at = now() WHERE id = cast(:mediaId as uuid)
      """, nativeQuery = true)
  void rejectTechnicalAsset(@Param("mediaId") String mediaId, @Param("reasonCode") String reasonCode);

  @Modifying
  @Query(value = "UPDATE moderation_jobs SET status = 'approved'::moderation_status, completed_at = now() WHERE id = cast(:jobId as uuid)", nativeQuery = true)
  void approveModerationJob(@Param("jobId") String jobId);

  @Modifying
  @Query(value = """
      INSERT INTO moderation_jobs (media_asset_id, stage, status, details)
      VALUES (cast(:mediaId as uuid), cast(:stage as moderation_stage), 'pending'::moderation_status, cast(:details as jsonb))
      """, nativeQuery = true)
  void enqueueModerationStage(@Param("mediaId") String mediaId, @Param("stage") String stage, @Param("details") String details);

  @Query(value = """
      SELECT owner_user_id AS "ownerUserId", object_key AS "objectKey", bucket_name AS "bucketName",
             content_type AS "contentType", purpose::text, kind::text, file_size_bytes AS "fileSizeBytes",
             checksum_sha256 AS "checksumSha256", completion_etag AS "completionEtag"
      FROM media_assets WHERE id = cast(:id as uuid) AND state = 'scanning' FOR UPDATE
      """, nativeQuery = true)
  Map<String, Object> findAiMedia(@Param("id") String mediaId);

  @Modifying
  @Query(value = """
      UPDATE moderation_jobs SET status = 'approved'::moderation_status, reason_code = NULL,
        details = coalesce(details, '{}'::jsonb) || cast(:details as jsonb), completed_at = now()
      WHERE id = cast(:jobId as uuid)
      """, nativeQuery = true)
  void completeAiModerationJob(@Param("jobId") String jobId, @Param("details") String details);


  @Modifying
  @Query(value = """
      UPDATE media_assets SET screened_sha256 = checksum_sha256, screened_etag = completion_etag,
        review_bucket=:bucket, review_key=:key, review_version=:version, review_sha256=:sha,
        review_content_type=:type, review_size_bytes=:bytes, contact_second=:second,
        state=CASE WHEN purpose='verification_document' THEN 'approved'::media_state
                   ELSE 'human_review_pending'::media_state END, updated_at=now()
      WHERE id=cast(:mediaId as uuid) AND state='scanning' AND checksum_sha256=:source
        AND completion_etag=:etag AND review_key IS NULL
      """, nativeQuery = true)
  int bindReviewCopy(@Param("mediaId") String mediaId, @Param("source") String source, @Param("etag") String etag,
      @Param("bucket") String bucket, @Param("key") String key, @Param("version") String version,
      @Param("sha") String sha, @Param("type") String type, @Param("bytes") long bytes, @Param("second") Integer second);

  @Modifying
  @Query(value = """
      UPDATE moderation_jobs SET status='error', reason_code='scanner_unavailable',
        screening_available_at=now() + interval '30 minutes', screening_lease_token=NULL, screening_lease_until=NULL
      WHERE id=cast(:id as uuid)
      """, nativeQuery = true)
  void holdScreening(@Param("id") String id);

  @Query(value = """
      SELECT vr.assignment_id::text FROM verification_requests vr JOIN media_assets ma ON ma.owner_user_id=vr.user_id
        WHERE vr.id=cast(:requestId as uuid) AND vr.status IN ('pending','under_review')
        AND vr.assigned_verifier_user_id=cast(:actorUserId as uuid) AND vr.user_id<>cast(:actorUserId as uuid)
        AND ma.id=cast(:mediaId as uuid) AND ma.id=ANY(vr.document_media_ids) AND ma.purpose='verification_document'
        AND ma.profile_user_id=vr.user_id FOR SHARE OF vr
      """, nativeQuery = true)
  String verificationAssignment(@Param("requestId") String requestId, @Param("mediaId") String mediaId,
      @Param("actorUserId") String actorUserId);
}
