package com.illamhelp.api.auth;

import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

@Repository
public class AccountDeletionRepository {
  private static final Set<String> ACTIVE_BOOKINGS =
      Set.of("accepted", "in_progress", "completed", "payment_done", "payment_received");
  private final JdbcClient db;

  public AccountDeletionRepository(JdbcClient db) {
    this.db = db;
  }

  public boolean hasActiveBooking(UUID userId) {
    return member("""
        SELECT status::text FROM jobs
        WHERE seeker_user_id = :userId OR assigned_provider_user_id = :userId
        ORDER BY id FOR UPDATE
        """, userId).query(String.class).list().stream()
        .anyMatch(ACTIVE_BOOKINGS::contains);
  }

  public void enqueue(UUID userId) {
    // Stamp the sweep window at insert under the owner lock. A ticket can be issued
    // after the deletion transaction opens while the issuer is still checking proof.
    member("""
        INSERT INTO account_deletions (subject_hash, user_id)
        VALUES (encode(digest(cast(:userId AS text), 'sha256'), 'hex'), :userId)
        """, userId).update();
    // Wait for in-flight bindings and fence new ones until deletion targets are captured.
    member("""
        SELECT id FROM media_assets WHERE owner_user_id=:userId
          OR job_id IN (SELECT id FROM jobs WHERE seeker_user_id=:userId)
        ORDER BY id FOR UPDATE
        """, userId).query(UUID.class).list();
    member("""
        INSERT INTO account_deletion_targets (subject_hash, bucket, object_key)
        SELECT encode(digest(cast(:userId AS text), 'sha256'), 'hex'), bucket_name, object_key
        FROM media_assets
        WHERE owner_user_id = :userId OR job_id IN (SELECT id FROM jobs WHERE seeker_user_id = :userId)
        UNION
        SELECT encode(digest(cast(:userId AS text), 'sha256'), 'hex'), review_bucket, review_key
        FROM media_assets WHERE review_key IS NOT NULL AND
          (owner_user_id = :userId OR job_id IN (SELECT id FROM jobs WHERE seeker_user_id = :userId))
        UNION
        SELECT encode(digest(cast(:userId AS text), 'sha256'), 'hex'), '', cast(id AS text)
        FROM jobs WHERE seeker_user_id = :userId
        """, userId).update();
  }

  public void deleteMemberData(UUID userId) {
    member("""
        DELETE FROM media_assets
        WHERE owner_user_id = :userId OR job_id IN (SELECT id FROM jobs WHERE seeker_user_id = :userId)
        """, userId).update();
    member("DELETE FROM verification_requests WHERE user_id = :userId", userId).update();
    member("DELETE FROM notifications WHERE user_id = :userId", userId).update();
    member("DELETE FROM audit_events WHERE actor_user_id = :userId OR target_user_id = :userId", userId).update();
    member("DELETE FROM internal_event_outbox WHERE actor_user_id = :userId", userId).update();
    member("DELETE FROM users WHERE id = :userId", userId).update();
  }

  public Optional<Work> claim() {
    return db.sql("""
        WITH next AS (
          SELECT subject_hash FROM account_deletions
          WHERE completed_at IS NULL AND available_at <= statement_timestamp()
            AND (lease_until IS NULL OR lease_until <= statement_timestamp())
          ORDER BY available_at, subject_hash LIMIT 1 FOR UPDATE SKIP LOCKED
        )
        UPDATE account_deletions d
        SET lease_token = gen_random_uuid(), lease_until = clock_timestamp() + interval '10 minutes'
        FROM next WHERE d.subject_hash = next.subject_hash
        RETURNING d.subject_hash, d.user_id, d.first_pass_finished, d.lease_token, d.identity_erased
        """).query((rs, row) -> new Work(rs.getString(1), rs.getObject(2, UUID.class),
            rs.getBoolean(3), rs.getObject(4, UUID.class), rs.getBoolean(5))).optional();
  }

  public List<Target> targets(Work work) {
    return lease("""
        SELECT t.bucket, t.object_key FROM account_deletions d JOIN account_deletion_targets t USING (subject_hash)
        WHERE d.subject_hash=:hash AND d.lease_token=:token AND d.lease_until>clock_timestamp()
          AND (t.bucket='',t.bucket,t.object_key) >
              (coalesce(d.cursor_bucket='',false),coalesce(d.cursor_bucket,''),coalesce(d.cursor_key,''))
        ORDER BY (t.bucket=''),t.bucket,t.object_key LIMIT 16
        """, work).query((rs, row) -> new Target(rs.getString(1), rs.getString(2))).list();
  }

  public boolean identityErased(Work work) {
    return lease("""
        UPDATE account_deletions SET identity_erased=true
        WHERE subject_hash=:hash AND lease_token=:token AND lease_until>clock_timestamp()
        """, work).update() == 1;
  }

  public boolean checkpoint(Work work, Target target) {
    return lease("""
        WITH advanced AS (
          UPDATE account_deletions SET cursor_bucket=:bucket,cursor_key=:key,lease_until=clock_timestamp()+interval '10 minutes'
          WHERE subject_hash=:hash AND lease_token=:token AND lease_until>clock_timestamp() AND identity_erased
          RETURNING subject_hash, first_pass_finished
        ), removed AS (
          DELETE FROM account_deletion_targets t USING advanced a WHERE a.first_pass_finished
            AND t.subject_hash=a.subject_hash AND t.bucket=:bucket AND t.object_key=:key
        )
        SELECT EXISTS (SELECT 1 FROM advanced)
        """, work).param("bucket",target.bucket()).param("key",target.key()).query(Boolean.class).single();
  }

  public void yieldClaim(Work work) {
    lease("""
        UPDATE account_deletions SET lease_token=NULL,lease_until=NULL,available_at=clock_timestamp()
        WHERE subject_hash=:hash AND lease_token=:token AND lease_until>clock_timestamp()
        """, work).update();
  }

  public void finishFirstPass(Work work) {
    lease("""
        UPDATE account_deletions d SET first_pass_finished = true, cursor_bucket=NULL, cursor_key=NULL,
          lease_token=NULL, lease_until=NULL, available_at=greatest(requested_at + interval '16 minutes', clock_timestamp())
        WHERE subject_hash=:hash AND lease_token=:token AND lease_until>clock_timestamp()
          AND identity_erased AND NOT first_pass_finished
          AND NOT EXISTS (
            SELECT 1 FROM account_deletion_targets t WHERE t.subject_hash=d.subject_hash
              AND (t.bucket='',t.bucket,t.object_key) >
                  (coalesce(d.cursor_bucket='',false),coalesce(d.cursor_bucket,''),coalesce(d.cursor_key,''))
          )
        """, work).update();
  }

  // Only a failed search write can use this transition. Keep every target for the
  // final pass, including the failed search write. Never defer storage or identity.
  public boolean resumeStorageAfterSearchFailure(Work work) {
    return lease("""
        UPDATE account_deletions d SET first_pass_finished=true, cursor_bucket=NULL, cursor_key=NULL,
          lease_token=NULL, lease_until=NULL, available_at=clock_timestamp()
        WHERE subject_hash=:hash AND lease_token=:token AND lease_until>clock_timestamp()
          AND identity_erased AND NOT first_pass_finished
          AND requested_at + interval '16 minutes' <= clock_timestamp()
          AND NOT EXISTS (
            SELECT 1 FROM account_deletion_targets t WHERE t.subject_hash=d.subject_hash AND t.bucket<>''
              AND (t.bucket,t.object_key) > (coalesce(d.cursor_bucket,''),coalesce(d.cursor_key,''))
              AND d.cursor_bucket IS DISTINCT FROM ''
          )
        """, work).update() == 1;
  }

  public void complete(Work work) {
    lease("""
        UPDATE account_deletions SET completed_at = clock_timestamp(), user_id = NULL, cursor_bucket=NULL, cursor_key=NULL,
          lease_token=NULL, lease_until=NULL
        WHERE subject_hash=:hash AND lease_token=:token AND lease_until>clock_timestamp()
          AND identity_erased AND first_pass_finished
          AND NOT EXISTS (SELECT 1 FROM account_deletion_targets WHERE subject_hash=:hash)
        """, work).update();
  }

  public void retry(Work work) {
    lease("""
        UPDATE account_deletions SET lease_token=NULL, lease_until=NULL, available_at=clock_timestamp() + interval '1 minute'
        WHERE subject_hash=:hash AND lease_token=:token AND lease_until>clock_timestamp()
        """, work).update();
  }

  private JdbcClient.StatementSpec member(String sql, UUID userId) {
    return db.sql(sql).param("userId", userId);
  }

  private JdbcClient.StatementSpec lease(String sql, Work work) {
    return db.sql(sql).param("hash", work.subjectHash()).param("token", work.leaseToken());
  }

  public record Work(String subjectHash, UUID userId, boolean firstPassFinished, UUID leaseToken, boolean identityErased) {}
  public record Target(String bucket, String key) {}
}
