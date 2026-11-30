package com.illamhelp.api.auth;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.*;

import com.illamhelp.api.MemberHttpContract;
import com.illamhelp.api.jobs.JobSearchProjection;
import com.illamhelp.api.storage.StorageService;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicBoolean;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;

@EnabledIfEnvironmentVariable(named="PEOPLE_TEST_DB_PORT",matches="[0-9]+")
class DeletionCheckpointIntegrationTest extends MemberHttpContract {
  @Autowired AccountDeletionRepository deletions;

  @Test void reclaimedLeaseCannotAdvanceEitherPassAndFailureResumesAtTheLastCompletedKey() {
    UUID owner=UUID.randomUUID();
    String hash=owner.toString();
    var identity=mock(KeycloakAuthService.class);
    var storage=mock(StorageService.class);
    var fail=new AtomicBoolean(true);
    when(storage.eraseVersionPage(eq("private"),anyString())).thenAnswer(inv -> {
      if ("key-18".equals(inv.getArgument(1)) && fail.getAndSet(false)) throw new IllegalStateException("storage unavailable");
      return true;
    });
    var worker=new AccountDeletionWorker(deletions,identity,mock(JobSearchProjection.class),storage);
    database.update("INSERT INTO account_deletions(subject_hash,user_id) VALUES(?,?)",hash,owner);
    try {
      database.update("""
          INSERT INTO account_deletion_targets(subject_hash,bucket,object_key)
          SELECT ?,'private','key-'||lpad(n::text,2,'0') FROM generate_series(1,35) n
          """,hash);
      var stale=deletions.claim().orElseThrow();
      var targets=deletions.targets(stale);
      assertThat(targets).hasSize(16);
      database.update("UPDATE account_deletions SET lease_until=now()-interval '1 second' WHERE subject_hash=?",hash);
      assertThat(deletions.checkpoint(stale,targets.getFirst())).isFalse();
      worker.process();
      assertThat(cursor(hash)).isEqualTo("key-16");
      deletions.finishFirstPass(stale);
      worker.process();
      assertThat(cursor(hash)).isEqualTo("key-17");
      due(hash);
      worker.process();
      assertThat(cursor(hash)).isEqualTo("key-33");
      worker.process();
      assertThat(cursor(hash)).isNull();
      assertThat(count(hash)).isEqualTo(35);
      verify(identity).deleteIdentity(owner);
      verify(storage).eraseVersionPage("private","key-01");
      verify(storage,times(2)).eraseVersionPage("private","key-18");
      due(hash);
      worker.process();
      assertThat(count(hash)).isEqualTo(19);
      worker.process();
      worker.process();
      assertThat(count(hash)).isZero();
      assertThat(database.queryForObject("SELECT completed_at IS NOT NULL AND user_id IS NULL FROM account_deletions WHERE subject_hash=?",Boolean.class,hash)).isTrue();
      verify(identity).deleteIdentity(owner);
    } finally {
      database.update("DELETE FROM account_deletions WHERE subject_hash=?",hash);
    }
  }

  private String cursor(String hash) {
    return database.queryForObject("SELECT cursor_key FROM account_deletions WHERE subject_hash=?",String.class,hash);
  }

  private int count(String hash) {
    return database.queryForObject("SELECT count(*) FROM account_deletion_targets WHERE subject_hash=?",Integer.class,hash);
  }

  private void due(String hash) {
    database.update("UPDATE account_deletions SET available_at=now()-interval '1 second' WHERE subject_hash=?",hash);
  }
}
