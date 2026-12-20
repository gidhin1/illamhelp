package com.illamhelp.api.audit;

import static com.illamhelp.api.TestFixtures.jwt;
import static com.illamhelp.api.TestFixtures.directCommands;
import static com.illamhelp.api.TestFixtures.properties;
import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.illamhelp.api.auth.StaffDecisionGuard;
import com.illamhelp.api.common.CurrentUser;
import com.illamhelp.api.profiles.ProfilesService;
import com.illamhelp.api.profiles.VerificationService;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;

class AdminOversightControllerTest {
  @Test
  void resolvesMemberTimelineAndParsesMetadata() {
    AuditEventRepository repository = mock(AuditEventRepository.class);
    when(repository.memberByUsername("public")).thenReturn(Map.of("userId", "u"));
    when(repository.accessRequests("u", null, null, 51)).thenReturn(List.of());
    when(repository.consentGrants("u", null, null, 51)).thenReturn(List.of());
    when(repository.timelineEvents("u", null, null, 51)).thenReturn(List.of(Map.of("metadata", "{\"requestId\":\"r\"}")));
    AuditService audit = mock(AuditService.class);
    AdminOversightController controller = new AdminOversightController(repository, mock(ProfilesService.class),
        mock(VerificationService.class), new ObjectMapper(), audit,
        new com.illamhelp.api.common.ScopedListCursor("fixture", java.time.Clock.systemUTC()),
        mock(StaffDecisionGuard.class), directCommands(), properties());

    AdminOversightController.TimelineResponse response =
        controller.timeline(new AdminOversightController.TimelineRequest("public", null, null, null), jwt("staff"));
    verify(audit).logEvent("staff", "u", "member_timeline_viewed", null, Map.of());
    AdminOversightController.AuditTimelineEvent event = response.auditEvents().getFirst();
    assertThat(((Map<?, ?>) event.metadata()).get("requestId")).isEqualTo("r");
  }

  @Test
  void delegatesVerificationActions() {
    ProfilesService profiles = mock(ProfilesService.class);
    AuditEventRepository repository = mock(AuditEventRepository.class);
    when(repository.lockBadgeTarget("u")).thenReturn(Map.of("userId","id"));
    when(profiles.setVerified("id", true)).thenReturn(true);
    VerificationService verification = mock(VerificationService.class);
    AuditService audit = mock(AuditService.class);
    var guard = mock(StaffDecisionGuard.class);
    AdminOversightController controller = new AdminOversightController(repository, profiles, verification, new ObjectMapper(), audit,
        new com.illamhelp.api.common.ScopedListCursor("fixture", java.time.Clock.systemUTC()), guard, directCommands(), properties());

    controller.verifyMember("u", new AdminOversightController.VerifyMemberRequest(true), "key", jwt("staff"));
    verify(guard).requireCurrent(CurrentUser.fromJwt(jwt("staff")));
    verify(audit).logEvent("staff", "id", "member_verification_changed", null, Map.of("verified", true));
    controller.reviewVerification("r", new AdminOversightController.VerificationReviewRequest("approved", null), jwt("admin"));
    verify(profiles).setVerified("id", true);
    verify(verification).review("r", CurrentUser.fromJwt(jwt("admin")), new VerificationService.ReviewVerificationInput("approved", null));
  }
}
