package com.illamhelp.api.profiles;

import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.SQLException;
import java.util.Arrays;
import java.util.UUID;

/**
 * Offline operator entry point in the existing API image. No HTTP route and no
 * second key at runtime. Writers must be stopped for the maintenance window.
 */
public final class ProfileKeyRotation {
  private static final String[] FIELDS = {"email", "phone", "alternatePhone", "fullAddress"};
  private static final int PAGE_SIZE = 100;

  private ProfileKeyRotation() {}

  public static void main(String[] args) {
    try {
      if (args.length != 1 || !"rotate-profile-contacts".equals(args[0])) {
        throw new IllegalArgumentException();
      }
      Path secrets = Path.of(System.getenv("PROFILE_ROTATION_DIR"));
      String url = System.getenv("DATABASE_URL");
      if (url == null || !url.matches("jdbc:postgresql://[a-zA-Z0-9.-]+(:[0-9]+)?/[a-zA-Z0-9_-]+")) {
        throw new IllegalArgumentException();
      }
      var props = new java.util.Properties();
      props.setProperty("user", System.getenv("POSTGRES_USER"));
      props.setProperty("password", Files.readString(secrets.resolve("database-password")));
      props.setProperty("sslmode", "verify-full");
      props.setProperty("sslrootcert", secrets.resolve("database-ca.pem").toString());
      String source = Files.readString(secrets.resolve("current"));
      String target = Files.readString(secrets.resolve("next"));
      try (var db = DriverManager.getConnection(url, props)) {
        int total = rotate(db, source, target);
        System.out.println("Profile contact rotation committed. Profiles checked " + total);
      }
    } catch (Exception failure) {
      // A JDBC exception or a failed command may contain data, a path or secrets.
      throw new IllegalStateException("Profile rotation did not confirm a commit. Keep writers stopped and verify key custody and database state.");
    }
  }

  static int rotate(Connection db, String current, String next) throws SQLException {
    ProfileContacts source = new ProfileContacts(current);
    ProfileContacts target = new ProfileContacts(next);
    if (current.equals(next) || !db.getAutoCommit()) throw new IllegalArgumentException();
    db.setAutoCommit(false);
    int total = 0;
    try {
      try (var lock = db.createStatement()) {
        lock.execute("LOCK TABLE profiles, safety_reports IN SHARE ROW EXCLUSIVE MODE NOWAIT");
      }
      try (var read = db.prepareStatement("""
          SELECT user_id, pii_email_encrypted, pii_phone_encrypted,
                 pii_alternate_phone_encrypted, pii_full_address_encrypted
          FROM profiles ORDER BY user_id
          """);
           var write = db.prepareStatement("""
          UPDATE profiles SET pii_email_encrypted=?, pii_phone_encrypted=?,
                 pii_alternate_phone_encrypted=?, pii_full_address_encrypted=?, edit_token=gen_random_uuid()
          WHERE user_id=?
          """)) {
        read.setFetchSize(PAGE_SIZE);
        try (var rows = read.executeQuery()) {
          while (rows.next()) {
            UUID member = rows.getObject(1, UUID.class);
            String owner = member.toString();
            for (int field = 0; field < FIELDS.length; field++) {
              String name = FIELDS[field];
              String value = source.decrypt(owner, name, rows.getBytes(field + 2));
              write.setBytes(field + 1, target.encrypt(owner, name, value));
            }
            write.setObject(5, member);
            write.addBatch();
            if (++total % PAGE_SIZE == 0) verifyBatch(write.executeBatch());
          }
          if (total % PAGE_SIZE != 0) verifyBatch(write.executeBatch());
        }
      }
      rotateReports(db, ProfileContacts.forReports(current), ProfileContacts.forReports(next));
      db.commit();
    } catch (SQLException | RuntimeException failure) {
      // Restoring auto-commit before a successful rollback could commit a partial rotation.
      db.rollback();
      db.setAutoCommit(true);
      throw failure;
    }
    db.setAutoCommit(true);
    return total;
  }

  private static void rotateReports(Connection db, ProfileContacts source, ProfileContacts target) throws SQLException {
    try (var read = db.prepareStatement("""
        SELECT id, reporter_id, subject_encrypted, details_encrypted FROM safety_reports ORDER BY id
        """);
         var write = db.prepareStatement("""
        UPDATE safety_reports SET subject_encrypted=?, details_encrypted=? WHERE id=?
        """)) {
      read.setFetchSize(PAGE_SIZE);
      int count = 0;
      try (var rows = read.executeQuery()) {
        while (rows.next()) {
          UUID id = rows.getObject(1, UUID.class);
          String reporter = rows.getString(2);
          for (int column = 1; column <= 2; column++) {
            String context = id + (column == 1 ? ":subject" : ":details");
            String value = source.decrypt(reporter, context, rows.getBytes(column + 2));
            write.setBytes(column, target.encrypt(reporter, context, value));
          }
          write.setObject(3, id);
          write.addBatch();
          if (++count % PAGE_SIZE == 0) verifyBatch(write.executeBatch());
        }
      }
      if (count % PAGE_SIZE != 0) verifyBatch(write.executeBatch());
    }
  }

  private static void verifyBatch(int[] counts) throws SQLException {
    if (Arrays.stream(counts).anyMatch(count -> count != 1)) throw new SQLException("Protected row not updated");
  }
}
