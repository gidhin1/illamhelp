package com.illamhelp.api.events;

import java.util.List;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

@Repository
class OutboxQueue {
  record Claim(UUID id, UUID token, String subject, byte[] bytes, long order) {}
  private final JdbcClient db;

  OutboxQueue(JdbcClient db) {
    this.db = db;
  }

  List<Claim> claim() {
    return db.sql("""
        WITH due AS (
          SELECT e.id FROM internal_event_outbox e
          WHERE e.status='pending' AND e.available_at <= now() AND NOT EXISTS (
            SELECT 1 FROM internal_event_outbox earlier WHERE earlier.aggregate_key=e.aggregate_key
            AND earlier.delivery_order<e.delivery_order AND earlier.status<>'published')
          ORDER BY e.available_at,e.delivery_order LIMIT 16 FOR UPDATE OF e SKIP LOCKED
        )
        UPDATE internal_event_outbox e SET lease_token=gen_random_uuid(), available_at=now()+interval '1 minute'
        FROM due WHERE e.id=due.id RETURNING e.id,e.lease_token,e.event_name,e.payload_protobuf,e.delivery_order
        """).query((rs,i) -> new Claim(rs.getObject(1,UUID.class), rs.getObject(2,UUID.class),
            rs.getString(3),rs.getBytes(4),rs.getLong(5))).list();
  }

  boolean published(Claim item) {
    return db.sql("""
        UPDATE internal_event_outbox SET status='published',published_at=now(),lease_token=NULL,last_error=NULL
        WHERE id=:id AND lease_token=:token AND status='pending'
        """).param("id",item.id()).param("token",item.token()).update()==1;
  }

  void retry(Claim item) {
    db.sql("""
        UPDATE internal_event_outbox SET attempt_count=attempt_count+1,lease_token=NULL,
          status=CASE WHEN attempt_count>=7 THEN 'failed' ELSE 'pending' END, last_error='publish_failed',
          available_at=now()+make_interval(secs=>least(300, power(2,least(attempt_count,8))::int))
        WHERE id=:id AND lease_token=:token AND status='pending'
        """).param("id",item.id()).param("token",item.token()).update();
  }

  void quarantine(long sequence, UUID job, String reason) {
    db.sql("""
        INSERT INTO job_search_delivery_failures(stream_sequence,job_id,reason) VALUES (:seq,:job,:reason)
        ON CONFLICT(stream_sequence) DO NOTHING
        """).param("seq",sequence).param("job",job).param("reason",reason).update();
  }

  double oldestPendingSeconds() {
    return db.sql("""
        SELECT coalesce(extract(epoch FROM now()-min(created_at)),0) FROM internal_event_outbox WHERE status='pending'
        """).query(Double.class).single();
  }

  void prune() {
    db.sql("""
        DELETE FROM internal_event_outbox WHERE id IN (SELECT id FROM internal_event_outbox
          WHERE status='published' AND published_at < now()-interval '7 days'
          ORDER BY published_at LIMIT 500 FOR UPDATE SKIP LOCKED)
        """).update();
  }
}
