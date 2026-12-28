package com.illamhelp.api.consent;

import com.illamhelp.api.common.ApiException;
import com.illamhelp.api.common.CommandReceipts;
import com.illamhelp.api.common.CurrentUser;
import com.illamhelp.api.common.MemberId;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.util.List;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.bind.annotation.RequestParam;

@RestController
public class ConsentController {
  private static final String ID = "(?i)^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$";
  // JavaScript trim includes Unicode separators and the byte-order mark.
  // Keep meaningful combining marks and count UTF-16 units just like the member clients.
  private static String trimPurpose(String text) {
    if (text == null) return null;
    int start = 0, end = text.length();
    while (start < end && trimCharacter(text.charAt(start))) start++;
    while (end > start && trimCharacter(text.charAt(end - 1))) end--;
    return text.substring(start, end);
  }

  private static boolean trimCharacter(char c) {
    return Character.isSpaceChar(c) || (c >= '\t' && c <= '\r') || c == '\uFEFF';
  }

  private static final String WELL_FORMED_TEXT = "[^\\p{Cs}\\x00]+";

  private static String reference(String id) {
    if (!id.matches(ID)) {
      throw new ApiException(HttpStatus.BAD_REQUEST, "Invalid contact request or grant ID. Refresh your sharing list.");
    }
    return id;
  }

  private final ConsentService service;
  private final CommandReceipts commands;

  public ConsentController(ConsentService service, CommandReceipts commands) {
    this.commands = commands;
    this.service = service;
  }

  @GetMapping("/consent/requests")
  public ConsentService.ConsentPage<ConsentService.AccessRequestRecord> requests(
      @AuthenticationPrincipal Jwt jwt, @RequestParam(required = false) Integer limit,
      @RequestParam(required = false) String cursor) {
    return service.requests(CurrentUser.fromJwt(jwt).userId(), limit, cursor);
  }

  @GetMapping("/consent/grants")
  public ConsentService.ConsentPage<ConsentService.GrantRecord> grants(
      @AuthenticationPrincipal Jwt jwt, @RequestParam(required = false) Integer limit,
      @RequestParam(required = false) String cursor) {
    return service.grants(CurrentUser.fromJwt(jwt).userId(), limit, cursor);
  }

  @PostMapping("/consent/request-access")
  @ResponseStatus(HttpStatus.CREATED)
  public ConsentService.AccessRequestRecord requestAccess(@AuthenticationPrincipal Jwt jwt,
      @Valid @RequestBody RequestAccessRequest request, @RequestHeader("Idempotency-Key") String key) {
    String actor = CurrentUser.fromJwt(jwt).userId();
    return commands.run(actor, "consent.request", key, null, request,
        () -> service.requestAccess(actor, new ConsentService.RequestAccessInput(
            request.ownerUserId(), request.connectionId(), request.requestedFields(), request.purpose())),
        id -> service.replayRequest(actor, id));
  }

  @PostMapping("/consent/{requestId}/decline")
  public ConsentService.AccessRequestRecord decline(@AuthenticationPrincipal Jwt jwt, @PathVariable String requestId,
      @RequestHeader("Idempotency-Key") String key) {
    String actor = CurrentUser.fromJwt(jwt).userId();
    return commands.run(actor, "consent.decline", key, reference(requestId), null,
        () -> service.resolve(actor, requestId, ConsentService.Decision.DECLINE),
        id -> service.replayRequest(actor, id));
  }

  @PostMapping("/consent/{requestId}/withdraw")
  public ConsentService.AccessRequestRecord withdraw(@AuthenticationPrincipal Jwt jwt, @PathVariable String requestId,
      @RequestHeader("Idempotency-Key") String key) {
    String actor = CurrentUser.fromJwt(jwt).userId();
    return commands.run(actor, "consent.withdraw", key, reference(requestId), null,
        () -> service.resolve(actor, requestId, ConsentService.Decision.WITHDRAW),
        id -> service.replayRequest(actor, id));
  }

  @PostMapping("/consent/{requestId}/grant")
  @ResponseStatus(HttpStatus.CREATED)
  public ConsentService.GrantRecord grant(@AuthenticationPrincipal Jwt jwt, @PathVariable String requestId,
      @Valid @RequestBody GrantAccessRequest request, @RequestHeader("Idempotency-Key") String key) {
    String actor = CurrentUser.fromJwt(jwt).userId();
    return commands.run(actor, "consent.grant", key, reference(requestId), request,
        () -> service.grant(actor, requestId, new ConsentService.GrantAccessInput(
            request.grantedFields(), request.expiresAt(), request.purpose())),
        id -> service.replayGrant(actor, id));
  }

  @PostMapping("/consent/{grantId}/revoke")
  @ResponseStatus(HttpStatus.CREATED)
  public ConsentService.GrantRecord revoke(@AuthenticationPrincipal Jwt jwt, @PathVariable String grantId,
      @Valid @RequestBody RevokeAccessRequest request, @RequestHeader("Idempotency-Key") String key) {
    String actor = CurrentUser.fromJwt(jwt).userId();
    return commands.run(actor, "consent.revoke", key, reference(grantId), request,
        () -> service.revoke(actor, grantId, new ConsentService.RevokeAccessInput(request.reason())),
        id -> service.replayGrant(actor, id));
  }

  @PostMapping("/consent/can-view")
  @ResponseStatus(HttpStatus.CREATED)
  public ConsentService.CanViewResponse canView(@AuthenticationPrincipal Jwt jwt, @Valid @RequestBody CanViewRequest request) {
    return service.canView(CurrentUser.fromJwt(jwt).userId(), new ConsentService.CanViewInput(request.ownerUserId(), request.field()));
  }

  public record RequestAccessRequest(
      @NotBlank @Size(min = MemberId.MIN, max = MemberId.MAX) @Pattern(regexp = MemberId.FORMAT) String ownerUserId,
      @NotBlank @Pattern(regexp = ID) String connectionId,
      @NotNull @Size(min = 1, max = 4) List<@NotNull @Pattern(regexp = "phone|alternate_phone|email|full_address") String> requestedFields,
      @NotBlank @Size(min = 3, max = 200) @Pattern(regexp = WELL_FORMED_TEXT) String purpose) {
    public RequestAccessRequest {
      purpose = trimPurpose(purpose);
    }
  }

  public record GrantAccessRequest(
      @NotNull @Size(min = 1, max = 4) List<@NotNull @Pattern(regexp = "phone|alternate_phone|email|full_address") String> grantedFields,
      String expiresAt,
      @NotBlank @Size(min = 3, max = 200) @Pattern(regexp = WELL_FORMED_TEXT) String purpose) {
    public GrantAccessRequest {
      purpose = trimPurpose(purpose);
    }
  }

  public record RevokeAccessRequest(@NotBlank @Size(min = 3, max = 300) String reason) {
  }

  public record CanViewRequest(
      @NotBlank @Size(min = MemberId.MIN, max = MemberId.MAX) @Pattern(regexp = MemberId.FORMAT) String ownerUserId,
      @NotBlank @Pattern(regexp = "phone|alternate_phone|email|full_address") String field) {
  }
}
