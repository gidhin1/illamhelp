package com.illamhelp.api.auth;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.contains;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.illamhelp.api.auth.AccountDeletionRepository.Target;
import com.illamhelp.api.auth.AccountDeletionRepository.Work;
import com.illamhelp.api.jobs.JobSearchProjection;
import com.illamhelp.api.storage.StorageService;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.simple.JdbcClient;

class AccountDeletionCleanupTest {
  private final UUID user = UUID.randomUUID();
  private final UUID lease = UUID.randomUUID();

  @Test
  void persistsAllDeletionTargetsBeforeDeletingRecords() {
    JdbcClient db = mock(JdbcClient.class);
    var statement = mock(JdbcClient.StatementSpec.class);
    when(db.sql(anyString())).thenReturn(statement);
    when(statement.param(eq("userId"), eq(user))).thenReturn(statement);
    @SuppressWarnings("unchecked")
    JdbcClient.MappedQuerySpec<UUID> locked = mock(JdbcClient.MappedQuerySpec.class);
    when(statement.query(UUID.class)).thenReturn(locked);
    AccountDeletionRepository repository = new AccountDeletionRepository(db);

    repository.enqueue(user);
    repository.deleteMemberData(user);

    var operations = inOrder(db);
    operations.verify(db).sql(contains("INSERT INTO account_deletions"));
    operations.verify(db).sql(contains("ORDER BY id FOR UPDATE"));
    operations.verify(db).sql(contains("review_bucket, review_key"));
    org.mockito.Mockito.verify(locked).list();
    operations.verify(db).sql(contains("DELETE FROM media_assets"));
    operations.verify(db).sql(contains("DELETE FROM verification_requests"));
    operations.verify(db).sql(contains("DELETE FROM notifications"));
    operations.verify(db).sql(contains("DELETE FROM audit_events"));
    operations.verify(db).sql(contains("DELETE FROM internal_event_outbox"));
    operations.verify(db).sql(contains("DELETE FROM users"));
  }

  @Test
  void locksAllBookingsAndKeepsPaidButUnclosedBookingsActive() {
    JdbcClient db = mock(JdbcClient.class);
    var statement = mock(JdbcClient.StatementSpec.class);
    @SuppressWarnings("unchecked")
    JdbcClient.MappedQuerySpec<String> results = mock(JdbcClient.MappedQuerySpec.class);
    when(db.sql(contains("ORDER BY id FOR UPDATE"))).thenReturn(statement);
    when(statement.param("userId", user)).thenReturn(statement);
    when(statement.query(String.class)).thenReturn(results);
    when(results.list()).thenReturn(List.of("posted", "closed"), List.of("posted", "payment_received"));
    var repository = new AccountDeletionRepository(db);

    assertThat(repository.hasActiveBooking(user)).isFalse();
    assertThat(repository.hasActiveBooking(user)).isTrue();
  }

  @Test
  void queueUpdatesAreBoundToTheClaimedLease() {
    JdbcClient db = mock(JdbcClient.class);
    var statement = mock(JdbcClient.StatementSpec.class);
    when(db.sql(anyString())).thenReturn(statement);
    when(statement.param("hash", "tombstone")).thenReturn(statement);
    when(statement.param("token", lease)).thenReturn(statement);
    var repository = new AccountDeletionRepository(db);
    var work = new Work("tombstone", user, false, lease, false);

    repository.finishFirstPass(work);
    repository.complete(work);
    repository.retry(work);

    var operations = inOrder(db, statement);
    for (String change : List.of("first_pass_finished = true", "user_id = NULL", "interval '1 minute'")) {
      operations.verify(db).sql(contains(change));
      operations.verify(statement).param("hash", "tombstone");
      operations.verify(statement).param("token", lease);
      operations.verify(statement).update();
    }
  }

  @Test
  void erasesIdentityFirstAndRepeatsMediaAndSearchCleanupBeforeCompleting() {
    var repository = mock(AccountDeletionRepository.class);
    var keycloak = mock(KeycloakAuthService.class);
    var storage = mock(StorageService.class);
    var search = mock(JobSearchProjection.class);
    var worker = new AccountDeletionWorker(repository, keycloak, search, storage);
    var first = new Work("tombstone", user, false, lease, false);
    var second = new Work("tombstone", user, true, UUID.randomUUID(), true);
    List<Target> targets = List.of(new Target("", user.toString()), new Target("private", "test.mp4"));
    when(repository.claim()).thenReturn(Optional.of(first), Optional.of(second), Optional.empty());
    when(repository.targets(any())).thenReturn(targets);
    when(repository.identityErased(first)).thenReturn(true);
    when(repository.checkpoint(any(), any())).thenReturn(true);
    when(storage.eraseVersionPage(anyString(), anyString())).thenReturn(true);

    worker.process();
    worker.process();
    worker.process();

    var operations = inOrder(repository, keycloak, search, storage);
    operations.verify(keycloak).deleteIdentity(user);
    operations.verify(search).refresh(user);
    operations.verify(storage).eraseVersionPage("private", "test.mp4");
    operations.verify(repository).finishFirstPass(first);
    operations.verify(search).refresh(user);
    operations.verify(storage).eraseVersionPage("private", "test.mp4");
    operations.verify(repository).complete(second);
    verify(keycloak).deleteIdentity(user);
  }

  @Test
  void retainsWorkForRetryWhenStorageIsUnavailable() {
    var repository = mock(AccountDeletionRepository.class);
    var storage = mock(StorageService.class);
    var work = new Work("tombstone", user, true, lease, true);
    when(repository.claim()).thenReturn(Optional.of(work));
    when(repository.targets(work)).thenReturn(List.of(new Target("private", "test.mp4")));
    doThrow(new IllegalStateException()).when(storage).eraseVersionPage("private", "test.mp4");

    new AccountDeletionWorker(repository, mock(KeycloakAuthService.class), mock(JobSearchProjection.class), storage).process();

    verify(repository).retry(work);
    verify(repository, never()).complete(work);
  }
}
