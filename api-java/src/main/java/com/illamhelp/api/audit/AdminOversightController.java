package com.illamhelp.api.audit;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.illamhelp.api.auth.StaffDecisionGuard;
import com.illamhelp.api.common.ApiException;
import com.illamhelp.api.common.CommandReceipts;
import com.illamhelp.api.common.CurrentUser;
import com.illamhelp.api.common.JsonMaps;
import com.illamhelp.api.common.ScopedListCursor;
import com.illamhelp.api.common.StaffWindow;
import com.illamhelp.api.config.AppProperties;
import com.illamhelp.api.profiles.ProfilesService;
import com.illamhelp.api.profiles.VerificationService;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Function;
import org.springframework.http.HttpStatus;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.ModelAttribute;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

@RestController
@PreAuthorize("hasAnyRole('admin','support')")
public class AdminOversightController {
  private static final String UUID_PATTERN =
      "(?i)^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$";

  private final AuditEventRepository auditEventRepository;
  private final ProfilesService profilesService;
  private final VerificationService verificationService;
  private final ObjectMapper objectMapper;
  private final AuditService audit;
  private final String apiClientId;
  private final ScopedListCursor cursors;
  private final StaffDecisionGuard staff;
  private final CommandReceipts commands;

  public AdminOversightController(AuditEventRepository auditEventRepository, ProfilesService profilesService,
      VerificationService verificationService, ObjectMapper objectMapper, AuditService audit, ScopedListCursor cursors,
      StaffDecisionGuard staff, CommandReceipts commands, AppProperties properties) {
    this.auditEventRepository = auditEventRepository;
    this.profilesService = profilesService;
    this.verificationService = verificationService;
    this.objectMapper = objectMapper;
    this.audit = audit;
    this.apiClientId = properties.keycloakClientId();
    this.cursors = cursors;
    this.staff = staff;
    this.commands = commands;
  }

  @GetMapping("/admin/oversight/timeline")
  public TimelineResponse timeline(@Valid @ModelAttribute TimelineRequest request, @AuthenticationPrincipal Jwt jwt) {
    String actor = CurrentUser.fromJwt(jwt, apiClientId).userId();
    int limit = request.limit() == null ? 50 : request.limit();
    String lookup = request.memberId().strip();
    Map<String, Object> member = auditEventRepository.memberByUsername(lookup);
    // Staff may investigate an exact subject ID. A matching public name takes
    // precedence, as in profile and sharing screens. Writes require a public name.
    if ((member == null || member.get("userId") == null) && lookup.matches(UUID_PATTERN)) {
      member = auditEventRepository.memberById(lookup);
    }
    if (member == null || member.get("userId") == null) {
      audit.logEvent(actor, null, "member_timeline_not_found", null, Map.of());
      throw new ApiException(HttpStatus.NOT_FOUND, "Member not found. Check the member ID and try again.");
    }
    String userId = String.valueOf(member.get("userId"));
    String scope = actor + "/timeline/" + userId + "/";
    try {
      if ((request.section() == null) != (request.cursor() == null)) throw ScopedListCursor.invalid();
      var requests = timelinePage(request, scope, "accessRequests", limit,
          w -> auditEventRepository.accessRequests(userId, w.afterTime(), w.afterId(), limit + 1).stream()
              .map(AdminOversightController::accessRequestRecord).toList(),
          AccessRequestRecord::createdAt, AccessRequestRecord::id);
      var grants = timelinePage(request, scope, "consentGrants", limit,
          w -> auditEventRepository.consentGrants(userId, w.afterTime(), w.afterId(), limit + 1).stream()
              .map(AdminOversightController::consentGrantRecord).toList(),
          ConsentGrantRecord::grantedAt, ConsentGrantRecord::id);
      var events = timelinePage(request, scope, "auditEvents", limit,
          w -> auditEventRepository.timelineEvents(userId, w.afterTime(), w.afterId(), limit + 1).stream()
              .map(this::normalizeMetadata).map(AdminOversightController::auditTimelineEvent).toList(),
          AuditTimelineEvent::createdAt, AuditTimelineEvent::id);
      audit.logEvent(actor, userId, "member_timeline_viewed", null, Map.of());
      return new TimelineResponse(memberRecord(member), requests.items(), grants.items(), events.items(),
          limit, requests.nextCursor(), grants.nextCursor(), events.nextCursor());
    } catch (ApiException invalidPage) {
      audit.logEvent(actor, userId, "member_timeline_denied", null, Map.of());
      throw invalidPage;
    }
  }

  private <T> StaffWindow.Slice<T> timelinePage(TimelineRequest request, String scope, String section, int limit,
      Function<StaffWindow, List<T>> fetch, Function<T, String> timestamp, Function<T, String> id) {
    if (request.section() != null && !section.equals(request.section())) return new StaffWindow.Slice<>(List.of(), null);
    var window = new StaffWindow(cursors, scope + section, request.cursor());
    return window.slice(fetch.apply(window), limit, timestamp, id);
  }

  @Transactional
  @PatchMapping("/admin/oversight/members/{userId}/verify")
  public BadgeReceipt verifyMember(@PathVariable String userId, @Valid @RequestBody VerifyMemberRequest request,
      @RequestHeader("Idempotency-Key") String key, @AuthenticationPrincipal Jwt jwt) {
    var actor = CurrentUser.fromJwt(jwt, apiClientId);
    staff.requireCurrent(actor);
    var member = auditEventRepository.lockBadgeTarget(userId);
    if (member == null || member.get("userId") == null) {
      throw new ApiException(HttpStatus.NOT_FOUND, "Member not found. Check the member ID and try again.");
    }
    String targetId = member.get("userId").toString();
    commands.run(actor.userId(), "staff.badge", key, targetId, request, () -> {
      if (profilesService.setVerified(targetId, request.verified())) {
        audit.logEvent(actor.userId(), targetId, "member_verification_changed", null,
            Map.of("verified", request.verified()));
      }
      return new BadgeTarget(targetId);
    }, savedId -> {
      if (!targetId.equals(savedId) || !request.verified().equals(member.get("verified"))) {
        throw new ApiException(HttpStatus.CONFLICT, "The badge changed. Refresh the member timeline before deciding again.",
            "COMMAND_SUPERSEDED");
      }
      return new BadgeTarget(savedId);
    });
    return new BadgeReceipt(request.verified());
  }

  @GetMapping("/admin/oversight/verifications")
  public VerificationService.VerificationPage verifications(@Valid @ModelAttribute VerificationListRequest request, @AuthenticationPrincipal Jwt jwt) {
    String actor = CurrentUser.fromJwt(jwt, apiClientId).userId();
    var page = verificationService.listForAdmin(actor, request.status(), request.limit(), request.cursor(), request.query(),
        !Boolean.FALSE.equals(request.newestFirst()));
    audit.logEvent(actor, null, "verification_queue_viewed", null, Map.of("count", page.items().size()));
    return page;
  }

  @PostMapping("/admin/oversight/verifications/{id}/review")
  @ResponseStatus(HttpStatus.CREATED)
  public VerificationService.VerificationRecord reviewVerification(
      @PathVariable @Pattern(regexp = UUID_PATTERN) String id,
      @Valid @RequestBody VerificationReviewRequest request,
      @AuthenticationPrincipal Jwt jwt) {
    return verificationService.review(id, CurrentUser.fromJwt(jwt, apiClientId),
        new VerificationService.ReviewVerificationInput(request.decision(), request.notes()));
  }

  public record TimelineRequest(@NotBlank String memberId, @Min(1) @Max(200) Integer limit,
      @Pattern(regexp = "accessRequests|consentGrants|auditEvents") String section, String cursor) {
  }

  public record TimelineResponse(MemberRecord member, List<AccessRequestRecord> accessRequests,
      List<ConsentGrantRecord> consentGrants, List<AuditTimelineEvent> auditEvents, int limit,
      String nextAccessRequestsCursor, String nextConsentGrantsCursor, String nextAuditEventsCursor) {
  }

  public record MemberRecord(String userId, String publicUserId, String role, String createdAt, String updatedAt) {
  }

  public record AccessRequestRecord(String id, String requesterUserId, String ownerUserId, Object requestedFields,
      String purpose, String status, String createdAt, String resolvedAt) {
  }

  public record ConsentGrantRecord(String id, String ownerUserId, String granteeUserId, Object grantedFields,
      String purpose, String status, String grantedAt, String expiresAt, String revokedAt, String revokeReason) {
  }

  public record AuditTimelineEvent(String id, String eventType, String purpose, String actorUserId,
      String targetUserId, Object metadata, String createdAt) {
  }

  public record VerifyMemberRequest(@NotNull Boolean verified) {
  }

  public record BadgeReceipt(boolean verified) {
  }

  private record BadgeTarget(String id) implements CommandReceipts.Resource {}

  public record VerificationListRequest(
      @Pattern(regexp = "pending|under_review|approved|rejected") String status,
      @Min(1) @Max(100) Integer limit,
      String cursor, @Size(max = 100) String query, Boolean newestFirst) {
  }

  public record VerificationReviewRequest(
      @NotBlank @Pattern(regexp = "approved|rejected") String decision,
      @Size(max = 1000) @Pattern(regexp = "[^\\p{Cs}\\x00]*") String notes) {
  }

  private Map<String, Object> normalizeMetadata(Map<String, Object> row) {
    if (row.get("metadata") == null || row.get("metadata") instanceof Map<?, ?>) {
      return row;
    }
    Map<String, Object> normalized = new LinkedHashMap<>(row);
    try {
      normalized.put("metadata", objectMapper.readValue(String.valueOf(row.get("metadata")), Map.class));
    } catch (JsonProcessingException exception) {
      normalized.put("metadata", Map.of());
    }
    return normalized;
  }

  private static MemberRecord memberRecord(Map<String, Object> row) {
    return new MemberRecord(string(row, "userId"), string(row, "publicUserId"), string(row, "role"),
        JsonMaps.instant(row, "createdAt"), JsonMaps.instant(row, "updatedAt"));
  }

  private static AccessRequestRecord accessRequestRecord(Map<String, Object> row) {
    return new AccessRequestRecord(string(row, "id"), string(row, "requesterUserId"), string(row, "ownerUserId"),
        row.get("requestedFields"), string(row, "purpose"), string(row, "status"), JsonMaps.instant(row, "createdAt"),
        JsonMaps.instant(row, "resolvedAt"));
  }

  private static ConsentGrantRecord consentGrantRecord(Map<String, Object> row) {
    return new ConsentGrantRecord(string(row, "id"), string(row, "ownerUserId"), string(row, "granteeUserId"),
        row.get("grantedFields"), string(row, "purpose"), string(row, "status"), JsonMaps.instant(row, "grantedAt"),
        JsonMaps.instant(row, "expiresAt"), JsonMaps.instant(row, "revokedAt"), string(row, "revokeReason"));
  }

  private static AuditTimelineEvent auditTimelineEvent(Map<String, Object> row) {
    return new AuditTimelineEvent(string(row, "id"), string(row, "eventType"), string(row, "purpose"),
        string(row, "actorUserId"), string(row, "targetUserId"), row.get("metadata"), JsonMaps.instant(row, "createdAt"));
  }

  private static String string(Map<String, Object> row, String key) {
    Object value = row.get(key);
    return value == null ? null : String.valueOf(value);
  }
}
