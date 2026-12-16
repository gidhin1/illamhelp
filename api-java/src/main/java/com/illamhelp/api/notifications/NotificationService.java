package com.illamhelp.api.notifications;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.illamhelp.api.common.CursorPages;
import com.illamhelp.api.common.ApiException;
import java.nio.charset.StandardCharsets;
import java.time.DateTimeException;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;
import org.springframework.stereotype.Service;
import org.springframework.http.HttpStatus;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

@Service
public class NotificationService {
  private static final String CURSOR_SEPARATOR = "\u001f";
  private static final Pattern ALERT_ID = Pattern.compile("(?i)[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}");
  private final NotificationRepository notificationRepository;
  private final ObjectMapper objectMapper;

  public NotificationService(NotificationRepository notificationRepository, ObjectMapper objectMapper) {
    this.notificationRepository = notificationRepository;
    this.objectMapper = objectMapper;
  }

  @Transactional
  public NotificationRecord create(String userId, String type, String title, String body, Map<String, Object> data) {
    return toRecord(notificationRepository.insert(userId, type, title, body, json(data == null ? Map.of() : data)));
  }

  @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
  public NotificationListResponse list(String userId, boolean unreadOnly, Integer limit, String cursorValue) {
    int safeLimit = limit == null ? 50 : Math.max(1, Math.min(limit, 100));
    CursorPages.Cursor cursor = alertCursor(cursorValue);
    List<NotificationRecord> rows = notificationRepository.listForUser(userId, unreadOnly,
        cursor.createdAt(), cursor.id(), safeLimit + 1).stream().map(this::toRecord).toList();
    boolean hasMore = rows.size() > safeLimit;
    List<NotificationRecord> items = hasMore ? rows.subList(0, safeLimit) : rows;
    String nextCursor = hasMore ? encodeCursor(items.getLast()) : null;
    return new NotificationListResponse(items, safeLimit, nextCursor, notificationRepository.countUnread(userId));
  }

  public UnreadCountResponse unreadCount(String userId) {
    return new UnreadCountResponse(notificationRepository.countUnread(userId));
  }

  @Transactional
  public NotificationRecord markRead(String userId, String notificationId) {
    if (notificationId == null || !ALERT_ID.matcher(notificationId).matches()) {
      throw new ApiException(HttpStatus.BAD_REQUEST, "Invalid alert ID. Refresh your alerts.");
    }
    var result = notificationRepository.markRead(userId, notificationId);
    if (result == null) throw new ApiException(HttpStatus.NOT_FOUND, "Alert unavailable. Refresh your alerts.");
    return toRecord(result);
  }

  @Transactional
  public UpdatedCountResponse markAllRead(String userId) {
    return new UpdatedCountResponse(notificationRepository.markAllRead(userId));
  }

  private String json(Map<String, Object> data) {
    try {
      return objectMapper.writeValueAsString(data);
    } catch (JsonProcessingException exception) {
      return "{}";
    }
  }

  private NotificationRecord toRecord(NotificationRepository.NotificationRow row) {
    if (row == null) {
      return null;
    }
    Map<String, Object> parsedData;
    try {
      parsedData = objectMapper.readValue(String.valueOf(row.getData()), new TypeReference<>() {
      });
    } catch (JsonProcessingException exception) {
      parsedData = Map.of();
    }
    return new NotificationRecord(
        row.getId(),
        row.getUserId(),
        row.getType(),
        row.getTitle(),
        row.getBody(),
        parsedData,
        row.getRead(),
        row.getReadAt(),
        row.getCreatedAt());
  }

  public record NotificationRecord(
      String id,
      String userId,
      String type,
      String title,
      String body,
      Map<String, Object> data,
      boolean read,
      String readAt,
      String createdAt) {
  }

  public record NotificationListResponse(List<NotificationRecord> items, int limit, String nextCursor, int unreadCount) {
  }

  public record UnreadCountResponse(int unreadCount) {
  }

  public record UpdatedCountResponse(int updated) {
  }

  private String encodeCursor(NotificationRecord row) {
    String value = row.createdAt() + CURSOR_SEPARATOR + row.id();
    return Base64.getUrlEncoder().withoutPadding().encodeToString(value.getBytes(StandardCharsets.UTF_8));
  }

  private static CursorPages.Cursor alertCursor(String value) {
    if (value != null && value.length() > 128) throw invalidCursor();
    var cursor = CursorPages.decode(value);
    if (cursor.id() == null) return cursor;
    if (!ALERT_ID.matcher(cursor.id()).matches()) throw invalidCursor();
    try {
      // PostgreSQL renders timestamptz with a space between date and time.
      var timestamp = OffsetDateTime.parse(cursor.createdAt().replace(' ', 'T')).withOffsetSameInstant(ZoneOffset.UTC);
      if (timestamp.getYear() < 1 || timestamp.getYear() > 9999) throw invalidCursor();
      return new CursorPages.Cursor(timestamp.toInstant().toString(), cursor.id());
    } catch (DateTimeException invalid) {
      throw invalidCursor();
    }
  }

  private static ApiException invalidCursor() {
    return new ApiException(HttpStatus.BAD_REQUEST, "Invalid alert cursor. Refresh your alerts.");
  }
}
