package com.illamhelp.api.jobs;

import com.illamhelp.api.common.CommandReceipts;
import com.illamhelp.api.common.CurrentUser;
import jakarta.validation.Valid;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RestController;

@RestController
public class JobAddressController {
  private final JobAddressService addresses;
  private final CommandReceipts commands;

  public JobAddressController(JobAddressService addresses, CommandReceipts commands) {
    this.addresses = addresses;
    this.commands = commands;
  }

  @GetMapping("/jobs/{id}/address")
  public ResponseEntity<JobAddressService.JobAddress> read(@AuthenticationPrincipal Jwt jwt, @PathVariable String id) {
    String actor = CurrentUser.fromJwt(jwt).userId();
    return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(addresses.read(actor, JobsController.jobId(id)));
  }

  @PostMapping("/jobs/{id}/address")
  public ResponseEntity<JobAddressService.JobAddress> decide(@AuthenticationPrincipal Jwt jwt, @PathVariable String id,
      @Valid @RequestBody JobAddressService.AddressPermission request, @RequestHeader("Idempotency-Key") String key) {
    String actor = CurrentUser.fromJwt(jwt).userId();
    var job = JobsController.jobId(id);
    var result = commands.run(actor, "jobs.address", key, job.toString(), request,
        () -> addresses.decide(actor, job, request, null),
        revision -> addresses.decide(actor, job, request, revision));
    return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(result);
  }
}
