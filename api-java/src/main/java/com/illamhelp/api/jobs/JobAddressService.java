package com.illamhelp.api.jobs;

import com.fasterxml.jackson.annotation.JsonCreator;
import com.fasterxml.jackson.annotation.JsonProperty;
import com.illamhelp.api.audit.AuditService;
import com.illamhelp.api.common.ApiException;
import com.illamhelp.api.common.CommandReceipts;
import jakarta.validation.constraints.NotNull;
import java.util.Map;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class JobAddressService {
  public record AddressPermission(@NotNull UUID applicationId, @NotNull Boolean shared, @NotNull UUID revision) {
    // Only a literal JSON boolean can authorize access. In particular, 1 and "true" are not a grant.
    @JsonCreator
    public static AddressPermission parse(@JsonProperty("applicationId") UUID applicationId,
        @JsonProperty("shared") Object shared, @JsonProperty("revision") UUID revision) {
      return new AddressPermission(applicationId, shared instanceof Boolean choice ? choice : null, revision);
    }
  }

  public record JobAddress(String id, String applicationId, String address, boolean shared, boolean canShare,
      String revision) implements CommandReceipts.Resource {
    @Override public String receiptId() { return revision; }
  }

  private record Access(String owner, String worker, String application, String address,
      String revision, boolean shared, boolean allowed) {
    JobAddress view(String actor, UUID job) {
      boolean mine = owner.equals(actor);
      return new JobAddress(job.toString(), application, mine || (allowed && shared) ? address : null,
          shared && (mine || allowed), mine && allowed, revision);
    }
  }

  private final JobRepository jobs;
  private final JdbcTemplate db;
  private final AuditService audit;

  public JobAddressService(JobRepository jobs, JdbcTemplate db, AuditService audit) {
    this.jobs = jobs;
    this.db = db;
    this.audit = audit;
  }

  @Transactional
  public JobAddress read(String actor, UUID job) {
    var current = lock(actor, job);
    var result = current.view(actor, job);
    if (!current.owner().equals(actor) && result.shared()) {
      audit.logEvent(actor, current.owner(), "job_address_viewed", null,
          Map.of("jobId", job, "applicationId", current.application()));
    }
    return result;
  }

  @Transactional
  public JobAddress decide(String actor, UUID job, AddressPermission request, String replay) {
    var current = lock(actor, job);
    if (!current.owner().equals(actor)) throw unavailable();
    if (!current.application().equals(request.applicationId().toString())) throw changed();
    if (replay != null) {
      if (!current.revision().equals(replay) || current.shared() != request.shared()
          || (request.shared() && !current.allowed())) throw changed();
      return current.view(actor, job);
    }
    if (!current.revision().equals(request.revision().toString()) || current.shared() == request.shared()
        || (request.shared() && !current.allowed())) throw changed();
    UUID revision = UUID.randomUUID();
    db.update("UPDATE jobs SET address_shared=?, address_revision=? WHERE id=?", request.shared(), revision, job);
    audit.logEvent(actor, current.worker(), request.shared() ? "job_address_shared" : "job_address_revoked", null,
        Map.of("jobId", job, "applicationId", current.application()));
    return new JobAddress(job.toString(), current.application(), current.address(), request.shared(),
        current.allowed(), revision.toString());
  }

  private Access lock(String actor, UUID job) {
    String worker = jobs.lockAssignedWorker(job.toString(), actor);
    if (worker == null) throw unavailable();
    // Lock the pair before the job, just as the block trigger does. Recheck the assignment after waiting.
    var owners = db.queryForList("""
        SELECT seeker_user_id::text, lock_job_address_pair(seeker_user_id, assigned_provider_user_id)
        FROM jobs WHERE id=? AND assigned_provider_user_id=?
        """, job, UUID.fromString(worker));
    if (owners.isEmpty()) throw unavailable();
    var state = jobs.jobState(job.toString());
    if (state == null || !worker.equals(String.valueOf(state.get("assigned_provider_user_id")))
        || !owners.getFirst().get("seeker_user_id").equals(String.valueOf(state.get("seeker_user_id")))) throw unavailable();
    jobs.lockWorkerDocuments(worker);
    var rows = db.query("""
        SELECT j.seeker_user_id, j.accepted_application_id, j.location_text, j.address_revision, j.address_shared,
               job_audience_allows(j.seeker_user_id, j.assigned_provider_user_id, 'public')
                 AND worker_booking_eligible(j.assigned_provider_user_id) AS allowed
        FROM jobs j JOIN job_applications a ON a.id=j.accepted_application_id AND a.job_id=j.id
          AND a.provider_user_id=j.assigned_provider_user_id AND a.status='accepted'
        WHERE j.id=? AND j.status IN ('accepted','in_progress') AND ? IN (j.seeker_user_id,j.assigned_provider_user_id)
        """, (rs, index) -> new Access(rs.getString(1), worker, rs.getString(2), rs.getString(3),
            rs.getString(4), rs.getBoolean(5), rs.getBoolean(6)), job, UUID.fromString(actor));
    if (rows.isEmpty()) throw unavailable();
    return rows.getFirst();
  }

  private static ApiException unavailable() {
    return new ApiException(HttpStatus.NOT_FOUND, "Job address unavailable.");
  }

  private static ApiException changed() {
    return new ApiException(HttpStatus.CONFLICT, "Address sharing has changed. Refresh this job.", "COMMAND_SUPERSEDED");
  }
}
