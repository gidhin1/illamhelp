package com.illamhelp.api.auth;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.*;

import com.illamhelp.api.MemberHttpContract;
import com.illamhelp.api.common.ApiException;
import com.illamhelp.api.jobs.JobSearchProjection;
import com.illamhelp.api.storage.StorageService;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpStatus;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;

@EnabledIfEnvironmentVariable(named="PEOPLE_TEST_DB_PORT",matches="[0-9]+")
class DeletionCheckpointIntegrationTest extends MemberHttpContract {
  @Autowired AccountDeletionRepository deletions;
  @Autowired JwtDecoder tokens;
  @MockitoSpyBean KeycloakAuthService identities;

  @DisplayName("TC-ACC-002-B A delayed proof lookup sees the accepted deletion even after identity cleanup")
  @ParameterizedTest(name = "issuer lookup unavailable = {0}")
  @ValueSource(booleans = {false, true})
  void concurrentDeletionSurvivesInterruptedRevocation(boolean unavailable) throws Exception {
    UUID owner = UUID.randomUUID();
    String path = "/auth/account-deletion";
    String body = "{\"text\":\"DELETE\"}";
    String client = "illamhelp-member-web";
    var delayed = Jwt.withTokenValue("delayed").header("alg", "test").subject(owner.toString())
        .claim("email", "verified@example.test").claim("email_verified", true)
        .claim("typ", "Bearer").claim("azp", client).audience(List.of("illamhelp-api"))
        .claim("sid", "removing").build();
    var fresh = Jwt.withTokenValue("fresh").header("alg", "test").subject(owner.toString())
        .claim("email", "verified@example.test").claim("email_verified", true)
        .claim("typ", "Bearer").claim("azp", client).audience(List.of("illamhelp-api"))
        .claim("auth_time", Instant.now().getEpochSecond()).build();
    when(tokens.decode("delayed")).thenReturn(delayed);
    when(tokens.decode("fresh")).thenReturn(fresh);
    var checking = new CountDownLatch(1);
    var resume = new CountDownLatch(1);
    doAnswer(inv -> {
      checking.countDown();
      if (!resume.await(7, TimeUnit.SECONDS)) throw new AssertionError("Issuer lookup was not released");
      if (unavailable) throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "Issuer unavailable");
      return null;
    }).when(identities).sessionStartedAt(owner, "removing");
    // The first delete lost its reply. An idempotent second delete confirms
    // removal. Neither the retry nor the second sweep may restore local access.
    var issuer = mock(KeycloakAuthService.class);
    doThrow(new IllegalStateException("Lost reply")).doNothing().when(issuer).deleteIdentity(owner);
    var worker = new AccountDeletionWorker(deletions, issuer, mock(JobSearchProjection.class), mock(StorageService.class));
    member(owner, "erase_" + owner.toString().substring(0, 12), "Fixture");
    try (var executor = Executors.newSingleThreadExecutor()) {
      var duplicate = executor.submit(() -> send("delayed", path, body, null));
      try {
        assertThat(checking.await(4, TimeUnit.SECONDS)).isTrue();
        loseReply("fresh", path, body, null, 202);
        assertThat(get("delayed", "/profiles/me").statusCode()).isEqualTo(403);
        String hash = database.queryForObject("SELECT subject_hash FROM account_deletions WHERE user_id=?", String.class, owner);
        worker.process();
        assertThat(database.queryForObject("""
            SELECT NOT identity_erased AND NOT first_pass_finished AND completed_at IS NULL
              AND lease_token IS NULL AND available_at > now()
            FROM account_deletions WHERE subject_hash=?
            """, Boolean.class, hash)).isTrue();
        worker.process();
        verify(issuer).deleteIdentity(owner);
        due(hash);
        worker.process();
        assertThat(database.queryForObject("""
            SELECT identity_erased AND first_pass_finished AND completed_at IS NULL
              AND available_at >= requested_at + interval '16 minutes'
            FROM account_deletions WHERE subject_hash=?
            """, Boolean.class, hash)).isTrue();
        due(hash);
        worker.process();
        assertThat(database.queryForObject("""
            SELECT user_id IS NULL AND completed_at IS NOT NULL FROM account_deletions WHERE subject_hash=?
            """, Boolean.class, hash)).isTrue();
        verify(issuer, times(2)).deleteIdentity(owner);
      } finally {
        resume.countDown();
      }
      assertThat(duplicate.get(5, TimeUnit.SECONDS).statusCode()).isEqualTo(202);
      assertThat(send("delayed", path, body, null).statusCode()).isEqualTo(202);
      verify(identities).sessionStartedAt(owner, "removing");
      assertThat(get("fresh", "/profiles/me").statusCode()).isEqualTo(403);
      assertThat(database.queryForObject("SELECT count(*) FROM users WHERE id=?", Integer.class, owner)).isZero();
    } finally {
      database.update("DELETE FROM account_deletions WHERE subject_hash=encode(digest(?,'sha256'),'hex')", owner.toString());
      database.update("DELETE FROM users WHERE id=?", owner);
    }
  }

  @Test
  @DisplayName("TC-ACC-005-A An interrupted worker cannot displace the retry or skip either sweep")
  void lateWorkerCannotAcknowledgeTheNewClaim() throws Exception {
    UUID owner = UUID.randomUUID();
    String hash = owner.toString();
    var issuer = mock(KeycloakAuthService.class);
    var storage = mock(StorageService.class);
    var paused = new CountDownLatch(1);
    var resume = new CountDownLatch(1);
    when(storage.eraseVersionPage("private", "pending")).thenAnswer(inv -> {
      paused.countDown();
      if (!resume.await(8, TimeUnit.SECONDS)) throw new AssertionError("Interrupted erase was not released");
      return true;
    }).thenThrow(new IllegalStateException("No confirmation")).thenReturn(true);
    var first = new AccountDeletionWorker(deletions, issuer, mock(JobSearchProjection.class), storage);
    var second = new AccountDeletionWorker(deletions, issuer, mock(JobSearchProjection.class), storage);
    database.update("INSERT INTO account_deletions(subject_hash,user_id) VALUES(?,?)", hash, owner);
    try (var executor = Executors.newSingleThreadExecutor()) {
      database.update("INSERT INTO account_deletion_targets(subject_hash,bucket,object_key) VALUES(?,'private','pending')", hash);
      var outstanding = executor.submit(first::process);
      try {
        assertThat(paused.await(5, TimeUnit.SECONDS)).isTrue();
        assertThat(deletions.claim()).isEmpty();
        assertThat(database.update("""
            UPDATE account_deletions SET lease_until=clock_timestamp()
            WHERE subject_hash=? AND lease_until BETWEEN clock_timestamp()+interval '9 minutes'
              AND clock_timestamp()+interval '10 minutes' AND identity_erased
            """, hash)).isOne();
        var beforeRetry = database.queryForObject("SELECT clock_timestamp()", java.sql.Timestamp.class);
        second.process();
        assertThat(database.queryForObject("""
            SELECT lease_token IS NULL AND available_at BETWEEN CAST(? AS timestamptz)+interval '1 minute'
              AND clock_timestamp()+interval '1 minute' FROM account_deletions WHERE subject_hash=?
            """, Boolean.class, beforeRetry, hash)).isTrue();
      } finally {
        resume.countDown();
      }
      outstanding.get(5, TimeUnit.SECONDS);
      assertThat(cursor(hash)).isNull();
      assertThat(deletions.claim()).isEmpty();
      due(hash);
      second.process();
      assertThat(count(hash)).isOne();
      assertThat(deletions.claim()).isEmpty();
      due(hash);
      second.process();
      assertThat(count(hash)).isZero();
      verify(issuer).deleteIdentity(owner);
      verify(storage, times(4)).eraseVersionPage("private", "pending");
    } finally {
      database.update("DELETE FROM account_deletions WHERE subject_hash=?", hash);
    }
  }

  @Test
  @DisplayName("TC-ACC-005-A An empty target list does not waive issuer removal or the second pass")
  void completionRequiresBothPhases() {
    UUID owner = UUID.randomUUID();
    String hash = owner.toString();
    database.update("INSERT INTO account_deletions(subject_hash,user_id) VALUES(?,?)", hash, owner);
    try {
      var claim = deletions.claim().orElseThrow();
      deletions.complete(claim);
      deletions.finishFirstPass(claim);
      assertThat(deletions.identityErased(claim)).isTrue();
      deletions.complete(claim);
      deletions.finishFirstPass(claim);
      assertThat(database.queryForObject("""
          SELECT first_pass_finished AND user_id=? AND completed_at IS NULL
            AND available_at >= requested_at + interval '16 minutes'
          FROM account_deletions WHERE subject_hash=?
          """, Boolean.class, owner, hash)).isTrue();
      due(hash);
      var finalClaim = deletions.claim().orElseThrow();
      deletions.complete(claim);
      deletions.retry(claim);
      deletions.finishFirstPass(finalClaim);
      deletions.complete(finalClaim);
      assertThat(database.queryForObject("""
          SELECT completed_at IS NOT NULL AND user_id IS NULL
          FROM account_deletions WHERE subject_hash=?
          """, Boolean.class, hash)).isTrue();
    } finally {
      database.update("DELETE FROM account_deletions WHERE subject_hash=?", hash);
    }
  }

  @Test
  @DisplayName("TC-ACC-005-A Reclaim and retry resume at the last confirmed key")
  void reclaimedLeaseCannotAdvanceEitherPassAndFailureResumesAtTheLastCompletedKey() {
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

  @Test
  @DisplayName("TC-ACC-005-B A search outage cannot hold late uploads past the second sweep")
  void bothStoragePassesProgressWhileSearchRemainsUnavailable() {
    UUID owner = UUID.randomUUID(), firstJob = new UUID(0, 1), job = new UUID(0, 2);
    String hash = owner.toString();
    var identity = mock(KeycloakAuthService.class);
    var search = mock(JobSearchProjection.class);
    var storage = mock(StorageService.class);
    var offline = new AtomicBoolean(true);
    doAnswer(call -> {
      if (offline.get()) throw new IllegalStateException("search offline");
      return null;
    }).when(search).refresh(job);
    when(storage.eraseVersionPage(anyString(), anyString())).thenReturn(true);
    var worker = new AccountDeletionWorker(deletions, identity, search, storage);
    database.update("INSERT INTO account_deletions(subject_hash,user_id) VALUES(?,?)", hash, owner);
    try {
      database.update("""
          INSERT INTO account_deletion_targets(subject_hash,bucket,object_key)
          SELECT ?, 'private', 'key-'||n FROM generate_series(1,17) n
          """, hash);
      database.update("INSERT INTO account_deletion_targets(subject_hash,bucket,object_key) VALUES(?,'',?),(?,'',?)",
          hash, firstJob.toString(), hash, job.toString());
      worker.process();
      verify(storage, times(16)).eraseVersionPage(eq("private"), anyString());
      worker.process();
      verify(storage, times(17)).eraseVersionPage(eq("private"), anyString());
      verify(search).refresh(job);
      assertThat(deletions.claim()).isEmpty();
      assertThat(cursor(hash)).isEqualTo(firstJob.toString());
      assertThat(count(hash)).isEqualTo(19);
      due(hash);
      worker.process();
      verify(storage, times(17)).eraseVersionPage(eq("private"), anyString());
      // Advance only the synthetic ticket window. The search service is still down.
      database.update("""
          UPDATE account_deletions SET requested_at=clock_timestamp()-interval '17 minutes',
            available_at=clock_timestamp() WHERE subject_hash=?
          """, hash);
      for (int claim = 0; claim < 3; claim++) worker.process();
      verify(storage, times(34)).eraseVersionPage(eq("private"), anyString());
      assertThat(count(hash)).isOne();
      assertThat(database.queryForObject("""
          SELECT completed_at IS NULL AND user_id=? AND lease_token IS NULL AND available_at>clock_timestamp()
          FROM account_deletions WHERE subject_hash=?
          """, Boolean.class, owner, hash)).isTrue();
      offline.set(false);
      due(hash);
      worker.process();
      assertThat(count(hash)).isZero();
      assertThat(database.queryForObject("""
          SELECT completed_at IS NOT NULL AND user_id IS NULL FROM account_deletions WHERE subject_hash=?
          """, Boolean.class, hash)).isTrue();
      verify(identity).deleteIdentity(owner);
      verify(storage, times(34)).eraseVersionPage(eq("private"), anyString());
      verify(search, times(2)).refresh(firstJob);
      verify(search, times(5)).refresh(job);
    } finally {
      database.update("DELETE FROM account_deletions WHERE subject_hash=?", hash);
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
