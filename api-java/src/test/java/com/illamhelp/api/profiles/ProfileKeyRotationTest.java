package com.illamhelp.api.profiles;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.illamhelp.api.common.ApiException;
import java.nio.ByteBuffer;
import java.sql.Connection;
import java.sql.DriverManager;
import java.util.UUID;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.spec.GCMParameterSpec;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.http.HttpStatus;

// TC-DAT-003-A. All keys, contacts and identifiers are ephemeral and synthetic.
class ProfileKeyRotationTest {
  private final String first = UUID.randomUUID().toString();
  private final String second = UUID.randomUUID().toString();
  private final ProfileContacts old = new ProfileContacts(first);
  private final ProfileContacts current = new ProfileContacts(second);
  private static final String PHONE = "+910000001234";

  private static void unavailable(Runnable operation) {
    assertThatThrownBy(operation::run).isInstanceOfSatisfying(ApiException.class, failure -> {
      assertThat(failure.status()).isEqualTo(HttpStatus.SERVICE_UNAVAILABLE);
      assertThat(failure.code()).isEqualTo("CONTACT_UNAVAILABLE");
      assertThat(failure.getMessage()).doesNotContain(PHONE);
    });
  }

  @DisplayName("TC-DAT-003-A Resist key, owner and field substitution")
  @Test void incorrectKeyOwnerOrFieldCannotReadOrCopyAProtectedValue() {
    String id = UUID.randomUUID().toString();
    byte[] sealed = old.encrypt(id, "phone", PHONE);
    assertThat(old.encrypt(id, "phone", PHONE)).isNotEqualTo(sealed);
    assertThatThrownBy(() -> new ProfileContacts(null)).isInstanceOf(IllegalStateException.class);
    unavailable(() -> current.decrypt(id, "phone", sealed));
    unavailable(() -> old.decrypt(id, "alternatePhone", sealed));
    unavailable(() -> old.decrypt(UUID.randomUUID().toString(), "phone", sealed));
    sealed[0] ^= 1;
    unavailable(() -> old.decrypt(id, "phone", sealed));
  }

  private static Connection isolated() throws Exception {
    var db = DriverManager.getConnection("jdbc:postgresql://127.0.0.1:" + System.getenv("PEOPLE_TEST_DB_PORT")
        + "/people_contract", "postgres", System.getenv("PEOPLE_TEST_DB_PASSWORD"));
    // Shadow only this connection. Do not depend on the ordering of Flyway integration tests.
    try (var sql = db.createStatement()) {
      sql.execute("""
          CREATE TEMP TABLE profiles (user_id uuid PRIMARY KEY, edit_token uuid DEFAULT gen_random_uuid(),
            pii_email_encrypted bytea, pii_phone_encrypted bytea, pii_alternate_phone_encrypted bytea,
            pii_full_address_encrypted bytea)
          """);
      sql.execute("""
          CREATE TEMP TABLE safety_reports (id uuid PRIMARY KEY, reporter_id uuid NOT NULL,
            subject_encrypted bytea NOT NULL, details_encrypted bytea)
          """);
      sql.execute("SET search_path TO pg_temp");
    }
    return db;
  }

  private static void insert(Connection db, UUID id, byte[] value) throws Exception {
    try (var put = db.prepareStatement("INSERT INTO profiles(user_id,pii_phone_encrypted) VALUES (?,?)")) {
      put.setObject(1, id);
      put.setBytes(2, value);
      put.executeUpdate();
    }
  }

  private static byte[] phone(Connection db, UUID id) throws Exception {
    try (var query = db.prepareStatement("SELECT pii_phone_encrypted FROM profiles WHERE user_id=?")) {
      query.setObject(1, id);
      try (var result = query.executeQuery()) {
        assertThat(result.next()).isTrue();
        return result.getBytes(1);
      }
    }
  }

  @DisplayName("TC-DAT-003-A Roll back the first batch on a later failure")
  @Test @EnabledIfEnvironmentVariable(named = "PEOPLE_TEST_DB_PORT", matches = "[0-9]+")
  void failedSecondBatchRollsBackTheFirstThenRotationRetiresOldKey() throws Exception {
    try (var db = isolated()) {
      for (int i = 1; i <= 101; i++) {
        UUID id = new UUID(0, i);
        insert(db, id, i == 101 ? new byte[4] : old.encrypt(id.toString(), "phone", PHONE));
      }
      UUID firstId = new UUID(0, 1);
      byte[] original = phone(db, firstId);
      assertThatThrownBy(() -> ProfileKeyRotation.rotate(db, first, second)).isInstanceOf(ApiException.class);
      assertThat(phone(db, firstId)).containsExactly(original);
      try (var fix = db.prepareStatement("UPDATE profiles SET pii_phone_encrypted=? WHERE user_id=?")) {
        var last = new UUID(0, 101);
        fix.setBytes(1, old.encrypt(last.toString(), "phone", PHONE));
        fix.setObject(2, last);
        fix.executeUpdate();
      }
      assertThat(ProfileKeyRotation.rotate(db, first, second)).isEqualTo(101);
      for (int i = 1; i <= 101; i++) {
        UUID id = new UUID(0, i);
        byte[] value = phone(db, id);
        unavailable(() -> old.decrypt(id.toString(), "phone", value));
        assertThat(current.decrypt(id.toString(), "phone", value)).isEqualTo(PHONE);
      }
      assertThatThrownBy(() -> ProfileKeyRotation.rotate(db, second, second))
          .isInstanceOf(IllegalArgumentException.class);
    }
  }

  @DisplayName("TC-DAT-003-A Apply erasure before restoring reads")
  @Test @EnabledIfEnvironmentVariable(named = "PEOPLE_TEST_DB_PORT", matches = "[0-9]+")
  void recoverEncryptedSnapshotInIsolationAndApplyLaterDeletionBeforeRelease() throws Exception {
    UUID keep = UUID.randomUUID(), erase = UUID.randomUUID();
    byte[] kept = old.encrypt(keep.toString(), "phone", PHONE);
    byte[] removed = old.encrypt(erase.toString(), "phone", PHONE);
    // Separate backup custody from both profile keys. Only ciphertext enters the snapshot.
    var backupKey = KeyGenerator.getInstance("AES").generateKey();
    var backup = Cipher.getInstance("AES/GCM/NoPadding");
    backup.init(Cipher.ENCRYPT_MODE, backupKey);
    var records = ByteBuffer.allocate(32 + kept.length + removed.length);
    for (UUID id : new UUID[]{keep, erase}) {
      records.putLong(id.getMostSignificantBits()).putLong(id.getLeastSignificantBits())
          .put(id.equals(keep) ? kept : removed);
    }
    byte[] archive = backup.doFinal(records.array());
    var restore = Cipher.getInstance("AES/GCM/NoPadding");
    restore.init(Cipher.DECRYPT_MODE, backupKey, new GCMParameterSpec(128, backup.getIV()));
    var recovered = ByteBuffer.wrap(restore.doFinal(archive));
    try (var db = isolated()) {
      while (recovered.hasRemaining()) {
        UUID id = new UUID(recovered.getLong(), recovered.getLong());
        var value = new byte[kept.length];
        recovered.get(value);
        insert(db, id, value);
      }
      // An independent post-snapshot restriction list must win over the old backup.
      try (var deletion = db.prepareStatement("DELETE FROM profiles WHERE user_id=?")) {
        deletion.setObject(1, erase);
        assertThat(deletion.executeUpdate()).isOne();
      }
      assertThat(ProfileKeyRotation.rotate(db, first, second)).isOne();
      assertThat(current.decrypt(keep.toString(), "phone", phone(db, keep))).isEqualTo(PHONE);
      try (var sql = db.createStatement(); var rows = sql.executeQuery("SELECT user_id FROM profiles")) {
        assertThat(rows.next()).isTrue();
        assertThat(rows.getObject(1)).isEqualTo(keep);
        assertThat(rows.next()).isFalse();
      }
    }
  }
}
