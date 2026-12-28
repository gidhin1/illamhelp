package com.illamhelp.api.auth;

import com.illamhelp.api.jobs.JobSearchProjection;
import com.illamhelp.api.storage.StorageService;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

@Component
@org.springframework.boot.autoconfigure.condition.ConditionalOnProperty(name="illamhelp.cleanup-worker-enabled", matchIfMissing=true)
public class AccountDeletionWorker {
  private static final Logger LOG = LoggerFactory.getLogger(AccountDeletionWorker.class);
  private final AccountDeletionRepository deletions;
  private final KeycloakAuthService keycloak;
  private final JobSearchProjection search;
  private final StorageService storage;

  public AccountDeletionWorker(AccountDeletionRepository deletions, KeycloakAuthService keycloak,
      JobSearchProjection search, StorageService storage) {
    this.deletions = deletions;
    this.keycloak = keycloak;
    this.search = search;
    this.storage = storage;
  }

  @Scheduled(fixedDelayString = "${illamhelp.account-deletion-delay-ms:5000}")
  public void process() {
    deletions.claim().ifPresent(work -> {
      try {
        if (!work.identityErased()) {
          keycloak.deleteIdentity(work.userId());
          if (!deletions.identityErased(work)) return;
        }
        var page = deletions.targets(work);
        for (var target : page) {
          if (target.bucket().isEmpty()) {
            try {
              search.refresh(java.util.UUID.fromString(target.key()));
            } catch (RuntimeException unavailable) {
              if (!work.firstPassFinished() && deletions.resumeStorageAfterSearchFailure(work)) {
                LOG.warn("Search cleanup remains pending. Resuming the post-ticket storage sweep.");
                return;
              }
              throw unavailable;
            }
          } else if (!storage.eraseVersionPage(target.bucket(), target.key())) {
            deletions.yieldClaim(work);
            return;
          }
          if (!deletions.checkpoint(work, target)) return;
        }
        if (page.size() == 16) {
          deletions.yieldClaim(work);
          return;
        }
        // Sweep again after all previously issued upload tickets have expired.
        if (work.firstPassFinished()) deletions.complete(work);
        else deletions.finishFirstPass(work);
      } catch (RuntimeException error) {
        LOG.warn("Account deletion cleanup will retry after a {}", error.getClass().getSimpleName());
        deletions.retry(work);
      }
    });
  }
}
