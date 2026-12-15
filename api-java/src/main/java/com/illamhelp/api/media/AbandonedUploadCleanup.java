package com.illamhelp.api.media;

import com.illamhelp.api.storage.StorageService;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

@Component
@ConditionalOnProperty(name = "illamhelp.cleanup-worker-enabled", matchIfMissing = true)
class AbandonedUploadCleanup {
  private static final Logger LOG = LoggerFactory.getLogger(AbandonedUploadCleanup.class);
  private final JdbcClient db;
  private final StorageService storage;

  AbandonedUploadCleanup(JdbcClient db, StorageService storage) {
    this.db = db;
    this.storage = storage;
  }

  @Scheduled(fixedDelayString = "${illamhelp.upload-cleanup-delay-ms:5000}")
  void sweep() {
    sweepUnboundCopies();
    for (int count = 0; count < 16; count++) {
      var work = db.sql("""
          WITH due AS (
            SELECT id FROM media_assets WHERE state='uploaded' AND upload_cleanup_after <= now()
            ORDER BY upload_cleanup_after, id LIMIT 1 FOR UPDATE SKIP LOCKED
          )
          UPDATE media_assets m SET upload_cleanup_token=gen_random_uuid(), upload_cleanup_after=now()+interval '2 minutes'
          FROM due WHERE m.id=due.id RETURNING m.id, m.bucket_name, m.object_key, m.upload_cleanup_token
          """).query((r, n) -> new Work(r.getObject(1, UUID.class), r.getString(2), r.getString(3),
              r.getObject(4, UUID.class))).optional();
      if (work.isEmpty()) return;
      var item = work.get();
      try {
        if (!storage.eraseVersionPage(item.bucket(), item.key())) continue;
        db.sql("DELETE FROM media_assets WHERE id=? AND state='uploaded' AND upload_cleanup_token=? AND upload_cleanup_after>now()")
            .params(item.id(), item.token()).update();
      } catch (RuntimeException failure) {
        LOG.warn("Abandoned upload cleanup will retry after {}", failure.getClass().getSimpleName());
        return;
      }
    }
  }

  private void sweepUnboundCopies() {
    for (int count = 0; count < 16; count++) {
      var copy = db.sql("""
          WITH due AS (
            SELECT object_key FROM media_copy_staging WHERE cleanup_after <= now()
            ORDER BY cleanup_after, object_key LIMIT 1 FOR UPDATE SKIP LOCKED
          )
          UPDATE media_copy_staging s SET abandoned=true, cleanup_after=now()+interval '2 minutes'
          FROM due WHERE s.object_key=due.object_key RETURNING s.bucket_name,s.object_key
          """).query((r,n) -> new PendingCopy(r.getString(1),r.getString(2))).optional();
      if (copy.isEmpty()) return;
      var item = copy.get();
      try {
        if (storage.eraseVersionPage(item.bucket(), item.key())) {
          db.sql("DELETE FROM media_copy_staging WHERE object_key=? AND abandoned").param(item.key()).update();
        }
      } catch (RuntimeException failure) {
        LOG.warn("Unbound review cleanup will retry after {}", failure.getClass().getSimpleName());
        return;
      }
    }
  }

  private record PendingCopy(String bucket, String key) {}

  private record Work(UUID id, String bucket, String key, UUID token) {}
}
