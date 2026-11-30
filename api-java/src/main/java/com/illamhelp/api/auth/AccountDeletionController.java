package com.illamhelp.api.auth;

import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

@RestController
public class AccountDeletionController {
  private final AccountDeletionService deletion;

  public AccountDeletionController(AccountDeletionService deletion) {
    this.deletion = deletion;
  }

  @PostMapping("/auth/account-deletion")
  @ResponseStatus(HttpStatus.ACCEPTED)
  public Receipt request(@AuthenticationPrincipal Jwt token, @RequestBody Confirmation confirmation) {
    deletion.request(token, confirmation.text());
    return new Receipt(true);
  }

  public record Confirmation(String text) {}
  public record Receipt(boolean accepted) {}
}
