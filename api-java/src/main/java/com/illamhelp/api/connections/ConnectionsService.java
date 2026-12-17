package com.illamhelp.api.connections;

import com.illamhelp.api.common.ApiException;
import com.illamhelp.api.common.CursorPages;
import com.illamhelp.api.common.CommandReceipts;
import com.illamhelp.api.audit.AuditService;
import com.illamhelp.api.consent.ConsentService;
import com.illamhelp.api.notifications.NotificationService;
import java.nio.charset.StandardCharsets;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class ConnectionsService {
  private static final String CURSOR_SEPARATOR = "\u001f";
  private final ConnectionRepository connectionRepository;
  private final ConsentService consentService;
  private final AuditService auditService;
  private final NotificationService notificationService;

  public ConnectionsService(ConnectionRepository connectionRepository, ConsentService consentService, AuditService auditService,
      NotificationService notificationService) {
    this.connectionRepository = connectionRepository;
    this.consentService = consentService;
    this.auditService = auditService;
    this.notificationService = notificationService;
  }

  public ConnectionListResponse list(String userId, Integer limit, String cursorValue) {
    int safeLimit = limit == null ? 50 : Math.max(1, Math.min(limit, 100));
    CursorPages.Cursor cursor = CursorPages.decode(cursorValue);
    List<ConnectionRecord> rows = connectionRepository.listForUser(userId, cursor.createdAt(), cursor.id(), safeLimit + 1)
        .stream().map(this::toConnectionRecord).toList();
    boolean hasMore = rows.size() > safeLimit;
    List<ConnectionRecord> items = hasMore ? rows.subList(0, safeLimit) : rows;
    String nextCursor = hasMore ? encodeCursor(items.getLast()) : null;
    return new ConnectionListResponse(items, safeLimit, nextCursor);
  }

  @Transactional
  public ConnectionRecord request(String requesterUserId, ConnectionRequestInput input) {
    String target = input.targetUserId();
    if (target == null || target.isBlank()) {
      target = input.targetQuery();
    }
    if (target == null || target.isBlank()) {
      throw new ApiException(HttpStatus.BAD_REQUEST, "Provide targetUserId or targetQuery");
    }
    String targetUserId = resolveInternalUserId(target);
    if (requesterUserId.equals(targetUserId)) {
      throw new ApiException(HttpStatus.BAD_REQUEST, "Requester and target cannot be the same user");
    }
    ConnectionRepository.ConnectionRow existing = connectionRepository.findBetween(requesterUserId, targetUserId);
    if (existing != null && !"declined".equals(existing.getStatus())) {
      if ("blocked".equals(existing.getStatus())) throw unavailable();
      return toConnectionRecord(existing);
    }
    ConnectionRepository.ConnectionRow connection = connectionRepository.requestConnection(requesterUserId, targetUserId);
    boolean changed = connection != null;
    if (!changed) {
      connection = connectionRepository.findBetween(requesterUserId, targetUserId);
    }
    if (connection == null || "blocked".equals(connection.getStatus())) throw unavailable();
    if (changed) {
      if (!connectionRepository.reserveInvitation(targetUserId)) {
        throw new ApiException(HttpStatus.TOO_MANY_REQUESTS, "This member has received too many invitations. Try again later.");
      }
      auditService.logEvent(requesterUserId, targetUserId, "connection_requested", null,
          Map.of("connectionId", connection.getId()));
      notificationService.create(targetUserId, "connection_request_received", "Connection request",
          "You received a new connection request.", Map.of("connectionId", connection.getId()));
    }
    return toConnectionRecord(connection);
  }

  @Transactional
  public BlockReceipt blockMember(String actor, String handle) {
    String target = connectionRepository.findMember(handle.trim(), null);
    if (target == null) throw unavailable();
    if (actor.equals(target)) throw new ApiException(HttpStatus.BAD_REQUEST, "You cannot block yourself.");

    String id = connectionRepository.blockMember(actor, target);
    if (id == null) {
      // A concurrent block may have won the insert. Read its committed ID in a fresh snapshot.
      var existing = connectionRepository.findBetween(actor, target);
      if (existing == null || !"blocked".equals(existing.getStatus())) throw unavailable();
      return new BlockReceipt(existing.getId());
    }
    recordBlock(actor, target, id);
    return new BlockReceipt(id);
  }

  public BlockReceipt replayBlock(String id, String actor) {
    var row = connectionRepository.findConnection(id);
    if (row == null || !"blocked".equals(row.getStatus())
        || !(actor.equals(row.getUserAId()) || actor.equals(row.getUserBId()))) throw unavailable();
    return new BlockReceipt(id);
  }

  private void recordBlock(String actor, String peer, String id) {
    auditService.logEvent(actor, peer, "connection_blocked", null, Map.of("connectionId", id));
    consentService.revokeAllForConnection(id, "Connection blocked by participant");
  }

  @Transactional
  public ConnectionRecord decide(String id, String actorUserId, String status) {
    ConnectionRepository.ConnectionRow current = "blocked".equals(status) ? connectionRepository.findConnection(id) : connectionRepository.lockInvitation(id);
    if (current == null) {
      throw new ApiException(HttpStatus.NOT_FOUND, "Connection not found");
    }
    boolean participant = actorUserId.equals(current.getUserAId())
        || actorUserId.equals(current.getUserBId());
    if (!participant) {
      throw new ApiException(HttpStatus.BAD_REQUEST, "Actor is not part of this connection");
    }
    String currentStatus = current.getStatus();
    String requester = current.getRequestedByUserId();
    if (status.equals(currentStatus) && (!"accepted".equals(status) || !actorUserId.equals(requester))) {
      return toConnectionRecord(current);
    }
    if (List.of("accepted", "declined").contains(status) && !"pending".equals(currentStatus)) {
      throw new ApiException(HttpStatus.BAD_REQUEST, "Only pending connections can be " + status);
    }
    if ("accepted".equals(status) && actorUserId.equals(requester)) {
      throw new ApiException(HttpStatus.BAD_REQUEST, "Cannot accept your own connection request");
    }
    ConnectionRepository.ConnectionRow connection = connectionRepository.decideConnection(current.getId(), actorUserId, status);
    if (connection == null) {
      throw new ApiException(HttpStatus.CONFLICT, "Connection state changed before this operation completed");
    }
    id = current.getId();
    String peer = actorUserId.equals(current.getUserAId()) ? current.getUserBId() : current.getUserAId();
    if ("blocked".equals(status)) {
      recordBlock(actorUserId, peer, id);
      return toConnectionRecord(connection);
    }
    boolean withdrawn = "declined".equals(status) && actorUserId.equals(requester);
    String event = withdrawn ? "connection_withdrawn" : "connection_" + status;
    auditService.logEvent(actorUserId, peer, event, null, Map.of("connectionId", id));
    if ("accepted".equals(status)) {
      notificationService.create(requester, "connection_request_accepted", "Connection accepted",
          "Your connection request was accepted.", Map.of("connectionId", id));
    } else if ("declined".equals(status) && !withdrawn) {
      notificationService.create(requester, "connection_request_declined", "Connection declined",
          "Your connection request was declined.", Map.of("connectionId", id));
    }
    return toConnectionRecord(connection);
  }

  public ConnectionRecord replay(String id, String actor, String operation) {
    var row = connectionRepository.lockInvitation(id);
    if (row == null || !(actor.equals(row.getUserAId()) || actor.equals(row.getUserBId()))
        || ("blocked".equals(row.getStatus()) && !"block".equals(operation))) throw unavailable();
    return toConnectionRecord(row);
  }

  private ConnectionRecord toConnectionRecord(ConnectionRepository.ConnectionRow connection) {
    String userAId = connection.getUserAPublicId() != null
        ? connection.getUserAPublicId() : publicUserId(connection.getUserAId());
    String userBId = connection.getUserBPublicId() != null
        ? connection.getUserBPublicId() : publicUserId(connection.getUserBId());
    String requestedByUserId = connection.getRequestedByPublicId() != null
        ? connection.getRequestedByPublicId() : publicUserId(connection.getRequestedByUserId());
    return new ConnectionRecord(
        connection.getId(), connection.getInvitationId(),
        userAId,
        userBId,
        requestedByUserId,
        connection.getStatus(),
        connection.getRequestedAt(),
        connection.getDecidedAt());
  }

  private String resolveInternalUserId(String identifier) {
    String key = identifier.trim();
    String internal = key.matches("(?i)[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}") ? key : null;
    String id = connectionRepository.findMember(key, internal);
    if (id == null) throw unavailable();
    return id;
  }

  private static ApiException unavailable() {
    return new ApiException(HttpStatus.NOT_FOUND, "Member unavailable");
  }

  private String publicUserId(Object userId) {
    if (userId == null) {
      return null;
    }
    return connectionRepository.findPublicUserId(String.valueOf(userId));
  }

  private String encodeCursor(ConnectionRecord row) {
    String value = row.requestedAt() + CURSOR_SEPARATOR + row.id();
    return Base64.getUrlEncoder().withoutPadding().encodeToString(value.getBytes(StandardCharsets.UTF_8));
  }

  public record ConnectionRequestInput(String targetUserId, String targetQuery) {
  }

  record BlockReceipt(String id) implements CommandReceipts.Resource {}

  public record ConnectionRecord(String id, String invitationId, String userAId, String userBId, String requestedByUserId,
      String status, String requestedAt, String decidedAt) implements CommandReceipts.Resource {
    @Override public String receiptId() { return invitationId; }
  }

  public record ConnectionListResponse(List<ConnectionRecord> items, int limit, String nextCursor) {
  }

}
