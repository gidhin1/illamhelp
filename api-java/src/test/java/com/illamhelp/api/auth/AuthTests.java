package com.illamhelp.api.auth;

import static com.illamhelp.api.TestFixtures.jwt;
import static com.illamhelp.api.TestFixtures.properties;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.mockito.ArgumentMatchers.any;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.method;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.content;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.requestTo;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withSuccess;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withCreatedEntity;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withStatus;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withException;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.illamhelp.api.common.ApiException;
import com.illamhelp.api.config.AppProperties;
import java.nio.charset.StandardCharsets;
import java.lang.reflect.Method;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.DisplayName;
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
    MemberOnboarding onboarding = mock(MemberOnboarding.class);
    PolicyAcceptanceService policy = mock(PolicyAcceptanceService.class);
    AuthUserService users = mock(AuthUserService.class);
    when(users.getUsernameByUserId("u1")).thenReturn(Optional.of("member"));
    AuthController controller = new AuthController(auth, onboarding, policy, users, properties());
    var register = registerRequest("member", "password", "First", "Last", "m@test.io", "12345678");
    when(auth.login("u", "p", null)).thenReturn(authSession("u", "member", "both", List.of("both"), "token"));
    when(auth.register(register)).thenReturn("u1");

    assertThat(controller.login(new AuthController.LoginRequest("u", "p", null)).accessToken()).isEqualTo("token");
    assertThat(controller.register(register).code()).isEqualTo("EMAIL_VERIFICATION_REQUIRED");
    verify(auth).sendVerification("u1");
    assertThat(controller.logout(new AuthController.RefreshRequest("refresh", false)).success()).isTrue();
    assertThat(controller.me(jwt("u1")).publicUserId()).isEqualTo("member");
    verify(auth).login("u", "p", null);
    verify(policy).validateRegistrationAcceptance(register);
    verify(onboarding).completeRegistration("u1", register);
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
    var service = new AuthUserService(repository, mock(MemberOnboarding.class));
    assertThatThrownBy(() -> service.requireActiveSession(subject.toString(), List.of("support")))
        .isInstanceOf(ApiException.class);
    verify(repository).activeStaff(subject, "support");
  }

  @Test
  void firstStaffSignInNormalizesThePublicUsername() {
    UserRepository repository = mock(UserRepository.class);
    AuthUserService service = new AuthUserService(repository, mock(MemberOnboarding.class));
    UUID admin = UUID.randomUUID();
    UUID support = UUID.randomUUID();
    String fallback = "member_" + support.toString().replace("-", "").substring(0, 10);
    when(repository.createStaffIfAbsent(admin, "admin", "member.one")).thenReturn(1);
    when(repository.createStaffIfAbsent(support, "support", fallback)).thenReturn(1);
    assertThat(service.signInUsername(admin.toString(), List.of("admin"), " Member.One ", null)).isEqualTo("member.one");
    assertThat(service.signInUsername(support.toString(), List.of("support"), "invalid name!", null)).isEqualTo(fallback);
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

    assertThat(new AuthUserService(repository, mock(MemberOnboarding.class)).getUsernameByUserId(id.toString())).contains("public_member");
  }

  @Test
  void keycloakLoginReportsIdentityServiceOutage() {
    RestClient.Builder builder = mock(RestClient.Builder.class);
    RestClient client = mock(RestClient.class);
    when(builder.build()).thenReturn(client);
    KeycloakAuthService service = new KeycloakAuthService(properties(), mock(AuthUserService.class), builder, new ObjectMapper(), mock(com.illamhelp.api.config.RequestQuotas.class));

    assertThatThrownBy(() -> service.login("bad", "bad", null))
        .isInstanceOf(ApiException.class)
        .hasMessage("Sign-in service unavailable");
  }

  @Test
  void keycloakEmailLoginPreservesPublicUsernameAndUsesOnlyApplicationClientRoles() {
    RestClient.Builder builder = RestClient.builder();
    MockRestServiceServer server = MockRestServiceServer.bindTo(builder).build();
    AuthUserService users = mock(AuthUserService.class);
    when(users.signInUsername("user-1", List.of("provider"), "provider@example.test", "provider@example.test")).thenReturn("provider.name");
    KeycloakAuthService service = new KeycloakAuthService(properties(), users, builder, new ObjectMapper(), mock(com.illamhelp.api.config.RequestQuotas.class));
    String payload = Base64.getUrlEncoder().withoutPadding().encodeToString("""
        {"sub":"user-1","email":"provider@example.test","email_verified":true,"resource_access":{"account":{"roles":["admin"]},"illamhelp-api":{"roles":["provider"]}}}
        """.getBytes(StandardCharsets.UTF_8));
    String token = "header." + payload + ".signature";
    server.expect(requestTo("http://localhost:8080/realms/illamhelp/protocol/openid-connect/token"))
        .andExpect(method(HttpMethod.POST))
        .andRespond(withSuccess("""
            {"access_token":"%s","refresh_token":"refresh","expires_in":300,"refresh_expires_in":600}
            """.formatted(token), MediaType.APPLICATION_JSON));

    KeycloakAuthService.AuthSession session = service.login("provider@example.test", "secret", null);

    assertThat(session.userId()).isEqualTo("user-1");
    assertNoTrackingIdentity(session);
    assertThat(session.publicUserId()).isEqualTo("provider.name");
    assertThat(session.userType()).isEqualTo("provider");
    assertThat(session.roles()).isEqualTo(List.of("provider"));
    verify(users).signInUsername("user-1", List.of("provider"), "provider@example.test", "provider@example.test");
    server.verify();
  }

  @Test
  void registrationCreatesOnlyAnUnverifiedIdentityAndUsesItsOwnMailbox() {
    var builder = RestClient.builder();
    var server = MockRestServiceServer.bindTo(builder).build();
    var service = new KeycloakAuthService(properties(), mock(AuthUserService.class), builder, new ObjectMapper(),
        mock(com.illamhelp.api.config.RequestQuotas.class));
    String subject = UUID.randomUUID().toString();
    String endpoint = "http://localhost:8080/admin/realms/illamhelp/users";
    String token = "http://localhost:8080/realms/illamhelp/protocol/openid-connect/token";
    var grant = withSuccess("{\"access_token\":\"fixture\"}", MediaType.APPLICATION_JSON);
    server.expect(requestTo(token)).andRespond(grant);
    server.expect(requestTo(endpoint)).andExpect(method(HttpMethod.POST))
        .andExpect(content().string(org.hamcrest.Matchers.containsString("\"emailVerified\":false")))
        .andRespond(withCreatedEntity(java.net.URI.create(endpoint + "/" + subject)));
    server.expect(requestTo(token)).andRespond(grant);
    server.expect(requestTo(endpoint + "/" + subject + "/send-verify-email")).andExpect(method(HttpMethod.PUT))
        .andRespond(withStatus(HttpStatus.NO_CONTENT));
    var request = registerRequest("member", "password", "First", null, "m@test.io", null);
    assertThat(service.register(request)).isEqualTo(subject);
    service.sendVerification(subject);
    server.verify();
  }

  @Test
  void unverifiedRotationIsRetiredWithoutPublishingOrSendingEmail() {
    var builder = RestClient.builder();
    var server = MockRestServiceServer.bindTo(builder).build();
    var users = mock(AuthUserService.class);
    var service = new KeycloakAuthService(properties(), users, builder, new ObjectMapper(),
        mock(com.illamhelp.api.config.RequestQuotas.class));
    String base = "http://localhost:8080/realms/illamhelp/protocol/openid-connect/";
    String payload = Base64.getUrlEncoder().withoutPadding().encodeToString("""
        {"sub":"sample","email":"member@example.test","email_verified":false}
        """.getBytes(StandardCharsets.UTF_8));
    server.expect(requestTo(base + "token")).andRespond(withSuccess("""
        {"access_token":"header.%s.signature","refresh_token":"rotated","expires_in":120}
        """.formatted(payload), MediaType.APPLICATION_JSON));
    server.expect(requestTo(base + "logout")).andExpect(content().formDataContains(Map.of("refresh_token", "rotated")))
        .andRespond(withStatus(HttpStatus.NO_CONTENT));
    assertThatThrownBy(() -> service.refresh("previous", false)).isInstanceOf(ApiException.class)
        .extracting("code").isEqualTo("EMAIL_VERIFICATION_REQUIRED");
    verifyNoInteractions(users);
    server.verify();
  }

  @Test
  void failedEmailDeliveryIsRecoverableAndNeverDisclosesTheIssuerResponse() {
    var builder = RestClient.builder();
    var server = MockRestServiceServer.bindTo(builder).build();
    var service = new KeycloakAuthService(properties(), mock(AuthUserService.class), builder, new ObjectMapper(),
        mock(com.illamhelp.api.config.RequestQuotas.class));
    String subject = UUID.randomUUID().toString();
    server.expect(requestTo("http://localhost:8080/realms/illamhelp/protocol/openid-connect/token"))
        .andRespond(withSuccess("{\"access_token\":\"fixture\"}", MediaType.APPLICATION_JSON));
    server.expect(requestTo("http://localhost:8080/admin/realms/illamhelp/users/" + subject + "/send-verify-email"))
        .andRespond(withStatus(HttpStatus.INTERNAL_SERVER_ERROR).body("secret@example.test"));
    assertThatThrownBy(() -> service.sendVerification(subject)).isInstanceOfSatisfying(ApiException.class, error -> {
      assertThat(error.status()).isEqualTo(HttpStatus.SERVICE_UNAVAILABLE);
      assertThat(error.code()).isEqualTo("EMAIL_VERIFICATION_UNAVAILABLE");
      assertThat(error.getMessage()).doesNotContain("secret", subject);
    });
    server.verify();
  }

  @Test
  void registrationRequiresAnAcknowledgedIssuerSubject() {
    for (String path : List.of("", "/missing", "/../other", "/not-a-uuid")) {
      var builder = RestClient.builder();
      var server = MockRestServiceServer.bindTo(builder).build();
      var service = new KeycloakAuthService(properties(), mock(AuthUserService.class), builder, new ObjectMapper(),
          mock(com.illamhelp.api.config.RequestQuotas.class));
      String endpoint = "http://localhost:8080/admin/realms/illamhelp/users";
      server.expect(requestTo("http://localhost:8080/realms/illamhelp/protocol/openid-connect/token"))
          .andRespond(withSuccess("{\"access_token\":\"fixture\"}", MediaType.APPLICATION_JSON));
      server.expect(requestTo(endpoint)).andRespond(path.isEmpty() ? withStatus(HttpStatus.GATEWAY_TIMEOUT)
          : withCreatedEntity(java.net.URI.create(endpoint + path)));
      assertThatThrownBy(() -> service.register(registerRequest("member", "password", "First", null, "m@test.io", null)))
          .isInstanceOf(ApiException.class).extracting("code").isEqualTo("REGISTRATION_UNCONFIRMED");
      server.verify();
    }
  }

  @Test
  void keycloakRegistrationMapsDuplicateAccountToClearConflictMessage() {
    RestClient.Builder builder = RestClient.builder();
    MockRestServiceServer server = MockRestServiceServer.bindTo(builder).build();
    KeycloakAuthService service = new KeycloakAuthService(
        properties(), mock(AuthUserService.class), builder, new ObjectMapper(), mock(com.illamhelp.api.config.RequestQuotas.class));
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
    KeycloakAuthService service = new KeycloakAuthService(properties(), users, builder, new ObjectMapper(), mock(com.illamhelp.api.config.RequestQuotas.class));
    String payload = Base64.getUrlEncoder().withoutPadding().encodeToString("""
        {"sub":"refreshed-user","email":"member@example.test","email_verified":true,"resource_access":{"illamhelp-api":{"roles":["seeker"]}}}
        """.getBytes(StandardCharsets.UTF_8));
    String token = "header." + payload + ".signature";
    server.expect(requestTo("http://localhost:8080/realms/illamhelp/protocol/openid-connect/token"))
        .andRespond(withSuccess("{\"access_token\":\"" + token + "\",\"expires_in\":120,\"refresh_token\":\"rotated\"}", MediaType.APPLICATION_JSON));
    server.expect(requestTo("http://localhost:8080/realms/illamhelp/protocol/openid-connect/logout"))
        .andExpect(method(HttpMethod.POST))
        .andRespond(withSuccess());

    KeycloakAuthService.AuthSession refreshed = service.refresh("refresh-token", false);
    assertThat(refreshed.username()).isEqualTo("public_name");
    assertNoTrackingIdentity(refreshed);
    assertThat(refreshed.userType()).isEqualTo("seeker");
    service.logout(refreshed.refreshToken(), false);

    verify(users).requireActiveSession("refreshed-user", List.of("seeker"));
    server.verify();
  }

  @Test
  void refreshDistinguishesPreExchangeRefusalFromUnknownOrInvalidGrant() {
    var builder = RestClient.builder();
    var issuer = MockRestServiceServer.bindTo(builder).build();
    var users = mock(AuthUserService.class);
    var service = new KeycloakAuthService(properties(), users, builder, new ObjectMapper(), mock(com.illamhelp.api.config.RequestQuotas.class));
    String url = "http://localhost:8080/realms/illamhelp/protocol/openid-connect/token";
    issuer.expect(requestTo(url)).andRespond(withException(new java.net.ConnectException("private endpoint")));
    issuer.expect(requestTo(url)).andRespond(withStatus(HttpStatus.TOO_MANY_REQUESTS));
    issuer.expect(requestTo(url)).andRespond(withStatus(HttpStatus.BAD_REQUEST).body("{\"error\":\"invalid_grant\"}"));
    issuer.expect(requestTo(url)).andRespond(withException(new java.net.SocketTimeoutException("private network")));
    issuer.expect(requestTo(url)).andRespond(withStatus(HttpStatus.BAD_GATEWAY).body("private details"));
    issuer.expect(requestTo(url)).andRespond(withStatus(HttpStatus.NO_CONTENT));
    issuer.expect(requestTo(url)).andRespond(withSuccess("{\"access_token\":\"partial\"}", MediaType.APPLICATION_JSON));

    assertThatThrownBy(() -> service.refresh("old", false)).isInstanceOfSatisfying(ApiException.class, failure -> {
      assertThat(failure.status()).isEqualTo(HttpStatus.SERVICE_UNAVAILABLE);
      assertThat(failure.code()).isEqualTo("SERVICE_BUSY");
    });
    assertThatThrownBy(() -> service.refresh("old", false)).isInstanceOfSatisfying(ApiException.class,
        failure -> assertThat(failure.status()).isEqualTo(HttpStatus.TOO_MANY_REQUESTS));
    assertThatThrownBy(() -> service.refresh("old", false)).isInstanceOfSatisfying(ApiException.class,
        failure -> assertThat(failure.status()).isEqualTo(HttpStatus.UNAUTHORIZED));
    for (int i = 0; i < 4; i++) {
      assertThatThrownBy(() -> service.refresh("old", false)).isInstanceOfSatisfying(ApiException.class, failure -> {
        assertThat(failure.status()).isEqualTo(HttpStatus.SERVICE_UNAVAILABLE);
        assertThat(failure.code()).isEqualTo("REFRESH_UNCONFIRMED");
        assertThat(failure.getMessage()).doesNotContain("private", "partial");
      });
    }
    verifyNoInteractions(users);
    issuer.verify();
  }

  @Test
  @DisplayName("TC-SES-002-B Fresh MFA after issuer role withdrawal denies access and retires the new grant")
  void freshStaffLoginWithoutIssuerRoleGivesGuidanceAndRetiresTheGrant() {
    String base = "http://localhost:8080/realms/illamhelp/protocol/openid-connect/";
    var builder = RestClient.builder();
    var issuer = MockRestServiceServer.bindTo(builder).build();
    var users = mock(AuthUserService.class);
    var service = new KeycloakAuthService(properties(), users, builder, new ObjectMapper(), mock(com.illamhelp.api.config.RequestQuotas.class));
    var payload = Base64.getUrlEncoder().withoutPadding().encodeToString(
        "{\"sub\":\"operator\"}".getBytes(StandardCharsets.UTF_8));
    issuer.expect(requestTo(base + "token")).andExpect(content().formDataContains(
        Map.of("client_id", MemberOnboarding.STAFF_CLIENT, "otp", "123456")))
        .andRespond(withSuccess("""
            {"access_token":"header.%s.signature","refresh_token":"refused","expires_in":120}
            """.formatted(payload), MediaType.APPLICATION_JSON));
    issuer.expect(requestTo(base + "logout")).andExpect(content().formDataContains(
        Map.of("refresh_token", "refused", "client_id", MemberOnboarding.STAFF_CLIENT)))
        .andRespond(withStatus(HttpStatus.NO_CONTENT));
    assertThatThrownBy(() -> service.login("staff", "secret", "123456"))
        .isInstanceOfSatisfying(ApiException.class, failure -> {
          assertThat(failure.status()).isEqualTo(HttpStatus.FORBIDDEN);
          assertThat(failure.code()).isEqualTo("STAFF_ACCESS_UNAVAILABLE");
        });
    verifyNoInteractions(users);
    issuer.verify();
  }

  @Test
  void unverifiedStaffNeverReceiveCredentialsOrTriggerMemberEmail() {
    for (boolean renewal : List.of(false, true)) {
      var builder = RestClient.builder();
      var issuer = MockRestServiceServer.bindTo(builder).build();
      var users = mock(AuthUserService.class);
      var service = new KeycloakAuthService(properties(), users, builder, new ObjectMapper(),
          mock(com.illamhelp.api.config.RequestQuotas.class));
      String base = "http://localhost:8080/realms/illamhelp/protocol/openid-connect/";
      var payload = Base64.getUrlEncoder().withoutPadding().encodeToString("""
          {"sub":"operator","email":"staff@example.test","email_verified":false,"resource_access":{"illamhelp-api":{"roles":["admin"]}}}
          """.getBytes(StandardCharsets.UTF_8));
      issuer.expect(requestTo(base + "token")).andRespond(withSuccess("""
          {"access_token":"header.%s.signature","refresh_token":"denied","expires_in":120}
          """.formatted(payload), MediaType.APPLICATION_JSON));
      issuer.expect(requestTo(base + "logout")).andRespond(withStatus(HttpStatus.NO_CONTENT));
      assertThatThrownBy(() -> {
        if (renewal) service.refresh("previous", true);
        else service.login("staff", "secret", "123456");
      }).isInstanceOf(ApiException.class).extracting("code").isEqualTo("STAFF_ACCESS_UNAVAILABLE");
      verifyNoInteractions(users);
      issuer.verify();
    }
  }

  @Test
  void failedStaffLoginRetiresOnlyTheNewGrantAndPreservesDenial() {
    String base = "http://localhost:8080/realms/illamhelp/protocol/openid-connect/";
    for (var response : List.of(HttpStatus.NO_CONTENT, HttpStatus.SERVICE_UNAVAILABLE)) {
      var builder = RestClient.builder();
      var issuer = MockRestServiceServer.bindTo(builder).build();
      var users = mock(AuthUserService.class);
      var service = new KeycloakAuthService(properties(), users, builder, new ObjectMapper(), mock(com.illamhelp.api.config.RequestQuotas.class));
      var payload = Base64.getUrlEncoder().withoutPadding().encodeToString("""
          {"sub":"operator","email":"staff@example.test","email_verified":true,"resource_access":{"illamhelp-api":{"roles":["admin"]}}}
          """.getBytes(StandardCharsets.UTF_8));
      issuer.expect(requestTo(base + "token")).andExpect(content().formDataContains(
          Map.of("client_id", MemberOnboarding.STAFF_CLIENT, "otp", "123456")))
          .andRespond(withSuccess("""
              {"access_token":"header.%s.signature","refresh_token":"new-login","expires_in":120}
              """.formatted(payload), MediaType.APPLICATION_JSON));
      issuer.expect(requestTo(base + "logout")).andExpect(content().formDataContains(
          Map.of("refresh_token", "new-login", "client_id", MemberOnboarding.STAFF_CLIENT)))
          .andRespond(withStatus(response));
      var denial = new ApiException(HttpStatus.FORBIDDEN, "Staff access changed");
      when(users.signInUsername("operator", List.of("admin"), "staff", "staff@example.test")).thenThrow(denial);
      assertThatThrownBy(() -> service.login("staff", "secret", "123456")).isSameAs(denial);
      issuer.verify();
    }
  }

  @Test
  void failedEligibilityAfterRotationRetiresOnlyTheNewGrantAndPreservesDenial() {
    String url = "http://localhost:8080/realms/illamhelp/protocol/openid-connect/";
    for (boolean revoked : new boolean[]{true, false}) {
      var builder = RestClient.builder();
      var issuer = MockRestServiceServer.bindTo(builder).build();
      var users = mock(AuthUserService.class);
      var service = new KeycloakAuthService(properties(), users, builder, new ObjectMapper(), mock(com.illamhelp.api.config.RequestQuotas.class));
      String subject = UUID.randomUUID().toString();
      String payload = Base64.getUrlEncoder().withoutPadding().encodeToString(
          ("{\"email\":\"member@example.test\",\"email_verified\":true,\"sub\":\"" + subject + "\"}").getBytes(StandardCharsets.UTF_8));
      issuer.expect(requestTo(url + "token")).andRespond(withSuccess("""
          {"access_token":"header.%s.signature","refresh_token":"replacement","expires_in":120}
          """.formatted(payload), MediaType.APPLICATION_JSON));
      issuer.expect(requestTo(url + "logout")).andExpect(content().formDataContains(
          Map.of("refresh_token", "replacement", "client_id", "illamhelp-api")))
          .andRespond(withStatus(revoked ? HttpStatus.BAD_GATEWAY : HttpStatus.NO_CONTENT));
      doThrow(revoked ? new ApiException(HttpStatus.FORBIDDEN, "Access revoked")
          : new org.springframework.dao.DataAccessResourceFailureException("private detail"))
          .when(users).requireActiveSession(subject, List.of("both"));
      assertThatThrownBy(() -> service.refresh("previous", false)).isInstanceOfSatisfying(ApiException.class, failure -> {
        assertThat(failure.status()).isEqualTo(revoked ? HttpStatus.FORBIDDEN : HttpStatus.SERVICE_UNAVAILABLE);
        if (!revoked) assertThat(failure.code()).isEqualTo("REFRESH_UNCONFIRMED");
        assertThat(failure.getMessage()).doesNotContain("private", "replacement");
      });
      issuer.verify();
    }
  }

  @Test
  void identityErasureWaitsForCompletionAndCanRecoverAfterALostAcknowledgement() {
    var builder = RestClient.builder();
    var issuer = MockRestServiceServer.bindTo(builder).build();
    var service = new KeycloakAuthService(properties(), mock(AuthUserService.class), builder, new ObjectMapper(), mock(com.illamhelp.api.config.RequestQuotas.class));
    var subject = UUID.randomUUID();
    for (var status : List.of(HttpStatus.ACCEPTED, HttpStatus.FOUND, HttpStatus.NO_CONTENT, HttpStatus.NOT_FOUND)) {
      issuer.expect(requestTo("http://localhost:8080/realms/illamhelp/protocol/openid-connect/token"))
          .andRespond(withSuccess("{\"access_token\":\"service\"}", MediaType.APPLICATION_JSON));
      issuer.expect(requestTo("http://localhost:8080/admin/realms/illamhelp/users/" + subject))
          .andExpect(method(HttpMethod.DELETE)).andRespond(withStatus(status));
    }
    for (int i = 0; i < 2; i++) {
      assertThatThrownBy(() -> service.deleteIdentity(subject)).isInstanceOfSatisfying(ApiException.class,
          failure -> assertThat(failure.status()).isEqualTo(HttpStatus.SERVICE_UNAVAILABLE));
    }
    service.deleteIdentity(subject);
    service.deleteIdentity(subject);
    issuer.verify();
  }

  @Test
  void staffLogoutDoesNotReportSuccessWhenIssuerDidNotConfirmIt() {
    var builder = RestClient.builder();
    var issuer = MockRestServiceServer.bindTo(builder).build();
    var service = new KeycloakAuthService(properties(), mock(AuthUserService.class), builder, new ObjectMapper(), mock(com.illamhelp.api.config.RequestQuotas.class));
    issuer.expect(requestTo("http://localhost:8080/realms/illamhelp/protocol/openid-connect/logout"))
        .andExpect(content().formDataContains(Map.of("client_id", MemberOnboarding.STAFF_CLIENT)))
        .andRespond(withStatus(HttpStatus.SERVICE_UNAVAILABLE).body("private data"));
    assertThatThrownBy(() -> service.logout("previous", true)).isInstanceOfSatisfying(ApiException.class, failure -> {
      assertThat(failure.status()).isEqualTo(HttpStatus.SERVICE_UNAVAILABLE);
      assertThat(failure.code()).isEqualTo("LOGOUT_UNCONFIRMED");
      assertThat(failure.getMessage()).doesNotContain("private", "previous");
    });
    issuer.verify();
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
        missingAdminCredentials, mock(AuthUserService.class), builder, new ObjectMapper(), mock(com.illamhelp.api.config.RequestQuotas.class));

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
    KeycloakAuthService service = new KeycloakAuthService(properties(), mock(AuthUserService.class), builder, mapper, mock(com.illamhelp.api.config.RequestQuotas.class));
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

  private static void assertNoTrackingIdentity(KeycloakAuthService.AuthSession session) {
    var serialized = new tools.jackson.databind.json.JsonMapper().valueToTree(session);
    assertThat(serialized.has("userId")).isTrue();
    assertThat(serialized.has("analyticsUserId")).isFalse();
  }

  private KeycloakAuthService.AuthSession authSession(
      String userId, String username, String userType, List<String> roles, String accessToken) {
    return new KeycloakAuthService.AuthSession(
        userId, username, username, userType, roles, accessToken, 300L, "refresh", 600L,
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
