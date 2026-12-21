package com.illamhelp.api.config;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.illamhelp.api.MemberHttpContract;
import com.illamhelp.api.proto.media.CreateUploadTicketRequest;
import com.illamhelp.api.proto.media.MediaServiceGrpc;
import io.grpc.ManagedChannelBuilder;
import io.grpc.Metadata;
import io.grpc.Status;
import io.grpc.StatusRuntimeException;
import io.grpc.stub.MetadataUtils;
import java.io.ByteArrayInputStream;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.util.UUID;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.grpc.server.lifecycle.GrpcServerLifecycle;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

@EnabledIfEnvironmentVariable(named = "PEOPLE_TEST_DB_PORT", matches = "[0-9]+")
class AdmissionHttpTest extends MemberHttpContract {
  private static final String WEB = "illamhelp-member-web";
  private static final String IOS = "illamhelp-member-ios";
  private static final String ANDROID = "illamhelp-member-android";
  @Autowired RequestCapacity capacity;
  @Autowired GrpcServerLifecycle grpc;
  @org.springframework.test.context.bean.override.mockito.MockitoSpyBean
  com.illamhelp.api.media.GrpcMediaService media;
  @LocalServerPort int port;
  private final HttpClient http = HttpClient.newHttpClient();

  @DynamicPropertySource static void settings(DynamicPropertyRegistry props) {
    props.add("spring.datasource.hikari.maximum-pool-size", () -> 6);
    props.add("spring.grpc.server.enabled", () -> true);
    props.add("spring.grpc.server.address", () -> "127.0.0.1:0");
    props.add("illamhelp.search-rate-limit-max", () -> 2);
    props.add("illamhelp.consent-write-rate-limit-max", () -> 1);
    props.add("illamhelp.redis-rate-limit-enabled", () -> System.getenv("REDIS_URL") != null);
  }

  @DisplayName("TC-INT-004-B Preserve independent capacity while saturated")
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
      assertThat(capacity.acquire(RequestCapacity.Lane.GENERAL, "test")).isTrue();
      assertThat(capacity.acquire(RequestCapacity.Lane.APPLY, "test")).isTrue();
      try {
        var busy = get(WEB, "/jobs/discover");
        assertThat(busy.statusCode()).isEqualTo(503);
        assertThat(json.readTree(busy.body()).path("code").asText()).isEqualTo("SERVICE_BUSY");
        assertThat(busy.headers().firstValue("Retry-After")).contains("1");
        assertThatThrownBy(() -> stub.withDeadlineAfter(4, TimeUnit.SECONDS)
            .createUploadTicket(CreateUploadTicketRequest.getDefaultInstance()))
            .isInstanceOfSatisfying(StatusRuntimeException.class, e ->
                assertThat(e.getStatus().getCode()).isEqualTo(Status.Code.RESOURCE_EXHAUSTED));
        assertThat(post(WEB, "/jobs/" + job + "/booking/cancel").statusCode()).isEqualTo(201);
        assertThat(post(WEB, "/jobs/" + job + "/apply").statusCode()).isEqualTo(503);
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
    } finally {
      channel.shutdownNow().awaitTermination(5, TimeUnit.SECONDS);
      database.update("DELETE FROM jobs WHERE seeker_user_id=?", id);
      database.update("DELETE FROM users WHERE id=?", id);
    }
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
        var limited = post(IOS, path);
        assertThat(limited.statusCode()).as(action).isEqualTo(429);
        assertThat(limited.headers().firstValue("Retry-After")).isPresent();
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
        var busy = post(null, path);
        assertThat(busy.statusCode()).isEqualTo(503);
        assertThat(busy.headers().firstValue("Retry-After")).contains("1");
        assertThat(json.readTree(busy.body()).path("code").asText()).isEqualTo("SERVICE_BUSY");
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
    for (boolean chunked : new boolean[]{false,true}) {
      for (int size : new int[]{HttpAdmissionFilter.MAX_BYTES, HttpAdmissionFilter.MAX_BYTES + 1}) {
        byte[] data = new byte[size];
        var body = chunked ? HttpRequest.BodyPublishers.ofInputStream(() -> new ByteArrayInputStream(data))
            : HttpRequest.BodyPublishers.ofByteArray(data);
        var request = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + "/api/jobs"))
            .version(HttpClient.Version.HTTP_1_1).header("Content-Type","application/json").POST(body).build();
        var result = http.send(request, HttpResponse.BodyHandlers.ofString());
        assertThat(result.statusCode()).isEqualTo(size == HttpAdmissionFilter.MAX_BYTES ? 401 : 413);
        if (size > HttpAdmissionFilter.MAX_BYTES) {
          assertThat(json.readTree(result.body()).path("code").asText()).isEqualTo("REQUEST_TOO_LARGE");
          assertThat(result.headers().firstValue("Cache-Control")).contains("no-store");
        }
      }
    }
  }

  @Test void databaseAcquisitionDuringAuthorizationReturnsARetryableResponse() throws Exception {
    UUID id = UUID.randomUUID();
    member(id, "pool_" + id.toString().substring(0,8), "First");
    identity(id, WEB);
    var held = new java.util.ArrayList<java.sql.Connection>();
    try {
      for (int slot = 0; slot < 6; slot++) held.add(database.getDataSource().getConnection());
      long start = System.nanoTime();
      var reply = get(WEB, "/jobs/discover?sort=newest");
      assertThat(reply.statusCode()).isEqualTo(503);
      assertThat(reply.headers().firstValue("Retry-After")).contains("1");
      assertThat(System.nanoTime() - start).isLessThan(TimeUnit.SECONDS.toNanos(3));
    } finally {
      for (var connection : held) connection.close();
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
      var limited = get(WEB, path);
      assertThat(limited.statusCode()).isEqualTo(429);
      assertThat(limited.headers().firstValue("Retry-After")).contains("60");
      assertThat(json.readTree(limited.body()).path("code").asText()).isEqualTo("RATE_LIMITED");
      assertThat(get(IOS, path).statusCode()).isEqualTo(200);
    } finally {
      database.update("DELETE FROM users WHERE id IN (?,?)", first, second);
    }
  }
}
