package com.illamhelp.api.profiles;

import com.illamhelp.api.common.ApiException;
import com.illamhelp.api.common.ScopedListCursor;
import com.illamhelp.api.config.AppProperties;
import com.illamhelp.api.profiles.SafetyReportsController.SafetyReceipt;
import com.illamhelp.api.profiles.SafetyReportsController.SafetyReceiptPage;
import com.illamhelp.api.profiles.SafetyReportsController.SafetyReport;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.UUID;
import java.util.regex.Pattern;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.stereotype.Service;

@Service
class SafetyReports {
  private static final Pattern HANDLE = Pattern.compile("[a-zA-Z0-9._-]{3,64}");
  private static final Pattern ID = Pattern.compile("[a-fA-F0-9]{8}-(?:[a-fA-F0-9]{4}-){3}[a-fA-F0-9]{12}");
  private static final int PAGE_SIZE = 5;
  private static final RowMapper<SafetyReceipt> RECEIPT = (row, index) -> new SafetyReceipt(
      row.getString("id"), row.getString("case_status"), row.getTimestamp("created_at").toInstant().toString());
  private final JdbcTemplate db;
  private final ProfileContacts protection;
  private final ScopedListCursor cursors;

  SafetyReports(JdbcTemplate db, AppProperties properties, ScopedListCursor cursors) {
    this.db = db;
    this.cursors = cursors;
    this.protection = ProfileContacts.forReports(properties.profilePiiEncryptionKey());
  }

  SafetyReceipt receive(String actor, SafetyReport request) {
    // A report may follow a block or removal. Never probe the target or confirm its existence.
    Pattern format = "member".equals(request.subjectType()) ? HANDLE : ID;
    if (!format.matcher(request.subjectId()).matches()) {
      throw new ApiException(HttpStatus.BAD_REQUEST, "Reopen the item and try reporting it again.");
    }
    if (request.details() != null && request.details().codePoints().allMatch(c ->
        Character.isWhitespace(c) || Character.isSpaceChar(c) || c == 0xfeff)) {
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
    return db.query("SELECT id, created_at, case_status FROM safety_reports WHERE id=? AND reporter_id=?", RECEIPT,
        UUID.fromString(id), UUID.fromString(actor)).stream().findFirst().orElseThrow(SafetyReports::missing);
  }

  SafetyReceiptPage history(String actor, String cursor) {
    UUID reporter = UUID.fromString(actor);
    String scope = reporter + "/safety-receipts";
    var token = cursors.decodeToken(scope, cursor);
    // Seek directly into this reporter's index. Never load the subject, reason or note.
    String select = "SELECT id, created_at, case_status FROM safety_reports WHERE reporter_id=?";
    String order = " ORDER BY created_at DESC, id DESC LIMIT ?";
    var rows = token == null
        ? db.query(select + order, RECEIPT, reporter, PAGE_SIZE + 1)
        : db.query(select + " AND (created_at, id) < (?, ?)" + order, RECEIPT, reporter,
            Timestamp.from(token.position().createdAt()), token.position().id(), PAGE_SIZE + 1);
    if (rows.size() <= PAGE_SIZE) return new SafetyReceiptPage(rows, null);
    var last = rows.get(PAGE_SIZE - 1);
    var position = new ScopedListCursor.Position(Instant.parse(last.createdAt()), UUID.fromString(last.id()));
    var expiry = token == null ? cursors.now().plusSeconds(ScopedListCursor.TTL_SECONDS) : token.expiresAt();
    return new SafetyReceiptPage(rows.subList(0, PAGE_SIZE), cursors.encodeUntil(scope, position, expiry));
  }

  private static ApiException missing() {
    return new ApiException(HttpStatus.NOT_FOUND, "Report receipt unavailable. Check the reference and try again.");
  }
}
