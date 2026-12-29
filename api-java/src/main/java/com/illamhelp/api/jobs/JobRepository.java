package com.illamhelp.api.jobs;

import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface JobRepository extends JpaRepository<JobEntity, UUID> {
  String VISIBLE_JOB_SELECT = """
      SELECT j.id, j.seeker_user_id AS "seekerUserId", j.category, j.title, j.description, j.location_text AS "locationText", j.location_label AS "locationLabel",
             CASE WHEN j.status IN ('accepted','in_progress','completed','payment_done','payment_received')
               THEN NOT coalesce(worker_booking_eligible(j.assigned_provider_user_id), false) END AS "bookingPaused",
             to_char((accepted.updated_at + make_interval(mins => :windowMinutes)) AT TIME ZONE 'UTC',
                     'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "assignmentRevokeUntil",
             CASE WHEN accepted.id IS NOT NULL THEN
               to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') END AS "serverNow",
             j.location_latitude AS "locationLatitude", j.location_longitude AS "locationLongitude",
             j.visibility::text, j.status::text, j.assigned_provider_user_id AS "assignedProviderUserId",
             j.accepted_application_id AS "acceptedApplicationId", j.created_at AS "createdAt", j.updated_at AS "updatedAt",
             coalesce(nullif(trim(seeker.username), ''), 'member_' || substring(md5(seeker.id::text) FROM 1 FOR 10)) AS "seekerPublicUserId",
             CASE WHEN provider.id IS NULL THEN NULL ELSE
               coalesce(nullif(trim(provider.username), ''), 'member_' || substring(md5(provider.id::text) FROM 1 FOR 10)) END AS "assignedProviderPublicUserId"
      FROM jobs j JOIN users seeker ON seeker.id = j.seeker_user_id
      LEFT JOIN job_applications accepted ON accepted.id = j.accepted_application_id AND accepted.job_id = j.id
        AND accepted.status = 'accepted' AND j.status = 'accepted' AND j.seeker_user_id = cast(:userId as uuid)
      LEFT JOIN users provider ON provider.id = j.assigned_provider_user_id
      WHERE (j.seeker_user_id = cast(:userId as uuid) OR j.assigned_provider_user_id = cast(:userId as uuid)
        OR (j.status = 'posted' AND job_audience_allows(j.seeker_user_id, cast(:userId as uuid), j.visibility)))
      """;

  @Query(value = VISIBLE_JOB_SELECT + " AND j.id = :jobId", nativeQuery = true)
  Map<String, Object> findVisibleJob(@Param("userId") String userId, @Param("jobId") UUID jobId,
      @Param("windowMinutes") int windowMinutes);

  @Query(value = """
      WITH ranked_ids AS (
        SELECT cast(candidate.id as uuid) AS id, candidate.search_rank
        FROM unnest(cast(:preferredIds as text[])) WITH ORDINALITY AS candidate(id, search_rank)
      ), search_terms AS (
        SELECT lower(cast(:rankedQuery as text)) AS keyword,
               plainto_tsquery('simple', cast(:rankedQuery as text)) AS terms
      )
      SELECT j.id, j.seeker_user_id AS "seekerUserId", j.category, j.title, j.description, j.location_text AS "locationText", j.location_label AS "locationLabel",
             j.location_latitude AS "locationLatitude", j.location_longitude AS "locationLongitude",
             j.visibility::text, j.status::text, j.assigned_provider_user_id AS "assignedProviderUserId",
             j.accepted_application_id AS "acceptedApplicationId", j.created_at AS "createdAt", j.updated_at AS "updatedAt",
             coalesce(nullif(trim(seeker.username), ''), 'member_' || substring(md5(seeker.id::text) FROM 1 FOR 10)) AS "seekerPublicUserId",
             CASE WHEN provider.id IS NULL THEN NULL ELSE
               coalesce(nullif(trim(provider.username), ''), 'member_' || substring(md5(provider.id::text) FROM 1 FOR 10)) END AS "assignedProviderPublicUserId"
      FROM jobs j
      JOIN users seeker ON seeker.id = j.seeker_user_id
      LEFT JOIN users provider ON provider.id = j.assigned_provider_user_id
      LEFT JOIN ranked_ids ranked ON ranked.id = j.id
      LEFT JOIN public_areas area ON area.canonical = j.discover_area
      CROSS JOIN search_terms search
      WHERE (NOT :onlyIndexCandidates OR ranked.id IS NOT NULL)
        AND (j.seeker_user_id = cast(:userId as uuid) OR j.assigned_provider_user_id = cast(:userId as uuid)
        OR (j.status = 'posted' AND job_audience_allows(j.seeker_user_id, cast(:userId as uuid), j.visibility)))
        AND (j.seeker_user_id = cast(:userId as uuid) OR j.assigned_provider_user_id = cast(:userId as uuid)
          OR NOT EXISTS (SELECT 1 FROM job_applications mine WHERE mine.job_id = j.id
            AND mine.provider_user_id = cast(:userId as uuid) AND mine.status IN ('withdrawn', 'rejected', 'cancelled')))
        AND (cast(:q as text) IS NULL OR lower(j.title) LIKE :q OR lower(j.description) LIKE :q
          OR lower(j.category) LIKE :q OR lower(j.location_label) LIKE :q
          OR j.discover_area = public_area_key(search.keyword)
          OR j.search_vector @@ search.terms
          OR (length(search.keyword) >= 3 AND
            (search.keyword <% lower(j.title) OR search.keyword <% lower(j.location_label))))
        AND (cast(:category as text) IS NULL OR lower(j.category) LIKE :category)
        AND (cast(:locationText as text) IS NULL OR lower(j.location_label) LIKE :locationText
          OR j.discover_area = public_area_key(btrim(cast(:locationText as text), '%')))
        AND coalesce(cast(:minSeekerRating as double precision), 0) = 0
        AND (cast(:statuses as text) IS NULL OR j.status::text = ANY(string_to_array(:statuses, ',')))
        AND (cast(:visibility as text) IS NULL OR j.visibility::text = :visibility)
        AND (cast(:latitude as double precision) IS NULL OR
          job_distance_km(area.latitude, area.longitude, cast(:latitude as double precision),
            cast(:longitude as double precision)) <= job_radius_limit_km(cast(:radiusKm as double precision)))
      ORDER BY CASE WHEN lower(j.title) = search.keyword OR lower(j.category) = search.keyword THEN 0
             WHEN j.search_vector @@ search.terms THEN 1 ELSE 2 END,
        ts_rank_cd(j.search_vector, search.terms) DESC NULLS LAST,
        CASE WHEN search.keyword IS NOT NULL THEN ranked.search_rank END NULLS LAST,
        greatest(word_similarity(search.keyword, lower(j.title)),
                 word_similarity(search.keyword, lower(j.location_label))) DESC NULLS LAST,
        j.created_at DESC, j.id DESC LIMIT :limit
      """, nativeQuery = true)
  List<Map<String, Object>> searchVisible(@Param("preferredIds") String[] preferredIds, @Param("onlyIndexCandidates") boolean onlyIndexCandidates, @Param("userId") String userId, @Param("q") String query,
      @Param("rankedQuery") String rankedQuery, @Param("category") String category,
      @Param("locationText") String locationText, @Param("minSeekerRating") Double minSeekerRating, @Param("statuses") String statuses,
      @Param("visibility") String visibility, @Param("latitude") Double latitude,
      @Param("longitude") Double longitude, @Param("radiusKm") Double radiusKm, @Param("limit") int limit);

  @Query(value = """
      WITH created AS (
        INSERT INTO jobs (seeker_user_id, category, title, description, location_text, location_label, visibility, location_latitude, location_longitude)
        VALUES (cast(:userId as uuid), :category, :title, :description, :locationText, nullif(btrim(:locationLabel), ''), cast(:visibility as job_visibility),
                cast(:locationLatitude as double precision), cast(:locationLongitude as double precision))
        RETURNING id, seeker_user_id, category, title, description, location_text, location_latitude, location_longitude, visibility, status,
                  assigned_provider_user_id, accepted_application_id, created_at, updated_at
      )
      SELECT created.id, created.seeker_user_id AS "seekerUserId", created.category, created.title, created.description,
             created.location_text AS "locationText", created.location_latitude AS "locationLatitude",
             created.location_longitude AS "locationLongitude",
             created.visibility::text, created.status::text, created.assigned_provider_user_id AS "assignedProviderUserId",
             created.accepted_application_id AS "acceptedApplicationId", created.created_at AS "createdAt",
             created.updated_at AS "updatedAt"
      FROM created
      """, nativeQuery = true)
  Map<String, Object> createJob(@Param("userId") String userId, @Param("category") String category, @Param("title") String title,
      @Param("description") String description, @Param("locationText") String locationText,
      @Param("locationLabel") String locationLabel, @Param("visibility") String visibility,
      @Param("locationLatitude") Double locationLatitude, @Param("locationLongitude") Double locationLongitude);

  @Query(value = """
      SELECT j.id, j.seeker_user_id AS "seekerUserId", j.category, j.title, j.description,
             j.location_text AS "locationText", j.location_label AS "locationLabel", j.location_latitude AS "locationLatitude",
             j.location_longitude AS "locationLongitude",
             j.visibility::text, j.status::text, j.assigned_provider_user_id AS "assignedProviderUserId",
             j.accepted_application_id AS "acceptedApplicationId", j.created_at AS "createdAt", j.updated_at AS "updatedAt"
      FROM jobs j WHERE j.id = cast(:jobId as uuid)
      """, nativeQuery = true)
  Map<String, Object> findIndexableJob(@Param("jobId") String jobId);

  @Query(value = """
      SELECT j.seeker_user_id, j.status::text, j.visibility::text
      FROM jobs j WHERE j.id = cast(:jobId as uuid) AND (
        j.seeker_user_id = cast(:userId as uuid)
        OR job_audience_allows(j.seeker_user_id, cast(:userId as uuid), j.visibility))
      FOR SHARE OF j
      """, nativeQuery = true)
  Map<String, Object> applicationEligibility(@Param("userId") String userId, @Param("jobId") String jobId);

  @Query(value = """
      WITH created AS (
        INSERT INTO job_applications (job_id, provider_user_id, message)
        SELECT j.id, cast(:userId as uuid), cast(:message as text)
        FROM jobs j WHERE j.id = cast(:jobId as uuid)
          AND j.status = 'posted'::job_status
          AND j.seeker_user_id <> cast(:userId as uuid)
          AND job_audience_allows(j.seeker_user_id, cast(:userId as uuid), j.visibility)
        ON CONFLICT (job_id, provider_user_id) DO NOTHING
        RETURNING id, job_id, provider_user_id, status, message, created_at, updated_at
      )
      SELECT id, job_id AS "jobId", provider_user_id AS "providerUserId", status::text, message,
             created_at AS "createdAt", updated_at AS "updatedAt" FROM created
      """, nativeQuery = true)
  Map<String, Object> applyAuthorized(@Param("userId") String userId, @Param("jobId") String jobId, @Param("message") Object message);

  @Query(value = """
      SELECT ja.id, ja.job_id AS "jobId", ja.status::text, ja.message,
             ja.created_at AS "createdAt", ja.updated_at AS "updatedAt",
             coalesce(nullif(trim(provider.username), ''), 'member_' || substring(md5(provider.id::text) FROM 1 FOR 10)) AS "providerUserId"
      FROM job_applications ja JOIN users provider ON provider.id = ja.provider_user_id
      WHERE ja.job_id = cast(:jobId as uuid) AND ja.provider_user_id = cast(:actorUserId as uuid)
      """, nativeQuery = true)
  Map<String, Object> ownApplication(@Param("jobId") String jobId, @Param("actorUserId") String actorUserId);

  @Query(value = """
      SELECT ja.id, ja.job_id, ja.provider_user_id, ja.status::text, j.seeker_user_id, j.status::text AS job_status
      FROM job_applications ja JOIN jobs j ON j.id = ja.job_id WHERE ja.id = cast(:applicationId as uuid) FOR UPDATE OF j
      """, nativeQuery = true)
  Map<String, Object> applicationWithJob(@Param("applicationId") String applicationId);

  // Lock the worker before the job, in the same order as account deletion. These
  // lookups are deliberately participant-scoped. The job is re-read under lock.
  @Query(value = """
      SELECT u.id::text FROM users u
      JOIN job_applications a ON a.provider_user_id = u.id JOIN jobs j ON j.id = a.job_id
      WHERE a.id = cast(:id AS uuid) AND j.seeker_user_id = cast(:owner AS uuid)
        AND j.status = 'posted' AND a.status IN ('applied','shortlisted')
        AND job_audience_allows(j.seeker_user_id, u.id, j.visibility)
      FOR SHARE OF u
      """, nativeQuery = true)
  String lockApplicant(@Param("id") String id, @Param("owner") String owner);

  @Query(value = """
      SELECT u.id::text FROM users u JOIN jobs j ON j.assigned_provider_user_id = u.id
      WHERE j.id = cast(:id AS uuid) AND cast(:actor AS uuid) IN (j.seeker_user_id, u.id)
      FOR SHARE OF u
      """, nativeQuery = true)
  String lockAssignedWorker(@Param("id") String id, @Param("actor") String actor);

  // Submission and review serialize on the worker. Lock the latest request and
  // its files before reading the proof in a fresh READ COMMITTED statement.
  @Query(value = """
      SELECT m.id FROM (
        SELECT document_media_ids FROM verification_requests WHERE user_id = cast(:worker AS uuid)
        ORDER BY created_at DESC, id DESC LIMIT 1 FOR SHARE
      ) r JOIN media_assets m ON m.id = ANY(r.document_media_ids)
      ORDER BY m.id FOR SHARE OF m
      """, nativeQuery = true)
  List<UUID> lockWorkerDocuments(@Param("worker") String worker);

  @Query(value = "SELECT worker_booking_eligible(cast(:worker AS uuid))", nativeQuery = true)
  boolean workerEligible(@Param("worker") String worker);

  @Query(value = """
      SELECT id, job_id AS "jobId", provider_user_id AS "providerUserId", status::text, message,
             created_at AS "createdAt", updated_at AS "updatedAt"
      FROM job_applications WHERE id = cast(:applicationId as uuid)
      """, nativeQuery = true)
  Map<String, Object> applicationById(@Param("applicationId") String applicationId);

  @Query(value = """
      SELECT a.id, a.job_id AS "jobId", a.provider_user_id AS "providerUserId", a.status::text, a.message,
             a.created_at AS "createdAt", a.updated_at AS "updatedAt"
      FROM job_applications a JOIN jobs j ON j.id=a.job_id WHERE a.id=cast(:id as uuid)
        AND cast(:actor as uuid) IN (a.provider_user_id,j.seeker_user_id)
      """, nativeQuery = true)
  Map<String, Object> applicationByParticipant(@Param("id") String id, @Param("actor") String actor);

  // A private mark must never advance the time shown to the applicant.
  @Modifying
  @Query(value = """
      UPDATE job_applications a SET status = cast(:desired as application_status)
      FROM jobs j WHERE a.id = cast(:id as uuid) AND j.id = a.job_id
        AND j.seeker_user_id = cast(:actor as uuid) AND j.status = 'posted'
        AND a.status = cast(:expected as application_status)
        AND (:desired = 'applied' OR job_audience_allows(j.seeker_user_id, a.provider_user_id, j.visibility))
      """, nativeQuery = true)
  int changeShortlist(@Param("id") String id, @Param("actor") String actor,
      @Param("expected") String expected, @Param("desired") String desired);

  @Query(value = """
      SELECT a.id, a.job_id AS "jobId", a.status::text, a.message,
             a.created_at AS "createdAt", a.updated_at AS "updatedAt",
             coalesce(nullif(trim(u.username), ''), 'member_' || substring(md5(u.id::text) FROM 1 FOR 10)) AS "providerUserId"
      FROM job_applications a JOIN jobs j ON j.id = a.job_id JOIN users u ON u.id = a.provider_user_id
      WHERE a.id = cast(:id as uuid) AND j.seeker_user_id = cast(:actor as uuid) AND j.status = 'posted'
        AND a.status = cast(:desired as application_status)
        AND (:desired = 'applied' OR job_audience_allows(j.seeker_user_id, a.provider_user_id, j.visibility))
      """, nativeQuery = true)
  Map<String, Object> shortlistResult(@Param("id") String id, @Param("actor") String actor, @Param("desired") String desired);

  @Query(value = """
      WITH assigned AS (
        UPDATE jobs j SET status = 'accepted'::job_status,
          assigned_provider_user_id = ja.provider_user_id,
          accepted_application_id = ja.id, updated_at = now()
        FROM job_applications ja
        WHERE ja.id = cast(:applicationId as uuid) AND ja.job_id = j.id
          AND j.seeker_user_id = cast(:seekerUserId as uuid)
          AND j.status = 'posted'::job_status
          AND ja.status IN ('applied'::application_status, 'shortlisted'::application_status)
          AND job_audience_allows(j.seeker_user_id, ja.provider_user_id, j.visibility)
        RETURNING j.accepted_application_id
      ), changed AS (
        UPDATE job_applications ja SET status = 'accepted'::application_status, updated_at = clock_timestamp()
        FROM assigned a WHERE ja.id = a.accepted_application_id
          AND ja.status IN ('applied', 'shortlisted')
        RETURNING ja.id, ja.job_id, ja.provider_user_id, ja.status, ja.message, ja.created_at, ja.updated_at
      )
      SELECT id, job_id AS "jobId", provider_user_id AS "providerUserId", status::text, message,
             created_at AS "createdAt", updated_at AS "updatedAt" FROM changed
      """, nativeQuery = true)
  Map<String, Object> acceptAuthorized(@Param("applicationId") String applicationId, @Param("seekerUserId") String seekerUserId);

  // The job lock may have taken time. Compare against the database clock at the write.
  @Modifying
  @Query(value = """
      UPDATE job_applications SET status = 'rejected', updated_at = clock_timestamp()
      WHERE id = cast(:applicationId as uuid) AND status = 'accepted'
        AND updated_at + make_interval(mins => :windowMinutes) >= clock_timestamp()
      """, nativeQuery = true)
  int revokeWithinWindow(@Param("applicationId") String applicationId,
      @Param("windowMinutes") int windowMinutes);

  @Query(value = """
      WITH changed AS (
        UPDATE job_applications SET status = cast(:status as application_status), updated_at = now()
        WHERE id = cast(:applicationId as uuid)
          AND status IN ('applied'::application_status, 'shortlisted'::application_status)
        RETURNING id, job_id, provider_user_id, status, message, created_at, updated_at
      )
      SELECT id, job_id AS "jobId", provider_user_id AS "providerUserId", status::text, message,
             created_at AS "createdAt", updated_at AS "updatedAt" FROM changed
      """, nativeQuery = true)
  Map<String, Object> setApplicationStatus(@Param("applicationId") String applicationId, @Param("status") String status);

  // Only rows changed by this decision can emit a notice. The accepted worker and
  // already-final applications are excluded, even on a retry from a second client.
  @Modifying
  @Query(value = """
      WITH resolved AS (
        UPDATE job_applications
        SET status = CASE WHEN :cancelled THEN 'cancelled'::application_status ELSE 'rejected'::application_status END,
            updated_at = statement_timestamp()
        WHERE job_id = cast(:jobId as uuid) AND status IN ('applied', 'shortlisted')
        RETURNING id, job_id, provider_user_id
      )
      INSERT INTO notifications (user_id, type, title, body, data)
      SELECT provider_user_id,
             CASE WHEN :cancelled THEN 'job_application_cancelled'::notification_type ELSE 'job_application_rejected'::notification_type END,
             CASE WHEN :cancelled THEN 'Job cancelled' ELSE 'Application not selected' END,
             CASE WHEN :cancelled THEN 'The owner cancelled this job. You can find other work in Discover.'
                  ELSE 'This job has been filled. You can find other work in Discover.' END,
             jsonb_build_object('jobId', job_id, 'applicationId', id)
      FROM resolved
      """, nativeQuery = true)
  void resolvePendingApplications(@Param("jobId") String jobId, @Param("cancelled") boolean cancelled);

  @Query(value = "SELECT id, seeker_user_id, status::text, assigned_provider_user_id, accepted_application_id FROM jobs WHERE id = cast(:jobId as uuid) FOR UPDATE", nativeQuery = true)
  Map<String, Object> jobState(@Param("jobId") String jobId);

  @Query(value = """
      WITH changed AS (
        UPDATE jobs SET status = cast(:status as job_status), updated_at = now()
        WHERE id = cast(:jobId as uuid) AND status = cast(:expectedStatus as job_status)
        RETURNING id, seeker_user_id, category, title, description, location_text, location_label, visibility, status,
                  location_latitude, location_longitude,
                  assigned_provider_user_id, accepted_application_id, created_at, updated_at
      )
      SELECT id, seeker_user_id AS "seekerUserId", category, title, description, location_text AS "locationText", location_label AS "locationLabel",
             location_latitude AS "locationLatitude", location_longitude AS "locationLongitude",
             visibility::text, status::text, assigned_provider_user_id AS "assignedProviderUserId",
             accepted_application_id AS "acceptedApplicationId", created_at AS "createdAt", updated_at AS "updatedAt" FROM changed
      """, nativeQuery = true)
  Map<String, Object> transitionJobStatus(@Param("jobId") String jobId, @Param("expectedStatus") String expectedStatus,
      @Param("status") String status);

  @Modifying
  @Query(value = """
      UPDATE job_applications SET status = cast(:status as application_status), updated_at = now()
      WHERE id = cast(:applicationId as uuid) AND status = 'accepted'::application_status
      """, nativeQuery = true)
  void updateAcceptedApplicationStatus(@Param("applicationId") String applicationId, @Param("status") String status);

  @Query(value = """
      WITH changed AS (
        UPDATE jobs SET status = 'posted'::job_status, assigned_provider_user_id = null,
          accepted_application_id = null, updated_at = now()
        WHERE id = cast(:jobId as uuid) AND status = 'accepted'::job_status
        RETURNING id, seeker_user_id, category, title, description, location_text, location_label, visibility, status,
                  location_latitude, location_longitude,
                  assigned_provider_user_id, accepted_application_id, created_at, updated_at
      )
      SELECT id, seeker_user_id AS "seekerUserId", category, title, description, location_text AS "locationText", location_label AS "locationLabel",
             location_latitude AS "locationLatitude", location_longitude AS "locationLongitude",
             visibility::text, status::text, assigned_provider_user_id AS "assignedProviderUserId",
             accepted_application_id AS "acceptedApplicationId", created_at AS "createdAt", updated_at AS "updatedAt" FROM changed
      """, nativeQuery = true)
  Map<String, Object> reopenJob(@Param("jobId") String jobId);

  @Query(value = """
      SELECT coalesce(nullif(trim(username), ''), 'member_' || substring(md5(id::text) FROM 1 FOR 10))
      FROM users WHERE id = cast(:userId as uuid)
      """, nativeQuery = true)
  String findPublicUserId(@Param("userId") String userId);
}
