package com.illamhelp.api.profiles;

import com.illamhelp.api.common.CurrentUser;
import com.illamhelp.api.config.AppProperties;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.ModelAttribute;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

@RestController
@PreAuthorize("hasAnyRole('admin','support')")
public class SafetyCaseController {
  private static final String ID =
      "(?i)^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$";
  private final SafetyCases cases;
  private final String client;

  public SafetyCaseController(SafetyCases cases, AppProperties properties) {
    this.cases = cases;
    client = properties.keycloakClientId();
  }

  public record SafetyQueueRequest(@NotBlank @Pattern(regexp = "assignment|mine") String queue,
      @Min(1) @Max(100) Integer limit, String cursor) {}
  public record AssignSafetyCase(@NotBlank @Pattern(regexp = ID) String revision,
      @NotBlank @Size(max = 120) @Pattern(regexp = "[^\\p{Cs}\\p{Cc}]+") String responder) {}
  public record OpenSafetyCase(@NotBlank @Pattern(regexp = ID) String revision) {}
  public record DecideSafetyCase(@NotBlank @Pattern(regexp = ID) String revision,
      @NotBlank @Pattern(regexp = "escalate|resolved|referred|duplicate|insufficient_information") String decision) {}

  @GetMapping("/admin/oversight/safety")
  public ResponseEntity<SafetyCases.SafetyCasePage> list(@Valid @ModelAttribute SafetyQueueRequest request,
      @AuthenticationPrincipal Jwt jwt) {
    return ResponseEntity.ok().cacheControl(CacheControl.noStore().cachePrivate())
        .body(cases.list(CurrentUser.fromJwt(jwt, client), request.queue(),
            request.limit() == null ? 50 : request.limit(), request.cursor()));
  }

  @PostMapping("/admin/oversight/safety/{id}/assign")
  @ResponseStatus(HttpStatus.NO_CONTENT)
  public void assign(@PathVariable @Pattern(regexp = ID) String id, @Valid @RequestBody AssignSafetyCase request,
      @AuthenticationPrincipal Jwt jwt) {
    cases.assign(CurrentUser.fromJwt(jwt, client), id, request.revision(), request.responder().strip());
  }

  @PostMapping("/admin/oversight/safety/{id}/open")
  public ResponseEntity<SafetyCases.SafetyCaseDetails> open(@PathVariable @Pattern(regexp = ID) String id,
      @Valid @RequestBody OpenSafetyCase request, @AuthenticationPrincipal Jwt jwt) {
    return ResponseEntity.ok().cacheControl(CacheControl.noStore().cachePrivate())
        .body(cases.open(CurrentUser.fromJwt(jwt, client), id, request.revision()));
  }

  @PostMapping("/admin/oversight/safety/{id}/decide")
  @ResponseStatus(HttpStatus.NO_CONTENT)
  public void decide(@PathVariable @Pattern(regexp = ID) String id, @Valid @RequestBody DecideSafetyCase request,
      @AuthenticationPrincipal Jwt jwt) {
    cases.decide(CurrentUser.fromJwt(jwt, client), id, request.revision(), request.decision());
  }
}
