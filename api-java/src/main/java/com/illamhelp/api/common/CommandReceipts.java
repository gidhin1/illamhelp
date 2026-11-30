package com.illamhelp.api.common;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.Arrays;
import java.util.HexFormat;
import java.util.UUID;
import java.util.function.Function;
import java.util.function.Supplier;
import java.util.regex.Pattern;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class CommandReceipts {
  public interface Resource {
    String id();
    default String receiptId() { return id(); }
  }
  private static final Pattern KEY = Pattern.compile("[0-9]{10}\\.[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}");
  private final JdbcTemplate db;
  private final ObjectMapper json;

  public CommandReceipts(JdbcTemplate db, ObjectMapper json) {
    this.db = db;
    this.json = json;
  }

  @Transactional
  public <T extends Resource> T run(String actor, String operation, String key, String target, Object input,
      Supplier<T> perform, Function<String,T> replay) {
    if (key == null || !KEY.matcher(key).matches()) {
      throw new ApiException(HttpStatus.BAD_REQUEST, "Invalid Idempotency-Key.");
    }
    Instant issued = Instant.ofEpochSecond(Long.parseLong(key.substring(0, 10)));
    Instant now = Instant.now();
    Instant expires = issued.plusSeconds(86400);
    if (!expires.isAfter(now) || issued.isAfter(now.plusSeconds(300))) {
      throw new ApiException(HttpStatus.CONFLICT, "This action has expired. Refresh and check its outcome.", "COMMAND_EXPIRED");
    }
    UUID member = UUID.fromString(actor);
    String digest = digest(target, input);
    int claimed = db.update("""
        INSERT INTO command_receipts(actor_id, operation, command_key, payload_hash, expires_at)
        VALUES (?,?,?,?,?) ON CONFLICT DO NOTHING
        """, member, operation, key, digest, Timestamp.from(expires));
    if (claimed == 0) {
      var receipt = db.queryForMap("""
          SELECT payload_hash,resource_id FROM command_receipts WHERE actor_id=? AND operation=? AND command_key=?
          """, member, operation, key);
      if (!digest.equals(receipt.get("payload_hash"))) {
        throw new ApiException(HttpStatus.CONFLICT, "This action key was already used for different details.", "COMMAND_KEY_CONFLICT");
      }
      return replay.apply(receipt.get("resource_id").toString());
    }
    T result = perform.get();
    db.update("""
        UPDATE command_receipts SET resource_id=? WHERE actor_id=? AND operation=? AND command_key=?
        """, UUID.fromString(result.receiptId()), member, operation, key);
    return result;
  }

  private String digest(String target, Object input) {
    try {
      byte[] payload = json.writeValueAsBytes(Arrays.asList(target, input));
      return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(payload));
    } catch (JsonProcessingException | NoSuchAlgorithmException e) {
      throw new IllegalStateException("Could not identify the command", e);
    }
  }

  @Scheduled(fixedDelay = 1000)
  public void removeExpired() {
    // Each batch commits independently so concurrent replicas can share cleanup work.
    long started = System.nanoTime();
    for (int batch = 0; batch < 16; batch++) {
      int removed = db.update("""
        DELETE FROM command_receipts WHERE (actor_id,operation,command_key) IN
          (SELECT actor_id,operation,command_key FROM command_receipts WHERE expires_at < now() - interval '5 minutes'
           ORDER BY expires_at LIMIT 1000 FOR UPDATE SKIP LOCKED)
        """);
      if (removed < 1000 || System.nanoTime() - started >= 250_000_000L) return;
    }
  }
}
