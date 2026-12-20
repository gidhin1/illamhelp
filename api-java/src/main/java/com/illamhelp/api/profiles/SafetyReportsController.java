package com.illamhelp.api.profiles;

import com.illamhelp.api.common.CommandReceipts;
import com.illamhelp.api.common.CurrentUser;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.util.List;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

@RestController
public class SafetyReportsController {
  private final SafetyReports reports;
  private final CommandReceipts commands;

  public SafetyReportsController(SafetyReports reports, CommandReceipts commands) {
    this.reports = reports;
    this.commands = commands;
  }

  @PostMapping("/safety/reports")
  @ResponseStatus(HttpStatus.CREATED)
  public SafetyReceipt submit(@AuthenticationPrincipal Jwt jwt, @Valid @RequestBody SafetyReport request,
      @RequestHeader("Idempotency-Key") String key) {
    String actor = CurrentUser.fromJwt(jwt).userId();
    return commands.run(actor, "safety.report", key, null, request,
        () -> reports.receive(actor, request), id -> reports.receipt(actor, id));
  }

  @GetMapping("/safety/reports")
  public ResponseEntity<SafetyReceiptPage> history(@AuthenticationPrincipal Jwt jwt,
      @RequestHeader(name = "X-Report-Cursor", required = false) String cursor) {
    return ResponseEntity.ok().cacheControl(CacheControl.noStore().cachePrivate())
        .body(reports.history(CurrentUser.fromJwt(jwt).userId(), cursor));
  }

  @GetMapping("/safety/reports/{id}")
  public SafetyReceipt receipt(@AuthenticationPrincipal Jwt jwt, @PathVariable String id) {
    return reports.receipt(CurrentUser.fromJwt(jwt).userId(), id);
  }

  public record SafetyReport(
      @NotBlank @Pattern(regexp = "member|job|media|interaction") String subjectType,
      @NotBlank @Size(max = 64) String subjectId,
      @NotBlank @Pattern(regexp = "harassment|fraud|privacy|threat|other") String reason,
      @Size(max = 500) String details) {
    @Override public String toString() { return "Private safety report"; }
  }

  public record SafetyReceipt(String id, String status, String createdAt) implements CommandReceipts.Resource {}
  public record SafetyReceiptPage(List<SafetyReceipt> items, String nextCursor) {}
}
