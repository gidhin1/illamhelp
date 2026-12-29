package com.illamhelp.api;

import com.illamhelp.api.config.AppProperties;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import org.springframework.security.oauth2.jwt.Jwt;

public final class TestFixtures {
  private TestFixtures() {
  }

  public static com.illamhelp.api.common.CommandReceipts directCommands() {
    return org.mockito.Mockito.mock(com.illamhelp.api.common.CommandReceipts.class,
        call -> call.getArgument(5, java.util.function.Supplier.class).get());
  }

  static void verifyMailbox(String email) throws Exception {
    var script = java.nio.file.Path.of("../tests/fixtures/verify-email.mjs").toAbsolutePath().normalize();
    if (!java.nio.file.Files.isRegularFile(script)) throw new AssertionError("Missing disposable inbox fixture");
    var process = new ProcessBuilder("node", script.toString(), email)
        .redirectOutput(ProcessBuilder.Redirect.DISCARD).redirectError(ProcessBuilder.Redirect.DISCARD).start();
    if (!process.waitFor(40, java.util.concurrent.TimeUnit.SECONDS)) {
      process.destroyForcibly();
      throw new AssertionError("Disposable email verification timed out");
    }
    if (process.exitValue() != 0) throw new AssertionError("Disposable mailbox confirmation failed");
  }

  public static Jwt jwt(String subject) {
    return Jwt.withTokenValue("token")
        .claim("email", "verified@example.test").claim("email_verified", true)
        .header("alg", "none")
        .subject(subject)
        .claim("preferred_username", "member_public")
        .claim("realm_access", Map.of("roles", List.of("both")))
        .issuedAt(Instant.now())
        .expiresAt(Instant.now().plusSeconds(60))
        .build();
  }

  public static AppProperties properties() {
    return properties("");
  }

  public static AppProperties properties(String trustedProxyCidrs) {
    return new AppProperties(
        "/api", "http://localhost:3000,http://localhost:3001", true, trustedProxyCidrs, false, "this-is-a-profile-secret",
        60000, 1, 60000, 2, 30, 60000, 2, 60000, 2, 60000, 2, 60000, 2,
        "http://localhost:8181", "http://localhost:8080", "illamhelp", "illamhelp-api", "", "service-secret", "http://localhost:9000", "access", "secret",
        "us-east-1", "quarantine", "approved", 10485760, 104857600,
        "image/jpeg,image/png,image/webp", "video/mp4,video/quicktime,video/webm",
        true, "http://localhost:9200", "search", "search-password", "jobs", 750);
  }
}
