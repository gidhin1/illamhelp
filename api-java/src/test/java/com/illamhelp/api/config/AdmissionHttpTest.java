package com.illamhelp.api.config;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;

import com.illamhelp.api.MemberHttpContract;
import com.illamhelp.api.auth.MemberOnboarding;
import com.illamhelp.api.media.MediaService;
import com.illamhelp.api.proto.media.CompleteUploadRequest;
import com.illamhelp.api.proto.media.CreateUploadTicketRequest;
import com.illamhelp.api.proto.media.ListMyMediaRequest;
import com.illamhelp.api.proto.media.MediaKind;
import com.illamhelp.api.proto.media.MediaPurpose;
import com.illamhelp.api.proto.media.MediaServiceGrpc;
import com.illamhelp.api.proto.media.RequestMediaReviewRequest;
import io.grpc.Channel;
import io.grpc.ManagedChannelBuilder;
import io.grpc.Metadata;
import io.grpc.Status;
import io.grpc.StatusRuntimeException;
import io.grpc.stub.MetadataUtils;
import io.micrometer.core.instrument.MeterRegistry;
import java.io.ByteArrayInputStream;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.TimeUnit;
import java.util.function.Consumer;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.grpc.server.lifecycle.GrpcServerLifecycle;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;

@EnabledIfEnvironmentVariable(named = "PEOPLE_TEST_DB_PORT", matches = "[0-9]+")
class AdmissionHttpTest extends MemberHttpContract {
  private static final String WEB = "illamhelp-member-web";
  private static final String IOS = "illamhelp-member-ios";
  private static final String ANDROID = "illamhelp-member-android";
  private static final int JSON_LIMIT = 256 * 1024;
  private static final String REJECTED = "illamhelp.admission.rejected";
  @Autowired RequestCapacity capacity;
  @Autowired MeterRegistry metrics;
  @Autowired JwtDecoder decoder;
  @Autowired AppProperties properties;
  @Autowired GrpcServerLifecycle grpc;
  @MockitoSpyBean com.illamhelp.api.media.GrpcMediaService media;
  @MockitoSpyBean MediaService mediaActions;
  @LocalServerPort int port;
  private final HttpClient http = HttpClient.newHttpClient();

  @DynamicPropertySource static void settings(DynamicPropertyRegistry props) {
    props.add("spring.datasource.hikari.maximum-pool-size", () -> 6);
    props.add("spring.grpc.server.enabled", () -> true);
    props.add("spring.grpc.server.address", () -> "127.0.0.1:0");
    props.add("illamhelp.media-write-rate-limit-max", () -> 2);
    props.add("illamhelp.media-write-rate-limit-window-ms", () -> 60_000);
    props.add("illamhelp.search-rate-limit-max", () -> 2);
    props.add("illamhelp.search-rate-limit-window-ms", () -> 60_000);
    props.add("illamhelp.consent-write-rate-limit-max", () -> 1);
    props.add("illamhelp.consent-write-rate-limit-window-ms", () -> 60_250);
    props.add("illamhelp.redis-rate-limit-enabled", () -> System.getenv("REDIS_URL") != null);
  }

  // Record the TC-OPS-008-A staff metrics variant separately in the private run.
  @DisplayName("TC-INT-004-B Preserve independent capacity and measure refusals by lane and transport")
  @Test void admissionAcrossTransportsPreservesDecisionsRecoveryAndProbes() throws Exception {
    var channel = ManagedChannelBuilder.forAddress("127.0.0.1", grpc.getPort()).usePlaintext().build();
    UUID id = UUID.randomUUID();
    try {
      member(id, "slots_" + id.toString().substring(0, 8), "Owner");
      identity(id, WEB);
      var created = send(WEB, "/jobs", """
          {"category":"plumbing","title":"Fix a pipe","description":"Repair the pipe","locationText":"Pune","visibility":"public"}
          """);
      assertThat(created.statusCode()).isEqualTo(201);
      String job = json.readTree(created.body()).get("id").asText();
      var metadata = new Metadata();
      metadata.put(Metadata.Key.of("authorization", Metadata.ASCII_STRING_MARSHALLER), "Bearer " + WEB);
      var stub = MediaServiceGrpc.newBlockingStub(channel).withInterceptors(MetadataUtils.newAttachHeadersInterceptor(metadata));
      // Counters are cumulative within a process and first appear on rejection.
      double general = refusals("GENERAL", "http");
      double rpc = refusals("GENERAL", "grpc");
      double apply = refusals("APPLY", "http");
      assertThat(capacity.acquire(RequestCapacity.Lane.GENERAL, "test")).isTrue();
      assertThat(capacity.acquire(RequestCapacity.Lane.APPLY, "test")).isTrue();
      try {
        assertRejection(get(WEB, "/jobs/discover"), 503, "SERVICE_BUSY", "1");
        assertThatThrownBy(() -> stub.withDeadlineAfter(4, TimeUnit.SECONDS)
            .createUploadTicket(CreateUploadTicketRequest.getDefaultInstance()))
            .isInstanceOfSatisfying(StatusRuntimeException.class, e ->
                assertThat(e.getStatus().getCode()).isEqualTo(Status.Code.RESOURCE_EXHAUSTED));
        assertThat(post(WEB, "/jobs/" + job + "/booking/cancel").statusCode()).isEqualTo(201);
        assertRejection(post(WEB, "/jobs/" + job + "/apply"), 503, "SERVICE_BUSY", "1");
        assertThat(get(WEB,"/health/live").statusCode()).isEqualTo(200);
        assertThat(post(WEB, "/auth/refresh").statusCode()).isEqualTo(400);
        assertThat(post(WEB, "/auth/logout").statusCode()).isEqualTo(400);
      } finally {
        capacity.release(RequestCapacity.Lane.GENERAL);
        capacity.release(RequestCapacity.Lane.APPLY);
      }
      var oversized = CreateUploadTicketRequest.newBuilder().setOriginalFileName("x".repeat(HttpAdmissionFilter.MAX_BYTES)).build();
      assertThatThrownBy(() -> stub.withDeadlineAfter(4, TimeUnit.SECONDS).createUploadTicket(oversized))
          .isInstanceOfSatisfying(StatusRuntimeException.class, e -> assertThat(e.getStatus().getCode())
              .isIn(Status.Code.RESOURCE_EXHAUSTED, Status.Code.CANCELLED, Status.Code.INTERNAL));
      org.mockito.Mockito.verify(media, org.mockito.Mockito.never()).createUploadTicket(
          org.mockito.ArgumentMatchers.any(), org.mockito.ArgumentMatchers.any());
      assertThat(get(WEB, "/jobs/discover").statusCode()).isEqualTo(200);
      checkRefusalMetrics(id, job, general + 1, rpc + 1, apply + 1);
    } finally {
      channel.shutdownNow().awaitTermination(5, TimeUnit.SECONDS);
      database.update("DELETE FROM jobs WHERE seeker_user_id=?", id);
      database.update("DELETE FROM users WHERE id=?", id);
    }
  }

  private double refusals(String lane, String transport) {
    var counter = metrics.find(REJECTED).tags("lane", lane, "transport", transport).counter();
    return counter == null ? 0 : counter.count();
  }

  private void checkRefusalMetrics(UUID owner, String job, double general, double rpc, double apply) throws Exception {
    UUID staff = UUID.randomUUID();
    String client = properties.keycloakClientId();
    String token = "admission-operator";
    var jwt = Jwt.withTokenValue(token).header("alg", "test").subject(staff.toString())
        .claim("email", "verified@example.test").claim("email_verified", true)
        .claim("typ", "Bearer").claim("azp", MemberOnboarding.STAFF_CLIENT).audience(List.of(client))
        .claim("resource_access", Map.of(client, Map.of("roles", List.of("support")))).build();
    org.mockito.Mockito.when(decoder.decode(token)).thenReturn(jwt);
    try {
      member(staff, "ops_" + staff.toString().substring(0, 8), "Operator");
      database.update("UPDATE users SET role='support' WHERE id=?", staff);
      var details = json.readTree(refusalMetric(token, "", 200));
      var dimensions = new java.util.ArrayList<String>();
      details.path("availableTags").forEach(tag -> dimensions.add(tag.path("tag").asText()));
      assertThat(dimensions).containsExactlyInAnyOrder("lane", "transport");
      assertThat(details.toString()).doesNotContain(staff.toString(), owner.toString(), job, token, WEB, "/jobs");
      String filter = "?tag=lane:GENERAL&tag=transport:http";
      for (var expected : Map.of(filter, general, "?tag=lane:GENERAL&tag=transport:grpc", rpc,
          "?tag=lane:APPLY&tag=transport:http", apply).entrySet()) {
        var counts = json.readTree(refusalMetric(token, expected.getKey(), 200));
        assertThat(counts.path("name").asText()).isEqualTo(REJECTED);
        assertThat(counts.at("/measurements/0/statistic").asText()).isEqualTo("COUNT");
        assertThat(counts.at("/measurements/0/value").asDouble()).as(expected.getKey()).isEqualTo(expected.getValue());
      }
      refusalMetric(null, filter, 401);
      refusalMetric(WEB, filter, 403);
      database.update("UPDATE users SET role='both' WHERE id=?", staff);
      refusalMetric(token, filter, 403);
    } finally {
      database.update("DELETE FROM users WHERE id=?", staff);
    }
  }

  private String refusalMetric(String token, String filter, int status) throws Exception {
    var request = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + "/actuator/metrics/" + REJECTED + filter))
        .timeout(Duration.ofSeconds(10));
    if (token != null) request.header("Authorization", "Bearer " + token);
    var reply = http.send(request.build(), HttpResponse.BodyHandlers.ofString());
    assertThat(reply.statusCode()).isEqualTo(status);
    assertThat(reply.headers().firstValue("Cache-Control").orElse("")).contains("no-store");
    if (status != 200) assertThat(reply.body()).doesNotContain(REJECTED, "measurements", "availableTags");
    return reply.body();
  }

  @DisplayName("TC-REL-011-B Each media mutation has a separate member quota across gRPC clients")
  @Test void mediaWriteLimitsStopAtTheBusinessBoundary() throws Exception {
    var channel = ManagedChannelBuilder.forAddress("127.0.0.1", grpc.getPort()).usePlaintext().build();
    UUID owner = UUID.randomUUID(), other = UUID.randomUUID();
    try {
      member(owner, "media_" + owner.toString().substring(0, 8), "Owner");
      member(other, "media_" + other.toString().substring(0, 8), "Other");
      identity(owner, WEB);
      identity(owner, ANDROID);
      identity(other, IOS);

      // Invalid size and nonexistent media exercise the real business checks without an object store.
      var ticket = CreateUploadTicketRequest.newBuilder().setKind(MediaKind.MEDIA_KIND_IMAGE)
          .setPurpose(MediaPurpose.MEDIA_PURPOSE_PROFILE).setContentType("image/png").build();
      String missing = UUID.randomUUID().toString();
      var completion = CompleteUploadRequest.newBuilder().setMediaId(missing).setEtag("missing").build();
      var review = RequestMediaReviewRequest.newBuilder().setMediaId(missing).build();
      checkMediaBudget(channel, Status.Code.INVALID_ARGUMENT, stub -> stub.createUploadTicket(ticket));
      checkMediaBudget(channel, Status.Code.NOT_FOUND, stub -> stub.completeUpload(completion));
      checkMediaBudget(channel, Status.Code.NOT_FOUND, stub -> stub.requestMediaReview(review));

      // Only the two admitted attempts per route reached the owner's service methods.
      verify(mediaActions, times(2)).uploadTicket(eq(owner.toString()), any());
      verify(mediaActions, times(2)).complete(owner.toString(), missing, "missing");
      verify(mediaActions, times(2)).requestReview(owner.toString(), missing);
      verify(mediaActions).uploadTicket(eq(other.toString()), any());
      verify(mediaActions).complete(other.toString(), missing, "missing");
      verify(mediaActions).requestReview(other.toString(), missing);
      assertThat(memberStub(channel, WEB).listMyMedia(ListMyMediaRequest.getDefaultInstance()).getItemsCount()).isZero();
    } finally {
      channel.shutdownNow().awaitTermination(5, TimeUnit.SECONDS);
      database.update("DELETE FROM users WHERE id IN (?,?)", owner, other);
    }
  }

  private static void checkMediaBudget(Channel channel, Status.Code businessError,
      Consumer<MediaServiceGrpc.MediaServiceBlockingStub> operation) {
    for (String client : new String[]{WEB, ANDROID}) {
      assertThatThrownBy(() -> operation.accept(memberStub(channel, client)))
          .isInstanceOfSatisfying(StatusRuntimeException.class, e -> assertThat(e.getStatus().getCode()).isEqualTo(businessError));
    }
    for (String client : new String[]{WEB, ANDROID}) {
      assertThatThrownBy(() -> operation.accept(memberStub(channel, client)))
          .isInstanceOfSatisfying(StatusRuntimeException.class, e -> {
            assertThat(e.getStatus().getCode()).isEqualTo(Status.Code.RESOURCE_EXHAUSTED);
            assertThat(e.getStatus().getDescription()).isEqualTo("Too many media requests. Try again shortly.");
          });
    }
    assertThatThrownBy(() -> operation.accept(memberStub(channel, IOS)))
        .isInstanceOfSatisfying(StatusRuntimeException.class, e -> assertThat(e.getStatus().getCode()).isEqualTo(businessError));
  }

  private static MediaServiceGrpc.MediaServiceBlockingStub memberStub(Channel channel, String client) {
    var metadata = new Metadata();
    metadata.put(Metadata.Key.of("authorization", Metadata.ASCII_STRING_MARSHALLER), "Bearer " + client);
    return MediaServiceGrpc.newBlockingStub(channel).withDeadlineAfter(5, TimeUnit.SECONDS)
        .withInterceptors(MetadataUtils.newAttachHeadersInterceptor(metadata));
  }

  @Test void shortlistUsesTheSameProtectedLaneAsOtherApplicationDecisions() {
    for (String action : new String[]{"shortlist", "unshortlist", "accept", "reject", "withdraw"}) {
      String path = "/api/jobs/applications/" + UUID.randomUUID() + "/" + action;
      assertThat(capacity.httpLane("POST", path)).isEqualTo(RequestCapacity.Lane.BOOKING);
    }
  }

  @Test void contactMutationsShareCapacityAndMemberBudgetAcrossDevices() throws Exception {
    UUID memberId = UUID.randomUUID();
    try {
      member(memberId, "contact_" + memberId.toString().substring(0, 8), "Owner");
      identity(memberId, WEB);
      identity(memberId, IOS);
      String request = "/consent/" + UUID.randomUUID() + "/";
      assertThat(capacity.httpLane("POST", "/api/consent/request-access")).isEqualTo(RequestCapacity.Lane.CONTACT);
      // Even a malformed request consumes this member's single write allowance.
      assertThat(post(WEB, "/consent/request-access").statusCode()).isEqualTo(400);
      for (String action : new String[]{"decline", "withdraw", "grant", "revoke"}) {
        String path = request + action;
        assertThat(capacity.httpLane("POST", "/api" + path)).isEqualTo(RequestCapacity.Lane.CONTACT);
        // A partial second of the configured window must round up.
        assertRejection(post(IOS, path), 429, "RATE_LIMITED", "61");
      }
      assertThat(capacity.httpLane("POST", "/api/consent/can-view")).isEqualTo(RequestCapacity.Lane.GENERAL);
      assertThat(post(IOS, "/consent/can-view").statusCode()).isEqualTo(400);
    } finally {
      database.update("DELETE FROM users WHERE id=?", memberId);
    }
  }

  @DisplayName("TC-REL-010-A A busy refresh and a busy logout shed only their own traffic")
  @Test void recoveryCallsHaveIndependentBounds() throws Exception {
    for (String occupied : new String[]{"refresh", "logout"}) {
      String path = "/auth/" + occupied;
      String other = occupied.equals("refresh") ? "/auth/logout" : "/auth/refresh";
      var lane = capacity.httpLane("POST", "/api" + path);
      assertThat(capacity.acquire(lane, "test")).isTrue();
      try {
        assertRejection(post(null, path), 503, "SERVICE_BUSY", "1");
        // A deliberately empty body reaches request validation without contacting an issuer.
        assertThat(post(null, other).statusCode()).isEqualTo(400);
        assertThat(get(null, "/health/live").statusCode()).isEqualTo(200);
      } finally {
        capacity.release(lane);
      }
      assertThat(post(null, path).statusCode()).isEqualTo(400);
    }
  }

  @DisplayName("TC-INT-004-B Enforce the maximum body with and without declared length")
  @Test void declaredAndChunkedBodiesRejectOneByteOverAndAllowTheBoundary() throws Exception {
    for (boolean chunked : new boolean[]{false, true}) {
      assertThat(postJob(new byte[JSON_LIMIT], chunked, null).statusCode()).isEqualTo(401);
      assertRejection(postJob(new byte[JSON_LIMIT + 1], chunked, null), 413, "REQUEST_TOO_LARGE", null);
    }
  }

  @ParameterizedTest(name = "TC-INT-004-B A corrected job at 256 KiB succeeds once after rejection, chunked={0}")
  @ValueSource(booleans = {false, true})
  void rejectedJobDoesNotConsumeTheCommandOrLeakCapacity(boolean chunked) throws Exception {
    UUID owner = UUID.randomUUID();
    try {
      member(owner, "size_" + owner.toString().substring(0, 8), "Owner");
      identity(owner, WEB);
      String key = newCommandKey();
      String title = "Fix the tap in पुणे";
      String job = """
          {"category":"plumbing","description":"Repair the pipe","locationText":"Pune","visibility":"public","title":"%s"}""".formatted(title);
      // The parser must reach the end of the body. Count UTF-8 bytes, not Java characters.
      String padded = " ".repeat(JSON_LIMIT - job.getBytes(StandardCharsets.UTF_8).length) + job;
      byte[] boundary = padded.getBytes(StandardCharsets.UTF_8);
      assertThat(boundary).hasSize(JSON_LIMIT);
      var oversized = postJob((" " + padded).getBytes(StandardCharsets.UTF_8), chunked, key);
      assertRejection(oversized, 413, "REQUEST_TOO_LARGE", null);
      assertThat(oversized.body()).doesNotContain(key, title);
      assertThat(get(WEB, "/auth/me").statusCode()).isEqualTo(200);

      assertThat(capacity.acquire(RequestCapacity.Lane.GENERAL, "test")).isTrue();
      try {
        assertRejection(send(WEB, "/jobs", job, key), 503, "SERVICE_BUSY", "1");
        assertThat(get(null, "/health/live").statusCode()).isEqualTo(200);
      } finally {
        capacity.release(RequestCapacity.Lane.GENERAL);
      }
      assertThat(database.queryForObject("SELECT count(*) FROM jobs WHERE seeker_user_id=?", Integer.class, owner)).isZero();
      assertThat(database.queryForObject("SELECT count(*) FROM command_receipts WHERE actor_id=?", Integer.class, owner)).isZero();

      var accepted = postJob(boundary, chunked, key);
      assertThat(accepted.statusCode()).isEqualTo(201);
      String id = json.readTree(accepted.body()).get("id").asText();
      var replay = send(WEB, "/jobs", job, key);
      assertThat(replay.statusCode()).isEqualTo(201);
      assertThat(json.readTree(replay.body()).get("id").asText()).isEqualTo(id);
      assertThat(database.queryForList("SELECT title FROM jobs WHERE seeker_user_id=?", String.class, owner)).containsExactly(title);
      assertThat(database.queryForList("SELECT resource_id::text FROM command_receipts WHERE actor_id=?", String.class, owner))
          .containsExactly(id);
      assertThat(database.queryForObject("SELECT count(*) FROM internal_event_outbox WHERE aggregate_key=?", Integer.class, id)).isOne();
    } finally {
      database.update("DELETE FROM internal_event_outbox WHERE aggregate_key IN (SELECT id::text FROM jobs WHERE seeker_user_id=?)", owner);
      database.update("DELETE FROM audit_events WHERE actor_user_id=?", owner);
      database.update("DELETE FROM jobs WHERE seeker_user_id=?", owner);
      database.update("DELETE FROM users WHERE id=?", owner);
    }
  }

  private HttpResponse<String> postJob(byte[] data, boolean chunked, String key) throws Exception {
    var body = chunked ? HttpRequest.BodyPublishers.ofInputStream(() -> new ByteArrayInputStream(data))
        : HttpRequest.BodyPublishers.ofByteArray(data);
    assertThat(body.contentLength()).isEqualTo(chunked ? -1L : data.length);
    var request = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + "/api/jobs"))
        .timeout(Duration.ofSeconds(10)).version(HttpClient.Version.HTTP_1_1)
        .header("Content-Type", "application/json").POST(body);
    if (key != null) request.header("Authorization", "Bearer " + WEB).header("Idempotency-Key", key);
    return http.send(request.build(), HttpResponse.BodyHandlers.ofString());
  }

  private void assertRejection(HttpResponse<String> reply, int status, String code, String retryAfter) throws Exception {
    assertThat(reply.statusCode()).isEqualTo(status);
    assertThat(reply.headers().firstValue("Content-Type").orElse("")).startsWith("application/json");
    assertThat(reply.headers().firstValue("Cache-Control")).contains("no-store");
    var retry = reply.headers().allValues("Retry-After");
    if (retryAfter == null) assertThat(retry).isEmpty();
    else assertThat(retry).containsExactly(retryAfter);
    var error = json.readTree(reply.body());
    assertThat(error.path("statusCode").asInt()).isEqualTo(status);
    assertThat(error.path("code").asText()).isEqualTo(code);
    assertThat(error.path("error").asText()).isNotBlank();
    assertThat(error.path("message").asText()).isNotBlank();
  }

  @Test void databaseAcquisitionDuringAuthorizationReturnsARetryableResponse() throws Exception {
    UUID id = UUID.randomUUID();
    member(id, "pool_" + id.toString().substring(0,8), "First");
    identity(id, WEB);
    String path = "/jobs/discover?sort=newest";
    try {
      var held = new java.util.ArrayList<java.sql.Connection>();
      try {
        for (int slot = 0; slot < 6; slot++) held.add(database.getDataSource().getConnection());
        long start = System.nanoTime();
        var reply = get(WEB, path);
        assertThat(System.nanoTime() - start).isLessThan(TimeUnit.SECONDS.toNanos(3));
        assertRejection(reply, 503, "SERVICE_BUSY", "1");
        assertThat(get(null, "/health/live").statusCode()).isEqualTo(200);
      } finally {
        for (var connection : held) connection.close();
      }
      assertThat(get(WEB, path).statusCode()).isEqualTo(200);
    } finally {
      database.update("DELETE FROM users WHERE id=?", id);
    }
  }

  @DisplayName("TC-INT-004-B Limit the same member across devices")
  @Test void memberBudgetFollowsTheAccountAcrossClientsBehindOneAddress() throws Exception {
    UUID first = UUID.randomUUID(), second = UUID.randomUUID();
    try {
      member(first, "limit_" + first.toString().substring(0,8), "First");
      member(second, "limit_" + second.toString().substring(0,8), "Second");
      identity(first, WEB);
      identity(first, ANDROID);
      identity(second, IOS);
      String path = "/jobs/discover?sort=newest";
      assertThat(get(WEB, path).statusCode()).isEqualTo(200);
      assertThat(get(ANDROID, path).statusCode()).isEqualTo(200);
      assertRejection(get(WEB, path), 429, "RATE_LIMITED", "60");
      assertThat(get(ANDROID, "/auth/me").statusCode()).isEqualTo(200);
      assertThat(get(IOS, path).statusCode()).isEqualTo(200);
      assertRejection(get(ANDROID, path), 429, "RATE_LIMITED", "60");
    } finally {
      database.update("DELETE FROM users WHERE id IN (?,?)", first, second);
    }
  }
}
