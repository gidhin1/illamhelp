package com.illamhelp.api.profiles;

import com.illamhelp.api.common.ApiException;
import com.illamhelp.api.config.AppProperties;
import com.illamhelp.api.profiles.SafetyReportsController.SafetyReceipt;
import com.illamhelp.api.profiles.SafetyReportsController.SafetyReport;
import java.util.UUID;
import java.util.regex.Pattern;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

@Service
class SafetyReports {
  private static final Pattern HANDLE = Pattern.compile("[a-zA-Z0-9._-]{3,64}");
  private static final Pattern ID = Pattern.compile("[a-fA-F0-9]{8}-(?:[a-fA-F0-9]{4}-){3}[a-fA-F0-9]{12}");
  private final JdbcTemplate db;
  private final ProfileContacts protection;

  SafetyReports(JdbcTemplate db, AppProperties properties) {
    this.db = db;
    this.protection = ProfileContacts.forReports(properties.profilePiiEncryptionKey());
  }

  SafetyReceipt receive(String actor, SafetyReport request) {
    // A report may follow a block or removal. Never probe the target or confirm its existence.
    Pattern format = "member".equals(request.subjectType()) ? HANDLE : ID;
    if (!format.matcher(request.subjectId()).matches()) {
      throw new ApiException(HttpStatus.BAD_REQUEST, "Reopen the item and try reporting it again.");
    }
    if (request.details() != null && request.details().isBlank()) {
      throw new ApiException(HttpStatus.BAD_REQUEST, "Add a short note or leave the details field empty.");
    }
    UUID id = UUID.randomUUID();
    db.update("""
        INSERT INTO safety_reports (id, reporter_id, subject_type, subject_encrypted, reason, details_encrypted)
        VALUES (?, ?, ?, ?, ?, ?)
        """, id, UUID.fromString(actor), request.subjectType(),
        protection.encrypt(actor, id + ":subject", request.subjectId()), request.reason(),
        protection.encrypt(actor, id + ":details", request.details()));
    return receipt(actor, id.toString());
  }

  SafetyReceipt receipt(String actor, String id) {
    if (!ID.matcher(id).matches()) throw missing();
    return db.query("SELECT id, created_at FROM safety_reports WHERE id=? AND reporter_id=?",
        (row, index) -> new SafetyReceipt(row.getString("id"), "received", row.getTimestamp("created_at").toInstant().toString()),
        UUID.fromString(id), UUID.fromString(actor)).stream().findFirst().orElseThrow(SafetyReports::missing);
  }

  private static ApiException missing() {
    return new ApiException(HttpStatus.NOT_FOUND, "Report receipt unavailable. Check the reference and try again.");
  }
}
