package com.illamhelp.api.connections;

import com.illamhelp.api.common.CurrentUser;
import com.illamhelp.api.common.MemberId;
import com.illamhelp.api.common.CommandReceipts;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

@RestController
public class ConnectionsController {
  private final ConnectionsService service;

  private final CommandReceipts commands;

  public ConnectionsController(ConnectionsService service, CommandReceipts commands) {
    this.commands = commands;
    this.service = service;
  }

  @GetMapping("/connections")
  public ConnectionsService.ConnectionListResponse list(@AuthenticationPrincipal Jwt jwt, @RequestParam(required = false) Integer limit,
      @RequestParam(required = false) String cursor) {
    return service.list(CurrentUser.fromJwt(jwt).userId(), limit, cursor);
  }

  @PostMapping("/connections/request")
  @ResponseStatus(HttpStatus.CREATED)
  public ConnectionsService.ConnectionRecord request(@AuthenticationPrincipal Jwt jwt,
      @Valid @RequestBody ConnectionRequest request,
      @RequestHeader("Idempotency-Key") String key) {
    String actor = CurrentUser.fromJwt(jwt).userId();
    return commands.run(actor, "connections.request", key, null, request,
        () -> service.request(actor, request.targetUserId()),
        result -> service.replay(result, actor, "request"));
  }

  @PostMapping("/connections/{id}/accept")
  @ResponseStatus(HttpStatus.CREATED)
  public ConnectionsService.ConnectionRecord accept(@AuthenticationPrincipal Jwt jwt, @PathVariable String id,
      @RequestHeader("Idempotency-Key") String key) {
    String actor = CurrentUser.fromJwt(jwt).userId();
    return commands.run(actor, "connections.accept", key, id, null,
        () -> service.decide(id, actor, "accepted"), result -> service.replay(result, actor, "accept"));
  }

  @PostMapping("/connections/{id}/decline")
  @ResponseStatus(HttpStatus.CREATED)
  public ConnectionsService.ConnectionRecord decline(@AuthenticationPrincipal Jwt jwt, @PathVariable String id,
      @RequestHeader("Idempotency-Key") String key) {
    String actor = CurrentUser.fromJwt(jwt).userId();
    return commands.run(actor, "connections.decline", key, id, null,
        () -> service.decide(id, actor, "declined"), result -> service.replay(result, actor, "decline"));
  }

  @PostMapping("/connections/{id}/block")
  @ResponseStatus(HttpStatus.CREATED)
  public ConnectionsService.ConnectionRecord block(@AuthenticationPrincipal Jwt jwt, @PathVariable String id,
      @RequestHeader("Idempotency-Key") String key) {
    String actor = CurrentUser.fromJwt(jwt).userId();
    return commands.run(actor, "connections.block", key, id, null,
        () -> service.decide(id, actor, "blocked"), result -> service.replay(result, actor, "block"));
  }

  @PostMapping("/people/block")
  public MemberBlockResponse blockMember(@AuthenticationPrincipal Jwt jwt,
      @Valid @RequestBody MemberBlockRequest request, @RequestHeader("Idempotency-Key") String key) {
    String actor = CurrentUser.fromJwt(jwt).userId();
    commands.run(actor, "people.block", key, null, request,
        () -> service.blockMember(actor, request.targetUserId()), id -> service.replayBlock(id, actor));
    return new MemberBlockResponse("blocked");
  }

  public record MemberBlockRequest(
      @NotBlank @Size(min = MemberId.MIN, max = MemberId.MAX) @Pattern(regexp = MemberId.FORMAT) String targetUserId) {}

  public record MemberBlockResponse(String status) {}

  public record ConnectionRequest(
      @NotBlank @Size(min = MemberId.MIN, max = MemberId.MAX) @Pattern(regexp = MemberId.FORMAT) String targetUserId) {}
}
