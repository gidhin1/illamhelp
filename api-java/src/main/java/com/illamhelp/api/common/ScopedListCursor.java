package com.illamhelp.api.common;

import com.illamhelp.api.config.AppProperties;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.time.Clock;
import java.time.Instant;
import java.util.Arrays;
import java.util.Base64;
import java.util.UUID;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;

@Component
public class ScopedListCursor {
  public record Position(long sortKey, int nanos, UUID id) {
    public Position(Instant createdAt, UUID id) {
      this(createdAt.getEpochSecond(), createdAt.getNano(), id);
    }

    public Instant createdAt() {
      return Instant.ofEpochSecond(sortKey, nanos);
    }
  }
  public static final int TTL_SECONDS = 600;
  public record Token(Position position, Instant expiresAt) {}

  private static final java.util.regex.Pattern SPACES = java.util.regex.Pattern.compile("(?U)\\s+");

  public static String normalizeFilter(String text) {
    return SPACES.matcher(java.text.Normalizer.normalize(text, java.text.Normalizer.Form.NFKC))
        .replaceAll(" ").trim().toLowerCase(java.util.Locale.ROOT);
  }

  public Instant now() { return clock.instant(); }

  private static final int BODY_BYTES = Long.BYTES * 4 + Integer.BYTES;
  private static final int TAG_BYTES = 32;
  private final byte[] key;
  private final Clock clock;

  @org.springframework.beans.factory.annotation.Autowired
  public ScopedListCursor(AppProperties properties) {
    this(properties.profilePiiEncryptionKey(), Clock.systemUTC());
  }

  public ScopedListCursor(String secret, Clock clock) {
    this.key = sign(secret.getBytes(StandardCharsets.UTF_8), "illamhelp/scoped-list-cursor", new byte[0]);
    this.clock = clock;
  }

  public String encode(String scope, Position position) {
    return encodeUntil(scope, position, now().plusSeconds(TTL_SECONDS));
  }

  public String encodeUntil(String scope, Position position, Instant expiresAt) {
    byte[] body = ByteBuffer.allocate(BODY_BYTES)
        .putLong(expiresAt.getEpochSecond())
        .putLong(position.sortKey()).putInt(position.nanos())
        .putLong(position.id().getMostSignificantBits()).putLong(position.id().getLeastSignificantBits()).array();
    return Base64.getUrlEncoder().withoutPadding().encodeToString(ByteBuffer.allocate(BODY_BYTES + TAG_BYTES)
        .put(body).put(sign(key, scope, body)).array());
  }

  public Position decode(String scope, String cursor) {
    Token token = decodeToken(scope, cursor);
    return token == null ? null : token.position();
  }

  public Token decodeToken(String scope, String cursor) {
    if (cursor == null) return null;
    if (cursor.length() != (8 * (BODY_BYTES + TAG_BYTES) + 5) / 6) throw invalid();
    byte[] token;
    try {
      token = Base64.getUrlDecoder().decode(cursor);
    } catch (IllegalArgumentException invalidBase64) {
      throw invalid();
    }
    if (!Base64.getUrlEncoder().withoutPadding().encodeToString(token).equals(cursor)) throw invalid();
    byte[] body = Arrays.copyOf(token, BODY_BYTES);
    if (!MessageDigest.isEqual(sign(key, scope, body), Arrays.copyOfRange(token, BODY_BYTES, token.length))) {
      throw invalid();
    }
    ByteBuffer fields = ByteBuffer.wrap(body);
    Instant expiresAt = Instant.ofEpochSecond(fields.getLong());
    if (!now().isBefore(expiresAt)) throw invalid();
    return new Token(new Position(fields.getLong(), fields.getInt(), new UUID(fields.getLong(), fields.getLong())), expiresAt);
  }

  private static byte[] sign(byte[] key, String scope, byte[] body) {
    try {
      Mac mac = Mac.getInstance("HmacSHA256");
      mac.init(new SecretKeySpec(key, "HmacSHA256"));
      mac.update(scope.getBytes(StandardCharsets.UTF_8));
      mac.update((byte) 0);
      return mac.doFinal(body);
    } catch (GeneralSecurityException impossible) {
      throw new IllegalStateException("Unable to sign list cursor", impossible);
    }
  }

  public static ApiException invalid() {
    return new ApiException(HttpStatus.BAD_REQUEST, "This list has changed or expired. Refresh to start again.", "PAGE_RESTART_REQUIRED");
  }
}
