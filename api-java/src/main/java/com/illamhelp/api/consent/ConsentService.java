package com.illamhelp.api.consent;

import com.illamhelp.api.audit.AuditService;
import com.illamhelp.api.common.ApiException;
import com.illamhelp.api.common.CommandReceipts;
import com.illamhelp.api.common.CursorPages;
import com.illamhelp.api.notifications.NotificationService;
import java.time.OffsetDateTime;
import java.time.format.DateTimeParseException;
import java.util.Arrays;
import java.util.Base64;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.nio.charset.StandardCharsets;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class ConsentService {
  private static final int MAX_ARRAY_RESULTS = 100;
  private static final Set<String> CONSENT_FIELDS = Set.of("phone", "alternate_phone", "email", "full_address");
  private final ConsentRepository consentRepository;
  private final OpaService opaService;
  private final AuditService auditService;
  private final NotificationService notificationService;

  public ConsentService(ConsentRepository consentRepository, OpaService opaService, AuditService auditService, NotificationService notificationService) {
    this.consentRepository = consentRepository;
    this.opaService = opaService;
    this.auditService = auditService;
    this.notificationService = notificationService;
  }

  public ConsentPage<AccessRequestRecord> requests(String userId, Integer limit, String cursorValue) {
    int pageSize = pageSize(limit);
    CursorPages.Cursor cursor = CursorPages.decode(cursorValue);
    List<AccessRequestRecord> rows = consentRepository.requests(userId, cursor.createdAt(), cursor.id(), pageSize + 1).stream()
        .map(this::toAccessRequestRecord)
        .toList();
    return toPage(rows, pageSize, AccessRequestRecord::createdAt);
  }

  public ConsentPage<GrantRecord> grants(String userId, Integer limit, String cursorValue) {
    int pageSize = pageSize(limit);
    CursorPages.Cursor cursor = CursorPages.decode(cursorValue);
    List<GrantRecord> rows = consentRepository.grants(userId, cursor.createdAt(), cursor.id(), pageSize + 1).stream()
        .map(this::toGrantRecord)
        .toList();
    return toPage(rows, pageSize, GrantRecord::grantedAt);
  }

  @Transactional
  public AccessRequestRecord requestAccess(String requesterUserId, RequestAccessInput body) {
    String ownerUserId = consentRepository.findUserIdByUsername(body.ownerUserId());
    String connectionId = body.connectionId();
    String[] requestedFields = textArray(body.requestedFields());
    String purpose = body.purpose() == null ? "contact_sharing" : body.purpose();
    validateFields(requestedFields, "requestedFields");
    if (requesterUserId.equals(ownerUserId)) {
      throw new ApiException(HttpStatus.BAD_REQUEST, "Requester and owner must be different users");
    }
    if (!lockAcceptedPair(connectionId, ownerUserId, requesterUserId)) {
      throw new ApiException(HttpStatus.CONFLICT,
          "This connection is unavailable. Refresh your connections before requesting contact details.");
    }
    ConsentRepository.AccessRequestRow request = consentRepository.insertAccessRequest(
        requesterUserId, ownerUserId, connectionId, requestedFields, purpose);
    auditService.logEvent(requesterUserId, ownerUserId, "pii_access_requested", purpose,
        Map.of("requestId", request.getId()));
    notificationService.create(ownerUserId, "consent_request_received", "Contact details requested",
        "Open Privacy to review the request and decide what to share.", Map.of("requestId", request.getId()));
    return toAccessRequestRecord(request);
  }

  // Serialize with connection blocking before changing any request or grant.
  private boolean lockAcceptedPair(String id, String owner, String requester) {
    if (owner == null || requester == null) return false;
    var row = consentRepository.connectionForConsent(id);
    return row != null && "accepted".equals(row.getStatus())
        && ((owner.equals(row.getUserAId()) && requester.equals(row.getUserBId()))
         || (owner.equals(row.getUserBId()) && requester.equals(row.getUserAId())));
  }

  public enum Decision { DECLINE, WITHDRAW }

  @Transactional
  public AccessRequestRecord resolve(String actor, String requestId, Decision decision) {
    boolean decline = decision == Decision.DECLINE;
    var request = pendingForActor(actor, requestId, decline);
    if (!lockAcceptedPair(request.getConnectionId(), request.getOwnerUserId(), request.getRequesterUserId())) {
      throw staleRequest();
    }
    var result = consentRepository.resolvePending(requestId, actor, decline ? "rejected" : "cancelled");
    if (result == null) throw staleRequest();
    String peer = decline ? result.getRequesterUserId() : result.getOwnerUserId();
    var reference = Map.<String, Object>of("requestId", result.getId());
    auditService.logEvent(actor, peer, decline ? "pii_access_declined" : "pii_access_withdrawn",
        result.getPurpose(), reference);
    notificationService.create(peer, decline ? "consent_request_declined" : "consent_request_withdrawn",
        decline ? "Contact request declined" : "Contact request withdrawn",
        decline ? "Your request was declined. No details were shared."
                : "The member withdrew their request. No action is needed.", reference);
    return toAccessRequestRecord(result);
  }

  private ConsentRepository.AccessRequestCoreRow pendingForActor(String actor, String id, boolean asOwner) {
    var request = consentRepository.findAccessRequest(id);
    if (request == null || !(actor.equals(request.getOwnerUserId()) || actor.equals(request.getRequesterUserId()))) {
      throw new ApiException(HttpStatus.NOT_FOUND, "Access request not found");
    }
    if (!actor.equals(asOwner ? request.getOwnerUserId() : request.getRequesterUserId())) {
      throw new ApiException(HttpStatus.FORBIDDEN, "You can’t make this decision. Refresh your requests.");
    }
    if (!"pending".equals(request.getStatus())) throw staleRequest();
    return request;
  }

  private static ApiException staleRequest() {
    return new ApiException(HttpStatus.CONFLICT, "This request is no longer available. Refresh your sharing list.");
  }

  public AccessRequestRecord replayRequest(String actor, String id) {
    var request = consentRepository.requestForReplay(actor, id);
    if (request == null) throw new ApiException(HttpStatus.NOT_FOUND, "Access request not found");
    return toAccessRequestRecord(request);
  }

  public GrantRecord replayGrant(String actor, String id) {
    var grant = consentRepository.grantForReplay(actor, id);
    if (grant == null) throw new ApiException(HttpStatus.NOT_FOUND, "Consent grant not found");
    return toGrantRecord(grant);
  }

  @Transactional
  public GrantRecord grant(String ownerUserId, String requestId, GrantAccessInput body) {
    var request = pendingForActor(ownerUserId, requestId, true);
    String[] grantedFields = textArray(body.grantedFields());
    validateFields(grantedFields, "grantedFields");
    Set<String> requestedFields = Set.copyOf(Arrays.asList(textArray(request.getRequestedFields())));
    for (String field : grantedFields) {
      if (!requestedFields.contains(field)) {
        throw new ApiException(HttpStatus.BAD_REQUEST, "Granted field was not requested: " + field);
      }
    }
    String requesterUserId = request.getRequesterUserId();
    String connectionId = request.getConnectionId();
    String expiresAt = validExpiresAt(body.expiresAt());
    if (body.purpose() == null || !body.purpose().equals(request.getPurpose())) {
      throw new ApiException(HttpStatus.CONFLICT, "Approve the original purpose or ask for a new request.",
          "CONSENT_PURPOSE_MISMATCH");
    }
    if (!lockAcceptedPair(connectionId, ownerUserId, requesterUserId)) throw staleRequest();
    consentRepository.expirePriorGrant(connectionId, ownerUserId, requesterUserId);
    ConsentRepository.GrantRow grant = consentRepository.grantPendingRequest(requestId, ownerUserId,
        grantedFields, request.getPurpose(), expiresAt);
    if (grant == null) {
      throw new ApiException(HttpStatus.CONFLICT,
          "Access request is no longer pending or an active consent grant already exists.");
    }
    String granteeUserId = requesterUserId;
    auditService.logEvent(ownerUserId, granteeUserId, "pii_access_granted", grant.getPurpose(),
        Map.of("requestId", requestId, "grantId", grant.getId()));
    notificationService.create(granteeUserId, "consent_grant_received", "Contact details shared with you",
        "Open Privacy to see which contact details the member shared.", Map.of("grantId", grant.getId()));
    return toGrantRecord(grant);
  }

  @Transactional
  public GrantRecord revoke(String ownerUserId, String grantId, RevokeAccessInput body) {
    ConsentRepository.GrantRow revoked = consentRepository.revokeGrant(grantId, ownerUserId, body.reason());
    if (revoked == null) {
      if (consentRepository.grantForReplay(ownerUserId, grantId) != null) {
        throw new ApiException(HttpStatus.CONFLICT, "Sharing has already stopped. Refresh your sharing list.");
      }
      throw new ApiException(HttpStatus.NOT_FOUND, "Consent grant not found");
    }
    String granteeUserId = revoked.getGranteeUserId();
    auditService.logEvent(ownerUserId, granteeUserId, "pii_access_revoked", revoked.getPurpose(),
        Map.of("grantId", grantId));
    notificationService.create(granteeUserId, "consent_grant_revoked", "Contact sharing stopped",
        "A member stopped sharing contact details with you.", Map.of("grantId", grantId));
    return toGrantRecord(revoked);
  }

  @Transactional
  public int revokeAllForConnection(String connectionId, String reason) {
    // Neither party chose to decline or withdraw. Do not send a notice that reveals the block.
    consentRepository.closePendingForConnection(connectionId);
    List<ConsentRepository.RevokedGrantRow> revoked = consentRepository.revokeActiveForConnection(connectionId);
    for (ConsentRepository.RevokedGrantRow grant : revoked) {
      String ownerUserId = grant.getOwnerUserId();
      String granteeUserId = grant.getGranteeUserId();
      auditService.logEvent(ownerUserId, granteeUserId, "pii_access_revoked", "connection_blocked",
          Map.of("grantId", grant.getId(), "connectionId", connectionId, "reason", reason));
    }
    return revoked.size();
  }

  public CanViewResponse canView(String viewerUserId, CanViewInput body) {
    if (body.ownerUserId() == null || body.field() == null) {
      return new CanViewResponse(false);
    }
    String ownerUserId = consentRepository.findUserIdByUsername(body.ownerUserId());
    var allowed = allowedFields(viewerUserId, ownerUserId, List.of(body.field()));
    return new CanViewResponse(allowed.contains(body.field()));
  }

  // Evaluate the whole profile against one grant. Do not hold a transaction while calling OPA.
  public Set<String> allowedFields(String viewerUserId, String ownerUserId, List<String> fields) {
    validateFields(fields.toArray(String[]::new), "field");
    var grant = ownerUserId == null ? null : consentRepository.activeGrant(ownerUserId, viewerUserId);
    List<String> granted = grant == null ? List.of() : textList(grant.getGrantedFields());
    var allowed = new HashSet<String>();
    for (String field : fields) {
      if (granted.contains(field) && policyAllows(viewerUserId, ownerUserId, field, grant)) {
        allowed.add(field);
      }
    }
    // A later field's policy call can outlive an earlier field's grant. A replacement grant
    // (even for the same fields) must receive its own policy decision.
    if (!allowed.isEmpty()) {
      var current = consentRepository.activeGrant(ownerUserId, viewerUserId);
      if (current == null || !grant.getGrantId().equals(current.getGrantId())) {
        allowed.clear();
      } else {
        allowed.retainAll(textList(current.getGrantedFields()));
      }
    }
    for (String field : fields) {
      auditService.logEvent(viewerUserId, ownerUserId, "pii_access_checked", "consent_read_path",
          granted.contains(field) ? Map.of("field", field, "allowed", allowed.contains(field))
              : Map.of("field", field, "allowed", false, "reason", "no_active_grant"));
    }
    return Set.copyOf(allowed);
  }

  private boolean policyAllows(String viewerUserId, String ownerUserId, String field, ConsentRepository.ActiveGrantRow grant) {
    Map<String, Object> grantInput = new HashMap<>();
    grantInput.put("status", grant.getGrantStatus());
    grantInput.put("granted_fields", grant.getGrantedFields());
    if (grant.getExpiresAt() != null) {
      grantInput.put("expires_at", grant.getExpiresAt());
    }
    Map<String, Object> opaInput = new HashMap<>();
    opaInput.put("actor_id", viewerUserId);
    opaInput.put("owner_id", ownerUserId);
    opaInput.put("field", field);
    opaInput.put("relationship_status", grant.getRelationshipStatus());
    opaInput.put("grant", grantInput);
    return opaService.canViewPii(opaInput);
  }

  private String publicUserId(String userId) {
    return consentRepository.findUsername(userId);
  }

  private int pageSize(Integer limit) {
    return limit == null ? 50 : Math.max(1, Math.min(limit, MAX_ARRAY_RESULTS));
  }

  private String[] textArray(Object value) {
    if (value instanceof List<?> values) {
      return values.stream().map(String::valueOf).toArray(String[]::new);
    }
    if (value instanceof String[] values) {
      return values;
    }
    return new String[0];
  }

  private void validateFields(String[] fields, String fieldName) {
    if (fields.length == 0) {
      throw new ApiException(HttpStatus.BAD_REQUEST, fieldName + " must include at least one field");
    }
    if (Set.copyOf(Arrays.asList(fields)).size() != fields.length) {
      throw new ApiException(HttpStatus.BAD_REQUEST, "Choose each contact detail only once.", "DUPLICATE_CONTACT_FIELD");
    }
    for (String field : fields) {
      if (!CONSENT_FIELDS.contains(field)) {
        throw new ApiException(HttpStatus.BAD_REQUEST, "Unsupported consent field", "INVALID_INPUT");
      }
    }
  }

  private String validExpiresAt(Object value) {
    if (value == null) {
      return null;
    }
    String expiresAt = String.valueOf(value);
    try {
      if (!consentRepository.futureExpiry(OffsetDateTime.parse(expiresAt).toInstant().toString())) {
        throw new ApiException(HttpStatus.BAD_REQUEST, "Choose an expiry time in the future.");
      }
      return expiresAt;
    } catch (DateTimeParseException exception) {
      throw new ApiException(HttpStatus.BAD_REQUEST, "expiresAt must be an ISO-8601 timestamp with an offset");
    }
  }

  private AccessRequestRecord toAccessRequestRecord(ConsentRepository.AccessRequestRow item) {
    return new AccessRequestRecord(
        item.getId(),
        item.getRequesterPublicUserId() == null ? publicUserId(item.getRequesterUserId()) : item.getRequesterPublicUserId(),
        item.getOwnerPublicUserId() == null ? publicUserId(item.getOwnerUserId()) : item.getOwnerPublicUserId(),
        item.getConnectionId(),
        textList(item.getRequestedFields()),
        item.getPurpose(),
        item.getStatus(),
        item.getCreatedAt(),
        item.getResolvedAt());
  }

  private GrantRecord toGrantRecord(ConsentRepository.GrantRow item) {
    return new GrantRecord(
        item.getId(),
        item.getAccessRequestId(),
        item.getOwnerPublicUserId() == null ? publicUserId(item.getOwnerUserId()) : item.getOwnerPublicUserId(),
        item.getGranteePublicUserId() == null ? publicUserId(item.getGranteeUserId()) : item.getGranteePublicUserId(),
        item.getConnectionId(),
        textList(item.getGrantedFields()),
        item.getPurpose(),
        item.getStatus(),
        item.getGrantedAt(),
        item.getExpiresAt(),
        item.getRevokedAt(),
        item.getRevokeReason());
  }

  private List<String> textList(Object value) {
    return Arrays.asList(textArray(value));
  }

  private <T> ConsentPage<T> toPage(List<T> rows, int limit, java.util.function.Function<T, String> orderedAt) {
    boolean hasMore = rows.size() > limit;
    List<T> items = hasMore ? rows.subList(0, limit) : rows;
    String nextCursor = null;
    if (hasMore && !items.isEmpty()) {
      Object last = items.getLast();
      String id = last instanceof AccessRequestRecord ar ? ar.id() : ((GrantRecord) last).id();
      String createdAt = orderedAt.apply(items.getLast());
      String raw = createdAt + "\u001f" + id;
      nextCursor = Base64.getUrlEncoder().withoutPadding().encodeToString(raw.getBytes(StandardCharsets.UTF_8));
    }
    return new ConsentPage<>(items, limit, nextCursor);
  }

  public record ConsentPage<T>(List<T> items, int limit, String nextCursor) {
  }

  public record RequestAccessInput(String ownerUserId, String connectionId, List<String> requestedFields, String purpose) {
  }

  public record GrantAccessInput(List<String> grantedFields, String expiresAt, String purpose) {
  }

  public record RevokeAccessInput(String reason) {
  }

  public record CanViewInput(String ownerUserId, String field) {
  }

  public record CanViewResponse(boolean allowed) {
  }

  public record AccessRequestRecord(String id, String requesterUserId, String ownerUserId, String connectionId,
      List<String> requestedFields, String purpose, String status, String createdAt, String resolvedAt)
      implements CommandReceipts.Resource {
  }

  public record GrantRecord(String id, String accessRequestId, String ownerUserId, String granteeUserId, String connectionId,
      List<String> grantedFields, String purpose, String status, String grantedAt, String expiresAt, String revokedAt,
      String revokeReason) implements CommandReceipts.Resource {
  }
}
