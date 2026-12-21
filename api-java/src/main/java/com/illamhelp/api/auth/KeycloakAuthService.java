package com.illamhelp.api.auth;

import com.illamhelp.api.auth.AuthController.RegisterRequest;
import com.illamhelp.api.common.ApiException;
import com.illamhelp.api.config.AppProperties;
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
import org.springframework.web.client.RestClient;

@Service
public class KeycloakAuthService {
  private final AppProperties properties;
  private final AuthUserService authUserService;
  private final RestClient restClient;
  private final ObjectMapper objectMapper;

  public KeycloakAuthService(AppProperties properties, AuthUserService authUserService, RestClient.Builder builder, ObjectMapper objectMapper) {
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
    JsonNode payload = decodePayload(token.get("access_token"));
    String subject = payload.path("sub").asText();
    List<String> roles = normalizeAppRoles(extractAppRoles(payload));
    requireSessionRole(staff, roles);
    String publicUsername = authUserService.signInUsername(subject, roles, payload.path("preferred_username").asText(username));
    return session(token, subject, publicUsername, roles);
  }

  public AuthSession register(RegisterRequest request) {
    String username = request.username().trim().toLowerCase(java.util.Locale.ROOT);
    String provisionalUserId = UUID.randomUUID().toString();
    String serviceToken = identityServiceToken();
    String keycloakUserId = createUser(serviceToken, provisionalUserId, username, request);
    Map<String, Object> token;
    try {
      token = token(Map.of("grant_type", "password", "username", username, "password", request.password()), false);
    } catch (ApiException failedExchange) {
      // The issuer already created the account. A failed grant must not prompt another sign-up.
      throw registrationUnconfirmed();
    }
    if (token == null || token.get("access_token") == null) throw registrationUnconfirmed();
    JsonNode payload = decodePayload(token.get("access_token"));
    String userId = payload.path("sub").asText();
    if (userId.isBlank() || !userId.equals(keycloakUserId)) {
      throw new ApiException(HttpStatus.BAD_GATEWAY, "We couldn’t confirm the new account. Contact support.");
    }
    List<String> roles = normalizeAppRoles(extractAppRoles(payload));
    requireSessionRole(false, roles);
    return session(token, userId, username, roles);
  }

  static ApiException registrationUnconfirmed() {
    return new ApiException(HttpStatus.SERVICE_UNAVAILABLE,
        "We couldn’t confirm setup. Sign in to check your account or contact support.", "REGISTRATION_UNCONFIRMED");
  }

  public AuthSession refresh(String refreshToken, boolean staff) {
    Map<String, Object> token = token(Map.of("grant_type", "refresh_token", "refresh_token", refreshToken), staff);
    JsonNode payload = decodePayload(token.get("access_token"));
    String userId = payload.path("sub").asText();
    List<String> roles = normalizeAppRoles(extractAppRoles(payload));
    requireSessionRole(staff, roles);
    authUserService.requireActiveSession(userId, roles);
    String username = authUserService.getUsernameByUserId(userId).orElse(userId);
    return session(token, userId, username, roles);
  }

  private void requireSessionRole(boolean staffClient, List<String> roles) {
    boolean staffRole = roles.contains("admin") || roles.contains("support");
    if (staffClient != staffRole) {
      throw new ApiException(HttpStatus.FORBIDDEN, "Use your account’s sign-in page.");
    }
  }

  public void logout(String refreshToken, boolean staff) {
    LinkedMultiValueMap<String, String> form = clientCredentials(staff);
    form.add("refresh_token", refreshToken);
    restClient.post()
        .uri(tokenBase() + "/logout")
        .contentType(MediaType.APPLICATION_FORM_URLENCODED)
        .body(form)
        .retrieve()
        .toBodilessEntity();
  }

  private Map<String, Object> token(Map<String, String> values, boolean staff) {
    LinkedMultiValueMap<String, String> form = clientCredentials(staff);
    values.forEach(form::add);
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
      throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "Sign-in service unavailable");
    } catch (RuntimeException exception) {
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
      restClient.delete()
          .uri(properties.keycloakUrl() + "/admin/realms/" + properties.keycloakRealm() + "/users/{id}", userId)
          .header("Authorization", "Bearer " + serviceToken)
          .retrieve()
          .toBodilessEntity();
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

  private String createUser(String serviceToken, String userId, String username, RegisterRequest request) {
    Map<String, Object> passwordCredential = Map.of(
        "type", "password",
        "value", request.password(),
        "temporary", false);
    Map<String, Object> payload = new LinkedHashMap<>();
    payload.put("id", userId);
    payload.put("username", username);
    payload.put("email", request.email().trim().toLowerCase());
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
      if (location == null || location.getPath() == null || !location.getPath().contains("/")) {
        return userId;
      }
      return location.getPath().substring(location.getPath().lastIndexOf('/') + 1);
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
