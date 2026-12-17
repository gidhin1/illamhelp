package com.illamhelp.api.media;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.when;

import com.illamhelp.api.MemberHttpContract;
import com.illamhelp.api.ReplyLoss;
import com.illamhelp.api.auth.MemberOnboarding;
import com.illamhelp.api.proto.media.AdminMediaServiceGrpc;
import com.illamhelp.api.proto.media.CompleteUploadRequest;
import com.illamhelp.api.proto.media.CreateUploadTicketRequest;
import com.illamhelp.api.proto.media.GetModerationDetailsRequest;
import com.illamhelp.api.proto.media.ListMyMediaRequest;
import com.illamhelp.api.proto.media.MediaAsset;
import com.illamhelp.api.proto.media.MediaKind;
import com.illamhelp.api.proto.media.MediaPurpose;
import com.illamhelp.api.proto.media.MediaServiceGrpc;
import com.illamhelp.api.proto.media.MediaState;
import com.illamhelp.api.proto.media.ProcessModerationJobsRequest;
import com.illamhelp.api.proto.media.RequestMediaReviewRequest;
import com.illamhelp.api.proto.media.ReviewMediaRequest;
import com.illamhelp.api.proto.media.UploadTicket;
import com.illamhelp.api.storage.StorageService;
import io.grpc.ClientInterceptor;
import io.grpc.ForwardingServerCall;
import io.grpc.ManagedChannel;
import io.grpc.ManagedChannelBuilder;
import io.grpc.Metadata;
import io.grpc.ServerCall;
import io.grpc.ServerCallHandler;
import io.grpc.ServerInterceptor;
import io.grpc.Status;
import io.grpc.StatusRuntimeException;
import io.grpc.stub.MetadataUtils;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.security.MessageDigest;
import java.time.Duration;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.TimeUnit;
import javax.imageio.ImageIO;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.grpc.server.GlobalServerInterceptor;
import org.springframework.grpc.server.lifecycle.GrpcServerLifecycle;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;

@EnabledIfEnvironmentVariable(named = "PEOPLE_TEST_DB_PORT", matches = "[0-9]+")
@EnabledIfEnvironmentVariable(named = "P12_S3", matches = "http://127[.]0[.]0[.]1:[0-9]+")
class MediaRecoveryGrpcTest extends MemberHttpContract {
  private static final String WEB = "illamhelp-member-web";
  private static final String IOS = "illamhelp-member-ios";
  private static final String OTHER = "illamhelp-member-android";
  private static final String STAFF = "fixture-staff";
  private static final Metadata.Key<String> DROP = Metadata.Key.of("fixture-drop-reply", Metadata.ASCII_STRING_MARSHALLER);
  private static final String LOST = "Fixture dropped successful unary reply";
  private final UUID owner = UUID.randomUUID(), staff = UUID.randomUUID(), other = UUID.randomUUID();
  @Autowired GrpcServerLifecycle grpc;
  @Autowired JwtDecoder decoder;
  @Autowired StorageService storage;
  @MockitoBean ClamAvMediaScanner scanner;
  private ManagedChannel channel;

  @DynamicPropertySource static void settings(DynamicPropertyRegistry props) {
    props.add("spring.grpc.server.enabled", () -> true);
    props.add("spring.grpc.server.address", () -> "127.0.0.1:0");
    props.add("illamhelp.minio-endpoint", () -> System.getenv("P12_S3"));
    props.add("illamhelp.minio-access-key", () -> System.getenv("MEDIA_ACCESS_KEY"));
    props.add("illamhelp.minio-secret-key", () -> System.getenv("MEDIA_SECRET_KEY"));
    props.add("illamhelp.manual-scanning-enabled", () -> true);
  }

  // Only the test server can suppress a reply. A real error, zero messages or a timeout cannot pass as a lost success.
  @TestConfiguration(proxyBeanMethods = false)
  static class Faults {
    @Bean @GlobalServerInterceptor
    ServerInterceptor replyLoss() {
      return new ServerInterceptor() {
        @Override public <Req, Resp> ServerCall.Listener<Req> interceptCall(ServerCall<Req, Resp> call,
            Metadata headers, ServerCallHandler<Req, Resp> next) {
          if (!headers.containsKey(DROP)) return next.startCall(call, headers);
          return next.startCall(new ForwardingServerCall.SimpleForwardingServerCall<>(call) {
            private int messages;
            @Override public void sendMessage(Resp value) { messages++; }
            @Override public void close(Status status, Metadata trailers) {
              super.close(status.isOk() && messages == 1 ? Status.UNAVAILABLE.withDescription(LOST) : status, trailers);
            }
          }, headers);
        }
      };
    }
  }

  @BeforeEach void setup() {
    channel = ManagedChannelBuilder.forAddress("127.0.0.1", grpc.getPort()).usePlaintext().disableRetry().build();
    for (UUID id : List.of(owner, staff, other)) member(id, "rpc_" + id.toString().substring(0, 10), "Fixture");
    identity(owner, WEB);
    identity(owner, IOS);
    identity(other, OTHER);
    database.update("UPDATE users SET role='support' WHERE id=?", staff);
    when(decoder.decode(STAFF)).thenReturn(Jwt.withTokenValue(STAFF).header("alg", "test").subject(staff.toString())
        .claim("typ", "Bearer").claim("azp", MemberOnboarding.STAFF_CLIENT).audience(List.of("illamhelp-api"))
        .claim("resource_access", Map.of("illamhelp-api", Map.of("roles", List.of("support")))).build());
  }

  @AfterEach void cleanup() throws InterruptedException {
    if (channel != null) channel.shutdownNow().awaitTermination(5, TimeUnit.SECONDS);
    for (var item : database.queryForList("""
        SELECT bucket_name, object_key, review_bucket, review_key FROM media_assets WHERE owner_user_id=?
        """, owner)) {
      storage.eraseVersionPage((String)item.get("bucket_name"), (String)item.get("object_key"));
      if (item.get("review_key") != null) storage.eraseVersionPage((String)item.get("review_bucket"), (String)item.get("review_key"));
    }
    database.update("DELETE FROM notifications WHERE user_id=?", owner);
    database.update("DELETE FROM audit_events WHERE actor_user_id IN (?,?) OR target_user_id=?", owner, staff, owner);
    database.update("DELETE FROM media_assets WHERE owner_user_id=?", owner);
    database.update("DELETE FROM users WHERE id IN (?,?,?)", owner, staff, other);
  }

  private ClientInterceptor headers(String token, boolean drop) {
    Metadata values = new Metadata();
    values.put(Metadata.Key.of("authorization", Metadata.ASCII_STRING_MARSHALLER), "Bearer " + token);
    if (drop) values.put(DROP, "1");
    return MetadataUtils.newAttachHeadersInterceptor(values);
  }

  private MediaServiceGrpc.MediaServiceBlockingStub memberRpc(String token, boolean drop) {
    return MediaServiceGrpc.newBlockingStub(channel).withDeadlineAfter(10, TimeUnit.SECONDS)
        .withInterceptors(headers(token, drop));
  }

  private AdminMediaServiceGrpc.AdminMediaServiceBlockingStub adminRpc(boolean drop) {
    return AdminMediaServiceGrpc.newBlockingStub(channel).withDeadlineAfter(10, TimeUnit.SECONDS)
        .withInterceptors(headers(STAFF, drop));
  }

  private static void expect(Status.Code code, Runnable request) {
    assertThatThrownBy(request::run).isInstanceOfSatisfying(StatusRuntimeException.class, error -> {
      assertThat(error.getStatus().getCode()).isEqualTo(code);
      if (code == Status.Code.UNAVAILABLE) assertThat(error.getStatus().getDescription()).isEqualTo(LOST);
    });
  }

  private int count(String sql, Object... args) { return database.queryForObject(sql, Integer.class, args); }

  private MediaAsset reload() {
    var page = memberRpc(IOS, false).listMyMedia(ListMyMediaRequest.getDefaultInstance());
    assertThat(page.getItemsCount()).isOne();
    return page.getItems(0);
  }

  private CreateUploadTicketRequest ticket(byte[] bytes) throws Exception {
    return CreateUploadTicketRequest.newBuilder().setKind(MediaKind.MEDIA_KIND_IMAGE)
        .setPurpose(MediaPurpose.MEDIA_PURPOSE_PROFILE).setOriginalFileName("fixture.jpg").setContentType("image/jpeg")
        .setFileSizeBytes(bytes.length).setChecksumSha256(HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes)))
        .build();
  }

  private HttpRequest putRequest(UploadTicket upload, byte[] bytes) {
    var put = HttpRequest.newBuilder(URI.create(upload.getUploadUrl())).timeout(Duration.ofSeconds(10))
        .PUT(HttpRequest.BodyPublishers.ofByteArray(bytes));
    upload.getRequiredHeadersMap().forEach(put::header);
    return put.build();
  }

  @DisplayName("TC-REL-004-A Reconcile a lost upload ticket without reserving another object")
  @Test void lostReservationRemainsPrivateAndUnsubmitted() throws Exception {
    var request = ticket(new byte[]{1, 2, 3});
    expect(Status.Code.UNAVAILABLE, () -> memberRpc(WEB, true).createUploadTicket(request));
    var reserved = reload();
    assertThat(reserved.getState()).isEqualTo(MediaState.MEDIA_STATE_UPLOADED);
    assertThat(memberRpc(OTHER, false).listMyMedia(ListMyMediaRequest.getDefaultInstance()).getItemsCount()).isZero();
    database.update("DELETE FROM policy_acceptances WHERE user_id=? AND document_type='terms'", owner);
    expect(Status.Code.PERMISSION_DENIED, () -> memberRpc(WEB, false).createUploadTicket(request));
    expect(Status.Code.PERMISSION_DENIED, this::reload);
    assertThat(count("SELECT count(*) FROM audit_events WHERE actor_user_id=? AND event_type='media_upload_ticket_created'", owner)).isOne();
    assertThat(count("SELECT count(*) FROM moderation_jobs WHERE media_asset_id=?::uuid", reserved.getId())).isZero();
  }

  @DisplayName("TC-REL-004-A Recover an acknowledged storage write when the uploader receives no ETag")
  @Test void lostObjectPutUsesOriginalReservationAndCannotOverwriteBytes() throws Exception {
    var image = new ByteArrayOutputStream();
    ImageIO.write(new BufferedImage(4, 3, BufferedImage.TYPE_INT_RGB), "jpeg", image);
    var upload = memberRpc(WEB, false).createUploadTicket(ticket(image.toByteArray()));
    var write = putRequest(upload, image.toByteArray());
    try (var client = HttpClient.newHttpClient()) {
      ReplyLoss.drop(client, write, 200);
      // A duplicate PUT is a storage precondition probe, never an automatic client retry.
      assertThat(client.send(write, HttpResponse.BodyHandlers.discarding()).statusCode()).isEqualTo(412);
    }
    assertThat(reload().getState()).isEqualTo(MediaState.MEDIA_STATE_UPLOADED);
    assertThat(count("SELECT count(*) FROM moderation_jobs WHERE media_asset_id=?::uuid", upload.getMediaId())).isZero();
    var completion = CompleteUploadRequest.newBuilder().setMediaId(upload.getMediaId()).build();
    expect(Status.Code.NOT_FOUND, () -> memberRpc(OTHER, false).completeUpload(completion));
    assertThat(memberRpc(IOS, false).completeUpload(completion).getState()).isEqualTo(MediaState.MEDIA_STATE_SCANNING);
    assertThat(memberRpc(WEB, false).completeUpload(completion).getId()).isEqualTo(upload.getMediaId());
    assertThat(count("SELECT count(*) FROM moderation_jobs WHERE media_asset_id=?::uuid", upload.getMediaId())).isOne();
    assertThat(count("SELECT count(*) FROM audit_events WHERE actor_user_id=? AND event_type='media_upload_completed'", owner)).isOne();
  }

  @DisplayName("TC-REL-004-A Reconcile lost completion, moderation, appeal and review replies on the same photo")
  @Test void lostDecisionsKeepOneReviewAndOneNoticePerOutcome() throws Exception {
    // The scanner verdict is synthetic. The upload, JPEG review copy and proof checks use the fixture object store.
    var png = new ByteArrayOutputStream();
    ImageIO.write(new BufferedImage(4, 3, BufferedImage.TYPE_INT_RGB), "png", png);
    when(scanner.scan(any())).thenReturn(new ClamAvMediaScanner.Screening(ClamAvMediaScanner.Result.CLEAN,
        Map.of("photoValidation", "format_mismatch")));
    var upload = memberRpc(WEB, false).createUploadTicket(ticket(png.toByteArray()));
    String id = upload.getMediaId();
    var put = putRequest(upload, png.toByteArray());
    String etag;
    try (var client = HttpClient.newHttpClient()) {
      var response = client.send(put, HttpResponse.BodyHandlers.discarding());
      assertThat(response.statusCode()).isEqualTo(200);
      etag = response.headers().firstValue("ETag").orElseThrow();
    }
    var completion = CompleteUploadRequest.newBuilder().setMediaId(id).setEtag(etag).build();
    expect(Status.Code.UNAVAILABLE, () -> memberRpc(WEB, true).completeUpload(completion));
    assertThat(reload().getState()).isEqualTo(MediaState.MEDIA_STATE_SCANNING);
    expect(Status.Code.NOT_FOUND, () -> memberRpc(OTHER, false).completeUpload(completion));
    expect(Status.Code.ALREADY_EXISTS, () -> memberRpc(IOS, false).completeUpload(completion.toBuilder().setEtag("changed").build()));
    assertThat(memberRpc(IOS, false).completeUpload(completion).getId()).isEqualTo(id);
    assertThat(count("SELECT count(*) FROM moderation_jobs WHERE media_asset_id=?::uuid", id)).isOne();

    var batch = ProcessModerationJobsRequest.newBuilder().setLimit(2).build();
    expect(Status.Code.UNAVAILABLE, () -> adminRpc(true).processModerationJobs(batch));
    assertThat(count("""
        SELECT count(*) FROM audit_events WHERE actor_user_id=? AND event_type='media_moderation_batch_processed'
          AND metadata @> '{"selected":2,"processed":2,"errors":0}'
        """, staff)).isOne();
    assertThat(reload().getAppealEligible()).isTrue();
    var appeal = RequestMediaReviewRequest.newBuilder().setMediaId(id).build();
    expect(Status.Code.UNAVAILABLE, () -> memberRpc(WEB, true).requestMediaReview(appeal));
    assertThat(reload().getState()).isEqualTo(MediaState.MEDIA_STATE_APPEAL_PENDING);
    expect(Status.Code.NOT_FOUND, () -> memberRpc(OTHER, false).requestMediaReview(appeal));
    assertThat(memberRpc(IOS, false).requestMediaReview(appeal).getState()).isEqualTo(MediaState.MEDIA_STATE_APPEAL_PENDING);
    assertThat(count("SELECT count(*) FROM moderation_jobs WHERE media_asset_id=?::uuid AND stage='human_review'", id)).isOne();

    var details = GetModerationDetailsRequest.newBuilder().setMediaId(id).build();
    var preview = adminRpc(false).getModerationDetails(details).getMedia();
    var decision = ReviewMediaRequest.newBuilder().setMediaId(id).setDecision("approved")
        .setReviewedSha256(preview.getChecksumSha256()).setNotes("fixture").build();
    expect(Status.Code.UNAVAILABLE, () -> adminRpc(true).reviewMedia(decision));
    assertThat(adminRpc(false).getModerationDetails(details).getMedia().getState()).isEqualTo(MediaState.MEDIA_STATE_APPROVED);
    assertThat(adminRpc(false).reviewMedia(decision).getState()).isEqualTo(MediaState.MEDIA_STATE_APPROVED);
    expect(Status.Code.ALREADY_EXISTS, () -> adminRpc(false).reviewMedia(decision.toBuilder().setNotes("changed").build()));
    expect(Status.Code.ALREADY_EXISTS, () -> memberRpc(WEB, false).requestMediaReview(appeal));
    assertThat(memberRpc(IOS, false).completeUpload(completion).getState()).isEqualTo(MediaState.MEDIA_STATE_APPROVED);
    database.update("UPDATE users SET role='both' WHERE id=?", staff);
    expect(Status.Code.PERMISSION_DENIED, () -> adminRpc(false).reviewMedia(decision));
    expect(Status.Code.PERMISSION_DENIED, () -> adminRpc(false).processModerationJobs(batch));
    database.update("DELETE FROM policy_acceptances WHERE user_id=? AND document_type='terms'", owner);
    expect(Status.Code.PERMISSION_DENIED, () -> memberRpc(WEB, false).completeUpload(completion));
    expect(Status.Code.PERMISSION_DENIED, () -> memberRpc(IOS, false).requestMediaReview(appeal));
    for (var event : List.of("media_upload_completed", "media_review_requested", "media_moderation_batch_requested",
        "media_human_review_decided")) {
      assertThat(count("SELECT count(*) FROM audit_events WHERE actor_user_id IN (?,?) AND event_type=?", owner, staff, event))
          .as(event).isOne();
    }
    assertThat(database.queryForList("SELECT type FROM notifications WHERE user_id=?", String.class, owner))
        .containsExactlyInAnyOrder("media_approved", "media_rejected");
  }
}
