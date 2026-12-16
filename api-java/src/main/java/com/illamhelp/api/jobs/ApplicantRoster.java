package com.illamhelp.api.jobs;

import com.illamhelp.api.common.ApiException;
import com.illamhelp.api.common.ScopedListCursor;
import java.nio.ByteBuffer;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Base64;
import java.util.List;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;

@Service
public class ApplicantRoster {
  public record Page(List<JobsService.ApplicationRecord> items, long total, String nextCursor, int limit) {}
  private record Window(long total, UUID anchor, long delivered, ScopedListCursor.Position after, Instant expiry) {}
  private static final int WINDOW_BYTES = 4 * Long.BYTES;
  private static final int PREFIX_LENGTH = (8 * WINDOW_BYTES + 5) / 6;

  private final JdbcClient db;
  private final JobRepository jobs;
  private final ScopedListCursor cursors;
  private final TransactionTemplate fence;

  public ApplicantRoster(JdbcClient db, JobRepository jobs, ScopedListCursor cursors, PlatformTransactionManager transactions) {
    this.db = db;
    this.jobs = jobs;
    this.cursors = cursors;
    this.fence = new TransactionTemplate(transactions);
    this.fence.setIsolationLevel(TransactionDefinition.ISOLATION_READ_COMMITTED);
  }

  // A continuation rechecks ownership and reads current decisions without locking or recounting.
  public Page page(UUID actor, UUID job, Integer requested, String cursor, boolean shortlistedOnly) {
    int limit = requested == null ? 20 : requested;
    if (limit < 1 || limit > 100) {
      throw new ApiException(HttpStatus.BAD_REQUEST, "Application limit must be between 1 and 100.");
    }
    // Bind filtered pages to the exact membership. A change above the cursor (even a
    // same-size swap) must also restart the list. The unfiltered intake stays stable.
    String selection = shortlistedOnly ? " AND a.status = 'shortlisted'" : "";
    String stamp = shortlistedOnly ? shortlistStamp(actor, job) : "";
    String scope = actor + "/applicants/" + job + "/" + (shortlistedOnly ? "shortlist/" + stamp + "/" : "all/");
    Window window = cursor == null ? first(actor, job, selection) : resume(scope, cursor);
    if (window == null) {
      if (shortlistedOnly) return new Page(List.of(), 0, null, limit);
      var own = jobs.ownApplication(job.toString(), actor.toString());
      if (own == null || own.isEmpty()) return new Page(List.of(), 0, null, limit);
      return new Page(List.of(JobsService.applicationRecord(own)), 1, null, limit);
    }
    String seek = window.after() == null ? "" : " AND (a.created_at, a.id) < (:time, :id)";
    var query = db.sql("""
        SELECT a.id, a.status::text, a.message, a.created_at, a.updated_at,
               coalesce(nullif(trim(u.username), ''), 'member_' || substring(md5(u.id::text) FROM 1 FOR 10)) AS provider
        FROM job_applications a JOIN users u ON u.id = a.provider_user_id
        WHERE a.job_id = :job AND a.intake_order <= (
          SELECT intake_order FROM job_applications WHERE id = :anchor AND job_id = :job)
          AND EXISTS (SELECT FROM jobs WHERE id = :job AND seeker_user_id = :actor)
        """ + selection + seek + " ORDER BY a.created_at DESC, a.id DESC LIMIT :fetch")
        .param("job", job).param("actor", actor).param("anchor", window.anchor()).param("fetch", limit + 1);
    if (window.after() != null) {
      query.param("time", window.after().createdAt().atOffset(ZoneOffset.UTC)).param("id", window.after().id());
    }
    var hits = query.query((r, i) -> new JobsService.ApplicationRecord(
        r.getString("id"), job.toString(), r.getString("provider"), r.getString("status"), r.getString("message"),
        r.getTimestamp("created_at").toInstant().toString(), r.getTimestamp("updated_at").toInstant().toString())).list();
    // A removed applicant or lost ownership must not produce a misleading final count.
    if (shortlistedOnly && !stamp.equals(shortlistStamp(actor, job))) throw ScopedListCursor.invalid();
    if (hits.size() != Math.min(limit + 1, window.total() - window.delivered())) throw ScopedListCursor.invalid();
    if (hits.size() <= limit) return new Page(hits, window.total(), null, limit);
    var last = hits.get(limit - 1);
    var position = new ScopedListCursor.Position(Instant.parse(last.createdAt()), UUID.fromString(last.id()));
    String prefix = Base64.getUrlEncoder().withoutPadding().encodeToString(ByteBuffer.allocate(WINDOW_BYTES)
        .putLong(window.total()).putLong(window.anchor().getMostSignificantBits())
        .putLong(window.anchor().getLeastSignificantBits()).putLong(window.delivered() + limit).array());
    String next = prefix + cursors.encodeUntil(scope + prefix, position, window.expiry());
    return new Page(hits.subList(0, limit), window.total(), next, limit);
  }

  private String shortlistStamp(UUID actor, UUID job) {
    return db.sql("""
        SELECT coalesce(extract(epoch FROM shortlist_changed_at)::text, 'empty')
        FROM jobs WHERE id = :job AND seeker_user_id = :actor
        """).param("job", job).param("actor", actor).query(String.class).optional()
        .orElseThrow(() -> new ApiException(HttpStatus.FORBIDDEN, "Only the job owner can filter applicants."));
  }

  private Window first(UUID actor, UUID job, String selection) {
    // IDs can be allocated out of commit order. Wait for earlier Apply commands (FOR SHARE),
    // then take a new READ COMMITTED snapshot. Release the lock before the count or joins.
    UUID anchor = fence.execute(status -> {
      boolean owner = db.sql("SELECT 1 FROM jobs WHERE id = :job AND seeker_user_id = :actor FOR UPDATE")
          .param("job", job).param("actor", actor).query(Integer.class).optional().isPresent();
      if (!owner) return null;
      return db.sql("SELECT id FROM job_applications WHERE job_id = :job ORDER BY intake_order DESC LIMIT 1")
          .param("job", job).query(UUID.class).optional().orElse(null);
    });
    if (anchor == null) return null;
    // Carry a job-scoped application ID in the cursor, never the global intake sequence.
    long total = db.sql("""
        SELECT count(*) FROM job_applications a
        WHERE a.job_id = :job AND a.intake_order <= (
          SELECT intake_order FROM job_applications WHERE id = :anchor AND job_id = :job)
          AND EXISTS (SELECT FROM jobs WHERE id = :job AND seeker_user_id = :actor)
        """ + selection).param("job", job).param("actor", actor).param("anchor", anchor).query(Long.class).single();
    return new Window(total, anchor, 0, null, cursors.now().plusSeconds(ScopedListCursor.TTL_SECONDS));
  }

  private Window resume(String scope, String cursor) {
    if (cursor.length() <= PREFIX_LENGTH || cursor.length() > PREFIX_LENGTH + 100) throw ScopedListCursor.invalid();
    // Authenticate the count, fence and progress before interpreting any of them.
    String prefix = cursor.substring(0, PREFIX_LENGTH);
    var token = cursors.decodeToken(scope + prefix, cursor.substring(PREFIX_LENGTH));
    ByteBuffer fields = ByteBuffer.wrap(Base64.getUrlDecoder().decode(prefix));
    return new Window(fields.getLong(), new UUID(fields.getLong(), fields.getLong()), fields.getLong(),
        token.position(), token.expiresAt());
  }
}
