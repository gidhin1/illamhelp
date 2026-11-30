package com.illamhelp.api.auth;

import static com.illamhelp.api.TestFixtures.jwt;
import static com.illamhelp.api.TestFixtures.properties;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.mockito.ArgumentMatchers.any;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.method;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.requestTo;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withSuccess;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withCreatedEntity;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withStatus;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.illamhelp.api.common.ApiException;
import com.illamhelp.api.config.AppProperties;
import com.illamhelp.api.profiles.ProfilesService;
import java.nio.charset.StandardCharsets;
import java.lang.reflect.Method;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.web.client.RestClient;

class AuthTests {
  @Test
  void controllerDelegatesAuthenticationAndRegistrationProfileCreation() {
    KeycloakAuthService auth = mock(KeycloakAuthService.class);
    ProfilesService profiles = mock(ProfilesService.class);
    PolicyAcceptanceService policy = mock(PolicyAcceptanceService.class);
    AuthUserService users = mock(AuthUserService.class);
    when(users.getAnalyticsUserIdByUserId("u1")).thenReturn(Optional.of("analytics-u1"));
    AuthController controller = new AuthController(auth, profiles, policy, users, properties());
    var register = registerRequest("member", "password", "First", "Last", "m@test.io", "12345678");
    when(auth.login("u", "p", null)).thenReturn(authSession("u", "member", "both", List.of("both"), "token"));
    when(auth.register(register)).thenReturn(authSession("u1", "member", "both", List.of("both"), "token"));

    assertThat(controller.login(new AuthController.LoginRequest("u", "p", null)).accessToken()).isEqualTo("token");
    assertThat(controller.register(register).userId()).isEqualTo("u1");
    assertThat(controller.logout(new AuthController.RefreshRequest("refresh", false)).success()).isTrue();
    assertThat(controller.me(jwt("u1")).analyticsUserId()).isEqualTo("analytics-u1");
    verify(auth).login("u", "p", null);
    verify(policy).validateRegistrationAcceptance(register);
    verify(policy).recordRegistrationAcceptance("u1", register);
    verify(profiles).upsertFromRegistration("u1", "First", "Last", "m@test.io", "12345678");
    verify(auth).logout("refresh", false);
  }

  @Test
  void memberRefreshAndLogoutAcceptOnlyARefreshTokenInTheRequestBody() {
    var auth = mock(KeycloakAuthService.class);
    var controller = new AuthController(auth, null, null, null, properties());
    var request = new tools.jackson.databind.json.JsonMapper().readValue(
        "{\"refreshToken\":\"rotated\"}", AuthController.RefreshRequest.class);
    controller.refresh(request);
    controller.logout(request);
    verify(auth).refresh("rotated", false);
    verify(auth).logout("rotated", false);
  }

  @Test
  void renewalCannotRestoreARevokedStaffRole() {
    var repository = mock(UserRepository.class);
    var subject = UUID.randomUUID();
    var service = new AuthUserService(repository);
    assertThatThrownBy(() -> service.requireActiveSession(subject.toString(), List.of("support")))
        .isInstanceOf(ApiException.class);
    verify(repository).activeStaff(subject, "support");
  }

  @Test
  void synchronizesUsersWithApplicationRoleAndNormalizedUsername() {
    UserRepository repository = mock(UserRepository.class);
    AuthUserService service = new AuthUserService(repository);
    String id = UUID.randomUUID().toString();

    service.syncUserFromToken(id, List.of("admin"), " Member.One ");
    service.syncUserFromToken(id, List.of(), "invalid name!");

    verify(repository).upsertFromToken(id, "admin", "member.one");
    verify(repository).upsertFromToken(id, "both", "member_" + id.replace("-", "").substring(0, 10));
  }

  @Test
  void readsUsernameFromMappedEntity() throws Exception {
    UserRepository repository = mock(UserRepository.class);
    UserEntity entity = new UserEntity();
    var field = UserEntity.class.getDeclaredField("username");
    field.setAccessible(true);
    field.set(entity, "public_member");
    UUID id = UUID.randomUUID();
    when(repository.findById(id)).thenReturn(Optional.of(entity));

    assertThat(new AuthUserService(repository).getUsernameByUserId(id.toString())).contains("public_member");
  }

  @Test
  void readsAnalyticsUserIdFromRepository() {
    UserRepository repository = mock(UserRepository.class);
    UUID id = UUID.randomUUID();
    when(repository.findAnalyticsUserIdByUserId(id.toString())).thenReturn(Optional.of("analytics-id"));

    assertThat(new AuthUserService(repository).getAnalyticsUserIdByUserId(id.toString())).contains("analytics-id");
  }

  @Test
  void keycloakLoginReportsIdentityServiceOutage() {
    RestClient.Builder builder = mock(RestClient.Builder.class);
    RestClient client = mock(RestClient.class);
    when(builder.build()).thenReturn(client);
    KeycloakAuthService service = new KeycloakAuthService(properties(), mock(AuthUserService.class), builder, new ObjectMapper());

    assertThatThrownBy(() -> service.login("bad", "bad", null))
        .isInstanceOf(ApiException.class)
        .hasMessage("Sign-in service unavailable");
  }

  @Test
  void keycloakEmailLoginPreservesPublicUsernameAndUsesOnlyApplicationClientRoles() {
    RestClient.Builder builder = RestClient.builder();
    MockRestServiceServer server = MockRestServiceServer.bindTo(builder).build();
    AuthUserService users = mock(AuthUserService.class);
    when(users.getUsernameByUserId("user-1")).thenReturn(Optional.of("provider.name"));
    when(users.getAnalyticsUserIdByUserId("user-1")).thenReturn(Optional.of("analytics-user-1"));
    KeycloakAuthService service = new KeycloakAuthService(properties(), users, builder, new ObjectMapper());
    String payload = Base64.getUrlEncoder().withoutPadding().encodeToString("""
        {"sub":"user-1","resource_access":{"account":{"roles":["admin"]},"illamhelp-api":{"roles":["provider"]}}}
        """.getBytes(StandardCharsets.UTF_8));
    String token = "header." + payload + ".signature";
    server.expect(requestTo("http://localhost:8080/realms/illamhelp/protocol/openid-connect/token"))
        .andExpect(method(HttpMethod.POST))
        .andRespond(withSuccess("""
            {"access_token":"%s","refresh_token":"refresh","expires_in":300,"refresh_expires_in":600}
            """.formatted(token), MediaType.APPLICATION_JSON));

    KeycloakAuthService.AuthSession session = service.login("provider@example.test", "secret", null);

    assertThat(session.userId()).isEqualTo("user-1");
    assertThat(session.analyticsUserId()).isEqualTo("analytics-user-1");
    assertThat(session.publicUserId()).isEqualTo("provider.name");
    assertThat(session.userType()).isEqualTo("provider");
    assertThat(session.roles()).isEqualTo(List.of("provider"));
    verify(users).syncUserFromToken("user-1", List.of("provider"), "provider.name");
    server.verify();
  }

  @Test
  void keycloakRegistrationCreatesAccountAssignsDefaultRoleAndStartsSession() {
    RestClient.Builder builder = RestClient.builder();
    MockRestServiceServer server = MockRestServiceServer.bindTo(builder).build();
    AuthUserService users = mock(AuthUserService.class);
    when(users.getAnalyticsUserIdByUserId("created-user")).thenReturn(Optional.of("analytics-created"));
    KeycloakAuthService service = new KeycloakAuthService(properties(), users, builder, new ObjectMapper());
    String payload = Base64.getUrlEncoder().withoutPadding().encodeToString("""
        {"sub":"created-user","resource_access":{"illamhelp-api":{"roles":["both","ignored"]}}}
        """.getBytes(StandardCharsets.UTF_8));
    String token = "header." + payload + ".signature";
    var request = new AuthController.RegisterRequest(
        " New.Member ", "StrongPass#2026", " Anita ", "", " Anita@Example.com ", null, "both",
        LegalPolicyVersions.TERMS, LegalPolicyVersions.PRIVACY_POLICY, "2026-06-14T12:00:00Z", "web");

    server.expect(requestTo("http://localhost:8080/realms/illamhelp/protocol/openid-connect/token"))
        .andExpect(method(HttpMethod.POST))
        .andRespond(withSuccess("{\"access_token\":\"admin-token\"}", MediaType.APPLICATION_JSON));
    server.expect(requestTo("http://localhost:8080/admin/realms/illamhelp/users"))
        .andExpect(method(HttpMethod.POST))
        .andRespond(withCreatedEntity(java.net.URI.create(
            "http://localhost:8080/admin/realms/illamhelp/users/created-user")));
    server.expect(requestTo("http://localhost:8080/realms/illamhelp/protocol/openid-connect/token"))
        .andRespond(withSuccess("""
            {"access_token":"%s","refresh_token":"refresh","expires_in":300,"token_type":"Bearer"}
            """.formatted(token), MediaType.APPLICATION_JSON));

    KeycloakAuthService.AuthSession session = service.register(request);

    assertThat(session.userId()).isEqualTo("created-user");
    assertThat(session.analyticsUserId()).isEqualTo("analytics-created");
    assertThat(session.username()).isEqualTo("new.member");
    assertThat(session.userType()).isEqualTo("both");
    assertThat(session.roles()).isEqualTo(List.of("both"));
    verify(users).syncUserFromToken("created-user", List.of("both"), "new.member");
    server.verify();
  }

  @Test
  void keycloakRegistrationMapsDuplicateAccountToClearConflictMessage() {
    RestClient.Builder builder = RestClient.builder();
    MockRestServiceServer server = MockRestServiceServer.bindTo(builder).build();
    KeycloakAuthService service = new KeycloakAuthService(
        properties(), mock(AuthUserService.class), builder, new ObjectMapper());
    var request = new AuthController.RegisterRequest(
        "member", "StrongPass#2026", "First", "Last", "member@example.com", null, "both",
        LegalPolicyVersions.TERMS, LegalPolicyVersions.PRIVACY_POLICY, "2026-06-14T12:00:00Z", "web");

    server.expect(requestTo("http://localhost:8080/realms/illamhelp/protocol/openid-connect/token"))
        .andExpect(method(HttpMethod.POST))
        .andRespond(withSuccess("{\"access_token\":\"admin-token\"}", MediaType.APPLICATION_JSON));
    server.expect(requestTo("http://localhost:8080/admin/realms/illamhelp/users"))
        .andExpect(method(HttpMethod.POST))
        .andRespond(withStatus(HttpStatus.CONFLICT).body("{\"errorMessage\":\"User exists\"}"));

    assertThatThrownBy(() -> service.register(request))
        .isInstanceOf(ApiException.class)
        .hasMessage("User ID or email is already registered")
        .extracting("status")
        .isEqualTo(HttpStatus.CONFLICT);
    server.verify();
  }

  @Test
  void refreshUsesStoredUsernameAndLogoutEndsKeycloakSession() {
    RestClient.Builder builder = RestClient.builder();
    MockRestServiceServer server = MockRestServiceServer.bindTo(builder).build();
    AuthUserService users = mock(AuthUserService.class);
    when(users.getUsernameByUserId("refreshed-user")).thenReturn(Optional.of("public_name"));
    when(users.getAnalyticsUserIdByUserId("refreshed-user")).thenReturn(Optional.of("analytics-refreshed"));
    KeycloakAuthService service = new KeycloakAuthService(properties(), users, builder, new ObjectMapper());
    String payload = Base64.getUrlEncoder().withoutPadding().encodeToString("""
        {"sub":"refreshed-user","resource_access":{"illamhelp-api":{"roles":["seeker"]}}}
        """.getBytes(StandardCharsets.UTF_8));
    String token = "header." + payload + ".signature";
    server.expect(requestTo("http://localhost:8080/realms/illamhelp/protocol/openid-connect/token"))
        .andRespond(withSuccess("{\"access_token\":\"" + token + "\",\"expires_in\":120}", MediaType.APPLICATION_JSON));
    server.expect(requestTo("http://localhost:8080/realms/illamhelp/protocol/openid-connect/logout"))
        .andExpect(method(HttpMethod.POST))
        .andRespond(withSuccess());

    KeycloakAuthService.AuthSession refreshed = service.refresh("refresh-token", false);
    assertThat(refreshed.username()).isEqualTo("public_name");
    assertThat(refreshed.analyticsUserId()).isEqualTo("analytics-refreshed");
    assertThat(refreshed.userType()).isEqualTo("seeker");
    service.logout("refresh-token", false);

    verify(users).requireActiveSession("refreshed-user", List.of("seeker"));
    server.verify();
  }

  @Test
  void registrationFailsClearlyWhenAdminCredentialsAreUnavailable() {
    AppProperties missingAdminCredentials = new AppProperties(
        "/api", "http://localhost:3000", true, "", false, "secret", 60000, 1, 60000, 2, 30,
        60000, 2, 60000, 2, 60000, 2, 60000, 2, "http://localhost:8181", "http://localhost:8080",
        "illamhelp", "illamhelp-api", "", "", "http://localhost:9000",
        "access", "secret", "us-east-1", "quarantine", "approved", 1, 1, "image/jpeg", "video/mp4",
        true, "http://localhost:9200", "search", "password", "jobs", 750);
    RestClient.Builder builder = mock(RestClient.Builder.class);
    when(builder.build()).thenReturn(mock(RestClient.class));
    KeycloakAuthService service = new KeycloakAuthService(
        missingAdminCredentials, mock(AuthUserService.class), builder, new ObjectMapper());

    assertThatThrownBy(() -> service.register(new AuthController.RegisterRequest(
        "member", "password", "First", null, "m@test.io", null, "both",
        LegalPolicyVersions.TERMS, LegalPolicyVersions.PRIVACY_POLICY, "2026-06-14T12:00:00Z", "web")))
        .isInstanceOf(ApiException.class)
        .hasMessage("Identity service credentials are not configured");
  }

  @Test
  void policyAcceptanceRejectsMissingOrStaleVersions() {
    PolicyAcceptanceService service = new PolicyAcceptanceService(mock(PolicyAcceptanceRepository.class), mock(com.illamhelp.api.audit.AuditService.class));

    assertThatThrownBy(() -> service.validateRegistrationAcceptance(registerRequest(
        "member", "StrongPass#2026", "First", "Last", "member@example.com", "12345678",
        "old", LegalPolicyVersions.PRIVACY_POLICY, "2026-06-14T12:00:00Z", "web")))
        .isInstanceOf(ApiException.class)
        .hasMessage("Accept the current Terms and Conditions to create an account")
        .extracting("status")
        .isEqualTo(HttpStatus.BAD_REQUEST);

    assertThatThrownBy(() -> service.validateRegistrationAcceptance(registerRequest(
        "member", "StrongPass#2026", "First", "Last", "member@example.com", "12345678",
        LegalPolicyVersions.TERMS, LegalPolicyVersions.PRIVACY_POLICY, "not-a-date", "web")))
        .isInstanceOf(ApiException.class)
        .hasMessage("acceptedLegalAt must be a valid ISO timestamp");
  }

  @Test
  void policyAcceptancePersistsTwoRowsAndWritesAuditEvents() {
    PolicyAcceptanceRepository repository = mock(PolicyAcceptanceRepository.class);
    com.illamhelp.api.audit.AuditService audit = mock(com.illamhelp.api.audit.AuditService.class);
    PolicyAcceptanceService service = new PolicyAcceptanceService(repository, audit);
    String userId = UUID.randomUUID().toString();
    var request = registerRequest("member", "StrongPass#2026", "First", "Last", "member@example.com", "12345678");

    service.recordRegistrationAcceptance(userId, request);

    verify(repository, times(2)).save(any(PolicyAcceptanceEntity.class));
    verify(audit).logEvent(userId, userId, "policy_terms_accepted", "registration",
        Map.of("version", LegalPolicyVersions.TERMS, "source", "web"));
    verify(audit).logEvent(userId, userId, "policy_privacy_accepted", "registration",
        Map.of("version", LegalPolicyVersions.PRIVACY_POLICY, "source", "web"));
  }

  @Test
  @SuppressWarnings("unchecked")
  void keycloakRoleSyncReadsOnlyApplicationClientRoles() throws Exception {
    RestClient.Builder builder = mock(RestClient.Builder.class);
    when(builder.build()).thenReturn(mock(RestClient.class));
    ObjectMapper mapper = new ObjectMapper();
    KeycloakAuthService service = new KeycloakAuthService(properties(), mock(AuthUserService.class), builder, mapper);
    Method extract = KeycloakAuthService.class.getDeclaredMethod("extractAppRoles",
        com.fasterxml.jackson.databind.JsonNode.class);
    extract.setAccessible(true);

    List<String> roles = (List<String>) extract.invoke(service, mapper.readTree("""
        {"realm_access":{"roles":["admin"]},"resource_access":{
          "unrelated-client":{"roles":["admin"]},"illamhelp-api":{"roles":["support"]}
        }}
        """));

    assertThat(roles).containsExactly("support");
  }

  private KeycloakAuthService.AuthSession authSession(
      String userId, String username, String userType, List<String> roles, String accessToken) {
    return new KeycloakAuthService.AuthSession(
        userId, username, "analytics-" + userId, username, userType, roles, accessToken, 300L, "refresh", 600L,
        "Bearer", null);
  }

  private AuthController.RegisterRequest registerRequest(
      String username, String password, String firstName, String lastName, String email, String phone) {
    return registerRequest(username, password, firstName, lastName, email, phone,
        LegalPolicyVersions.TERMS, LegalPolicyVersions.PRIVACY_POLICY, "2026-06-14T12:00:00Z", "web");
  }

  private AuthController.RegisterRequest registerRequest(
      String username, String password, String firstName, String lastName, String email, String phone,
      String termsVersion, String privacyVersion, String acceptedAt, String source) {
    return new AuthController.RegisterRequest(
        username, password, firstName, lastName, email, phone, "both", termsVersion, privacyVersion, acceptedAt, source);
  }
}
