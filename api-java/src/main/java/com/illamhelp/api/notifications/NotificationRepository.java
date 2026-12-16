package com.illamhelp.api.notifications;

import java.util.List;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface NotificationRepository extends JpaRepository<NotificationEntity, UUID> {
  // Inbox visibility is separate from the storage and account-erasure schedules.
  String INBOX = " user_id = cast(:userId as uuid) AND created_at > current_timestamp - interval '2160 hours' ";
  @Query(value = """
      WITH created AS (
        INSERT INTO notifications (user_id, type, title, body, data)
        VALUES (cast(:userId as uuid), cast(:type as notification_type), :title, :body, cast(:data as jsonb))
        RETURNING id, user_id, type, title, body, data, read, read_at, created_at
      )
      SELECT id::text AS id, user_id::text AS "userId", type::text, title, body, data::text AS data,
             read, read_at::text AS "readAt", created_at::text AS "createdAt"
      FROM created
      """, nativeQuery = true)
  NotificationRow insert(@Param("userId") String userId, @Param("type") String type,
      @Param("title") String title, @Param("body") String body, @Param("data") String data);

  @Query(value = """
      SELECT id::text AS id, user_id::text AS "userId", type::text, title, body, data::text AS data,
             read, read_at::text AS "readAt", created_at::text AS "createdAt"
      FROM notifications
      WHERE """ + INBOX + """
        AND (:unreadOnly = false OR read = false)
        AND (cast(:cursorCreatedAt as text) IS NULL
          OR (created_at, id) < (cast(:cursorCreatedAt as timestamptz), cast(:cursorId as uuid)))
      ORDER BY created_at DESC, id DESC LIMIT :limit
      """, nativeQuery = true)
  List<NotificationRow> listForUser(@Param("userId") String userId, @Param("unreadOnly") boolean unreadOnly,
      @Param("cursorCreatedAt") String cursorCreatedAt, @Param("cursorId") String cursorId, @Param("limit") int limit);

  @Query(value = "SELECT count(*) FROM notifications WHERE" + INBOX + "AND read = false", nativeQuery = true)
  int countUnread(@Param("userId") String userId);

  @Query(value = """
      WITH changed AS (
        UPDATE notifications SET read = true, read_at = coalesce(read_at, now())
        WHERE id = cast(:id as uuid) AND """ + INBOX + """
        RETURNING id, user_id, type, title, body, data, read, read_at, created_at
      )
      SELECT id::text AS id, user_id::text AS "userId", type::text, title, body, data::text AS data,
             read, read_at::text AS "readAt", created_at::text AS "createdAt" FROM changed
      """, nativeQuery = true)
  NotificationRow markRead(@Param("userId") String userId, @Param("id") String notificationId);

  @Modifying
  @Query(value = """
      UPDATE notifications SET read = true, read_at = coalesce(read_at, now())
      WHERE """ + INBOX + "AND read = false", nativeQuery = true)
  int markAllRead(@Param("userId") String userId);

  interface NotificationRow {
    String getId();

    String getUserId();

    String getType();

    String getTitle();

    String getBody();

    String getData();

    boolean getRead();

    String getReadAt();

    String getCreatedAt();
  }
}
