package com.illamhelp.api.auth;

import com.illamhelp.api.auth.AuthController.RegisterRequest;
import com.illamhelp.api.common.ApiException;
import com.illamhelp.api.common.CurrentUser;
import com.illamhelp.api.config.AppProperties;
import com.illamhelp.api.config.RequestQuotas;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.net.URI;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Service;
import org.springframework.util.LinkedMultiValueMap;
import org.springframework.web.client.HttpClientErrorException;
import org.springframework.web.client.ResourceAccessException;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientException;

@Service
public class KeycloakAuthService {
  private final AppProperties properties;
  private final AuthUserService authUserService;
  private final RestClient restClient;
  private final ObjectMapper objectMapper;
  private final RequestQuotas quotas;

  public KeycloakAuthService(AppProperties properties, AuthUserService authUserService, RestClient.Builder builder, ObjectMapper objectMapper, RequestQuotas quotas) {
    this.quotas = quotas;
    this.properties = properties;
    this.authUserService = authUserService;
    this.restClient = builder.build();
    this.objectMapper = objectMapper;
  }

  public AuthSession login(String username, String password, String otp) {
    boolean staff = otp != null;
    Map<String, String> fields = new java.util.HashMap<>(Map.of("grant_type", "password", "username", username, "password", password));
    if (staff) fields.put("otp", otp);
    Map<String, Object> token = token(fields, staff);
    if (token == null) throw new ApiException(HttpStatus.BAD_GATEWAY, "Sign-in service unavailable");
    try {
      JsonNode payload = decodePayload(token.get("access_token"));
      String subject = payload.path("sub").asText();
      List<String> roles = normalizeAppRoles(extractAppRoles(payload));
      requireSessionRole(staff, roles);
      String email = verifiedEmail(payload, staff, true);
      String publicUsername = authUserService.signInUsername(subject, roles, payload.path("preferred_username").asText(username), email);
      return session(token, subject, publicUsername, roles);
    } catch (RuntimeException failure) {
      if (token.get("refresh_token") instanceof String grant && !grant.isBlank()) {
        retireRejectedGrant(grant, staff);
      }
      throw failure;
    }
  }

  public String register(RegisterRequest request) {
    // Creating an identity is not authentication. Never mint a grant during signup.
    return createUser(identityServiceToken(), request.username().trim().toLowerCase(java.util.Locale.ROOT), request);
  }

  private String verifiedEmail(JsonNode claims, boolean staff, boolean resend) {
    String address = claims.path("email").textValue();
    JsonNode verified = claims.path("email_verified");
    try {
      return MemberOnboarding.requireVerifiedEmail(address, verified.isBoolean() ? verified.booleanValue() : null);
    } catch (ApiException denied) {
      if (staff) throw AuthUserService.staffAccessUnavailable();
      // Only a successful password exchange for an unverified mailbox may resend.
      if (resend && "EMAIL_VERIFICATION_REQUIRED".equals(denied.code())) {
        String subject = claims.path("sub").asText();
        authUserService.requireVerificationSubject(subject);
        sendVerification(subject);
      }
      throw denied;
    }
  }

  public void sendVerification(String subject) {
    quotas.requireVerificationMail(subject);
    try {
      var response = restClient.put()
          .uri(properties.keycloakUrl() + "/admin/realms/" + properties.keycloakRealm()
              + "/users/{id}/send-verify-email", UUID.fromString(subject))
          .header("Authorization", "Bearer " + identityServiceToken())
          .retrieve().toBodilessEntity();
      if (response.getStatusCode() == HttpStatus.NO_CONTENT) return;
    } catch (RestClientException | ApiException | IllegalArgumentException unavailable) {
      // Never return provider diagnostics, the address or a verification link.
    }
    throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE,
        "We couldn’t send the verification email. Sign in again to retry.", "EMAIL_VERIFICATION_UNAVAILABLE");
  }

  static ApiException registrationUnconfirmed() {
    return new ApiException(HttpStatus.SERVICE_UNAVAILABLE,
        "We couldn’t confirm setup. Sign in to check your account or contact support.", "REGISTRATION_UNCONFIRMED");
  }

  public AuthSession refresh(String refreshToken, boolean staff) {
    Map<String, Object> token = token(Map.of("grant_type", "refresh_token", "refresh_token", refreshToken), staff);
    if (token == null || !(token.get("refresh_token") instanceof String next) || next.isBlank()) {
      throw refreshUnconfirmed();
    }
    // Rotation has already happened. A later database failure must never look
    // like admission control refusing a request before its first exchange.
    try {
      JsonNode payload = decodePayload(token.get("access_token"));
      String userId = payload.path("sub").asText();
      Long lifetime = tokenLong(token, "expires_in");
      if (userId.isBlank() || lifetime == null || lifetime <= 0) throw refreshUnconfirmed();
      List<String> roles = normalizeAppRoles(extractAppRoles(payload));
      requireSessionRole(staff, roles);
      verifiedEmail(payload, staff, false);
      authUserService.requireActiveSession(userId, roles);
      String username = authUserService.getUsernameByUserId(userId).orElseThrow(KeycloakAuthService::refreshUnconfirmed);
      return session(token, userId, username, roles);
    } catch (RuntimeException failure) {
      retireRejectedGrant(next, staff);
      if (failure instanceof ApiException denied && denied.status().is4xxClientError()) throw denied;
      throw refreshUnconfirmed();
    }
  }

  private void retireRejectedGrant(String refreshToken, boolean staff) {
    // Retire only the refused grant's issuer session. An outage must not
    // replace the original denial or expose the credential.
    try {
      logout(refreshToken, staff);
    } catch (ApiException unconfirmed) {
      // Best effort. Never log or persist the credential.
    }
  }

  private static ApiException refreshUnconfirmed() {
    return new ApiException(HttpStatus.SERVICE_UNAVAILABLE,
        "We couldn’t renew your session. Sign in again.", "REFRESH_UNCONFIRMED");
  }

  private void requireSessionRole(boolean staffClient, List<String> roles) {
    boolean staffRole = CurrentUser.staffRole(roles) != null;
    if (staffClient && !staffRole) throw AuthUserService.staffAccessUnavailable();
    if (!staffClient && staffRole) {
      throw new ApiException(HttpStatus.FORBIDDEN, "Use your account’s sign-in page.");
    }
  }

  public void logout(String refreshToken, boolean staff) {
    LinkedMultiValueMap<String, String> form = clientCredentials(staff);
    form.add("refresh_token", refreshToken);
    try {
      var response = restClient.post()
          .uri(tokenBase() + "/logout")
          .contentType(MediaType.APPLICATION_FORM_URLENCODED)
          .body(form)
          .retrieve()
          .toBodilessEntity();
      if (response.getStatusCode() == HttpStatus.NO_CONTENT || response.getStatusCode() == HttpStatus.OK) return;
    } catch (RestClientException unavailable) {
      // Do not expose provider diagnostics or claim a remote revocation.
    }
    throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE,
        "We couldn’t confirm sign-out with the sign-in service.", "LOGOUT_UNCONFIRMED");
  }

  private Map<String, Object> token(Map<String, String> values, boolean staff) {
    LinkedMultiValueMap<String, String> form = clientCredentials(staff);
    values.forEach(form::add);
    boolean renewing = values.containsKey("refresh_token");
    try {
      return restClient.post()
          .uri(tokenBase() + "/token")
          .contentType(MediaType.APPLICATION_FORM_URLENCODED)
          .body(form)
          .retrieve()
          .body(Map.class);
    } catch (HttpClientErrorException exception) {
      if (exception.getStatusCode().value() == 400 || exception.getStatusCode().value() == 401) {
        throw new ApiException(HttpStatus.UNAUTHORIZED, "Invalid credentials");
      }
      if (renewing && exception.getStatusCode().value() == 429) {
        throw new ApiException(HttpStatus.TOO_MANY_REQUESTS, "Try again shortly.", "RATE_LIMITED");
      }
      if (renewing) throw refreshUnconfirmed();
      throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "Sign-in service unavailable");
    } catch (RuntimeException exception) {
      if (renewing) {
        if (exception instanceof ResourceAccessException network &&
            (network.getMostSpecificCause() instanceof java.net.ConnectException ||
             network.getMostSpecificCause() instanceof java.net.UnknownHostException ||
             network.getMostSpecificCause() instanceof java.net.NoRouteToHostException)) {
          throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "Sign-in service unavailable", "SERVICE_BUSY");
        }
        throw refreshUnconfirmed();
      }
      throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "Sign-in service unavailable");
    }
  }

  public Instant sessionStartedAt(UUID userId, String sessionId) {
    if (sessionId == null || sessionId.isBlank()) return null;
    try {
      List<?> sessions = restClient.get()
          .uri(properties.keycloakUrl() + "/admin/realms/" + properties.keycloakRealm() + "/users/{id}/sessions", userId)
          .header("Authorization", "Bearer " + identityServiceToken())
          .retrieve()
          .body(List.class);
      if (sessions != null) {
        for (Object entry : sessions) {
          if (entry instanceof Map<?, ?> session && sessionId.equals(session.get("id"))
              && session.get("start") instanceof Number start) {
            return Instant.ofEpochMilli(start.longValue());
          }
        }
      }
      return null;
    } catch (HttpClientErrorException.NotFound expiredIdentity) {
      return null;
    } catch (RuntimeException unavailable) {
      throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "Couldn’t verify your sign-in. Try again in a moment.");
    }
  }

  public void deleteIdentity(UUID userId) {
    String serviceToken = identityServiceToken();
    try {
      var response = restClient.delete()
          .uri(properties.keycloakUrl() + "/admin/realms/" + properties.keycloakRealm() + "/users/{id}", userId)
          .header("Authorization", "Bearer " + serviceToken)
          .retrieve()
          .toBodilessEntity();
      if (response.getStatusCode() != HttpStatus.NO_CONTENT) {
        throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "Identity deletion is not confirmed.");
      }
    } catch (org.springframework.web.client.HttpClientErrorException.NotFound alreadyDeleted) {
      // The queue can retry after Keycloak deletes the identity and revokes its sessions.
    }
  }

  private String identityServiceToken() {
    if (properties.keycloakServiceSecret() == null || properties.keycloakServiceSecret().isBlank()) {
      throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "Identity service credentials are not configured");
    }
    LinkedMultiValueMap<String, String> form = new LinkedMultiValueMap<>();
    form.add("grant_type", "client_credentials");
    form.add("client_id", "illamhelp-identity-service");
    form.add("client_secret", properties.keycloakServiceSecret());
    try {
      Map<String, Object> response = restClient.post()
          .uri(properties.keycloakUrl() + "/realms/" + properties.keycloakRealm() + "/protocol/openid-connect/token")
          .contentType(MediaType.APPLICATION_FORM_URLENCODED)
          .body(form)
          .retrieve()
          .body(Map.class);
      Object accessToken = response == null ? null : response.get("access_token");
      if (accessToken == null) {
        throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "Identity service is unavailable");
      }
      return String.valueOf(accessToken);
    } catch (RuntimeException exception) {
      throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "Identity service is unavailable");
    }
  }

  private String createUser(String serviceToken, String username, RegisterRequest request) {
    Map<String, Object> passwordCredential = Map.of(
        "type", "password",
        "value", request.password(),
        "temporary", false);
    Map<String, Object> payload = new LinkedHashMap<>();
    payload.put("username", username);
    payload.put("email", request.email().trim().toLowerCase(java.util.Locale.ROOT));
    payload.put("firstName", request.firstName().trim());
    payload.put("lastName", request.lastName() == null || request.lastName().isBlank()
        ? request.firstName().trim()
        : request.lastName().trim());
    payload.put("enabled", true);
    payload.put("emailVerified", false);
    payload.put("credentials", List.of(passwordCredential));

    try {
      URI location = restClient.post()
          .uri(properties.keycloakUrl() + "/admin/realms/" + properties.keycloakRealm() + "/users")
          .header("Authorization", "Bearer " + serviceToken)
          .contentType(MediaType.APPLICATION_JSON)
          .body(payload)
          .retrieve()
          .toBodilessEntity()
          .getHeaders()
          .getLocation();
      if (location == null || location.getRawPath() == null) throw registrationUnconfirmed();
      String path = location.getRawPath();
      String id = path.substring(path.lastIndexOf('/') + 1);
      if (!path.endsWith("/admin/realms/" + properties.keycloakRealm() + "/users/" + id)
          || !id.matches("[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}")) throw registrationUnconfirmed();
      return id;
    } catch (HttpClientErrorException exception) {
      if (exception.getStatusCode() == HttpStatus.CONFLICT) {
        throw new ApiException(HttpStatus.CONFLICT, "User ID or email is already registered");
      }
      throw new ApiException(HttpStatus.BAD_GATEWAY, "Identity provider rejected the registration details");
    } catch (RuntimeException exception) {
      // A timeout or server error can follow a successful write at the issuer.
      throw registrationUnconfirmed();
    }
  }

  private LinkedMultiValueMap<String, String> clientCredentials(boolean staff) {
    LinkedMultiValueMap<String, String> form = new LinkedMultiValueMap<>();
    form.add("client_id", staff ? MemberOnboarding.STAFF_CLIENT : properties.keycloakClientId());
    if (!staff && properties.keycloakClientSecret() != null && !properties.keycloakClientSecret().isBlank()) {
      form.add("client_secret", properties.keycloakClientSecret());
    }
    return form;
  }

  private String tokenBase() {
    return properties.keycloakUrl() + "/realms/" + properties.keycloakRealm() + "/protocol/openid-connect";
  }

  private AuthSession session(Map<String, Object> token, String userId, String username, List<String> roles) {
    return new AuthSession(
        userId,
        username,
        username,
        userTypeFromRoles(roles),
        roles,
        tokenString(token, "access_token"),
        tokenLong(token, "expires_in"),
        tokenString(token, "refresh_token"),
        tokenLong(token, "refresh_expires_in"),
        tokenStringOrDefault(token, "token_type", "Bearer"),
        tokenString(token, "scope"));
  }

  private String tokenString(Map<String, Object> token, String key) {
    Object value = token.get(key);
    return value == null ? null : String.valueOf(value);
  }

  private Long tokenLong(Map<String, Object> token, String key) {
    Object value = token.get(key);
    if (value instanceof Number number) {
      return number.longValue();
    }
    if (value == null) {
      return null;
    }
    try {
      return Long.parseLong(String.valueOf(value));
    } catch (NumberFormatException exception) {
      return null;
    }
  }

  private String tokenStringOrDefault(Map<String, Object> token, String key, String fallback) {
    String value = tokenString(token, key);
    return value == null ? fallback : value;
  }

  private JsonNode decodePayload(Object token) {
    if (!(token instanceof String accessToken)) {
      return objectMapper.createObjectNode();
    }
    String[] parts = accessToken.split("\\.");
    if (parts.length < 2) {
      return objectMapper.createObjectNode();
    }
    try {
      return objectMapper.readTree(Base64.getUrlDecoder().decode(parts[1]));
    } catch (RuntimeException exception) {
      return objectMapper.createObjectNode();
    } catch (Exception exception) {
      return objectMapper.createObjectNode();
    }
  }

  private List<String> extractAppRoles(JsonNode payload) {
    List<String> roles = new ArrayList<>();
    payload.path("resource_access").path(properties.keycloakClientId()).path("roles")
        .forEach(role -> roles.add(role.asText()));
    return roles;
  }

  private List<String> normalizeAppRoles(List<String> roles) {
    List<String> normalized = new ArrayList<>();
    for (String role : roles) {
      String mapped = switch (role) {
        case "admin", "support", "seeker", "provider", "both" -> role;
        default -> null;
      };
      if (mapped != null && !normalized.contains(mapped)) {
        normalized.add(mapped);
      }
    }
    if (normalized.isEmpty()) {
      normalized.add("both");
    }
    return normalized;
  }

  private String userTypeFromRoles(List<String> roles) {
    if (roles.contains("provider") && !roles.contains("seeker")) {
      return "provider";
    }
    if (roles.contains("seeker") && !roles.contains("provider")) {
      return "seeker";
    }
    return "both";
  }

  public record AuthSession(String userId, String publicUserId, String username, String userType,
      List<String> roles, String accessToken, Long expiresIn, String refreshToken, Long refreshExpiresIn,
      String tokenType, String scope) {
  }
}
