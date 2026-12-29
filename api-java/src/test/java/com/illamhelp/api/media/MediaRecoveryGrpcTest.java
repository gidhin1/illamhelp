package com.illamhelp.api.media;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.awaitility.Awaitility.await;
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
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import javax.imageio.ImageIO;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.config.AutowireCapableBeanFactory;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.grpc.server.GlobalServerInterceptor;
import org.springframework.grpc.server.lifecycle.GrpcServerLifecycle;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

@EnabledIfEnvironmentVariable(named = "PEOPLE_TEST_DB_PORT", matches = "[0-9]+")
@EnabledIfEnvironmentVariable(named = "P12_S3", matches = "http://127[.]0[.]0[.]1:[0-9]+")
class MediaRecoveryGrpcTest extends MemberHttpContract {
  private static final String WEB = "illamhelp-member-web";
  private static final String IOS = "illamhelp-member-ios";
  private static final String OTHER = "illamhelp-member-android";
  private static final String STAFF = "fixture-staff";
  private static final Metadata.Key<String> DROP = Metadata.Key.of("fixture-drop-reply", Metadata.ASCII_STRING_MARSHALLER);
  private static final String LOST = "Fixture dropped successful unary reply";
  private static final String LOCK_OWNER = "SELECT pg_backend_pid() FROM users WHERE id=?::uuid FOR UPDATE";
  private static final String LOCK_UPLOAD = "SELECT pg_backend_pid() FROM media_assets WHERE id=?::uuid FOR UPDATE";
  private static final String LOCK_REVIEW = """
      SELECT pg_backend_pid() FROM moderation_jobs WHERE media_asset_id=?::uuid AND stage='human_review' FOR UPDATE
      """;
  private final UUID owner = UUID.randomUUID(), staff = UUID.randomUUID(), other = UUID.randomUUID();
  private final UUID reviewer = UUID.randomUUID();
  @Autowired GrpcServerLifecycle grpc;
  @Autowired JwtDecoder decoder;
  @Autowired StorageService storage;
  @Autowired PlatformTransactionManager transactions;
  @Autowired AutowireCapableBeanFactory beans;
  @MockitoBean ClamAvMediaScanner scanner;
  private ManagedChannel channel;

  private static final String API_CLIENT = "media-test-api";

  @DynamicPropertySource static void settings(DynamicPropertyRegistry props) {
    props.add("illamhelp.keycloak-client-id", () -> API_CLIENT);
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
    staffIdentity(staff, STAFF);
  }

  private void staffIdentity(UUID id, String token) {
    database.update("UPDATE users SET role='support' WHERE id=?", id);
    grantReview(id, "moderation");
    when(decoder.decode(token)).thenReturn(Jwt.withTokenValue(token).header("alg", "test").subject(id.toString())
        .claim("email", "verified@example.test").claim("email_verified", true)
        .claim("typ", "Bearer").claim("azp", MemberOnboarding.STAFF_CLIENT).audience(List.of(API_CLIENT))
        .claim("resource_access", Map.of(API_CLIENT, Map.of("roles", List.of("support")))).build());
  }

  @Test
  @DisplayName("TC-IDN-007-A A saved unverified member bearer cannot read media or request an upload")
  void unverifiedMedia() {
    String key = "unverified-media";
    when(decoder.decode(key)).thenReturn(Jwt.withTokenValue(key).header("alg", "test").subject(owner.toString())
        .claim("email", "test@example.test").claim("email_verified", false)
        .claim("typ", "Bearer").claim("azp", WEB).audience(List.of(API_CLIENT)).build());
    var blocked = memberRpc(key, false);
    expect(Status.Code.PERMISSION_DENIED, () -> blocked.listMyMedia(ListMyMediaRequest.getDefaultInstance()));
    expect(Status.Code.PERMISSION_DENIED, () -> blocked.createUploadTicket(CreateUploadTicketRequest.getDefaultInstance()));
    assertThat(memberRpc(WEB, false).listMyMedia(ListMyMediaRequest.getDefaultInstance()).getItemsCount()).isZero();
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
    database.update("DELETE FROM audit_events WHERE actor_user_id IN (?,?,?,?) OR target_user_id=?", owner, staff, reviewer, other, owner);
    database.update("DELETE FROM internal_event_outbox WHERE actor_user_id IN (?,?)", owner, other);
    database.update("DELETE FROM media_assets WHERE owner_user_id IN (?,?)", owner, other);
    database.update("DELETE FROM jobs WHERE seeker_user_id=?", owner);
    database.update("DELETE FROM users WHERE id IN (?,?,?,?)", owner, staff, other, reviewer);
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
    return adminRpc(STAFF, drop);
  }

  private AdminMediaServiceGrpc.AdminMediaServiceBlockingStub adminRpc(String token, boolean drop) {
    return AdminMediaServiceGrpc.newBlockingStub(channel).withDeadlineAfter(10, TimeUnit.SECONDS)
        .withInterceptors(headers(token, drop));
  }

  private static void expect(Status.Code code, Runnable request) {
    assertThatThrownBy(request::run).isInstanceOfSatisfying(StatusRuntimeException.class, error -> {
      assertThat(error.getStatus().getCode()).isEqualTo(code);
      if (code == Status.Code.UNAVAILABLE) assertThat(error.getStatus().getDescription()).isEqualTo(LOST);
    });
  }

  private int count(String sql, Object... args) { return database.queryForObject(sql, Integer.class, args); }

  private static Status.Code droppedOutcome(Runnable call) {
    try {
      call.run();
      throw new AssertionError("Expected a dropped success or a competing decision");
    } catch (StatusRuntimeException error) {
      if (error.getStatus().getCode() == Status.Code.UNAVAILABLE) {
        assertThat(error.getStatus().getDescription()).isEqualTo(LOST);
      }
      return error.getStatus().getCode();
    }
  }

  // Hold the write target until both RPCs reach PostgreSQL. A second writer can
  // queue behind the first writer's tuple lock, so follow the whole wait chain.
  private List<Status.Code> overlap(String lock, String id, Runnable first, Runnable second) throws Exception {
    return overlap(lock, id, first, second, false);
  }

  private List<Status.Code> overlap(String lock, String id, Runnable first, Runnable second, boolean ordered) throws Exception {
    try (var pool = Executors.newVirtualThreadPerTaskExecutor()) {
      var calls = new TransactionTemplate(transactions).execute(tx -> {
        int blocker = database.queryForObject(lock, Integer.class, id);
        var firstCall = pool.submit(() -> droppedOutcome(first));
        if (ordered) awaitWaiters(blocker, 1);
        var secondCall = pool.submit(() -> droppedOutcome(second));
        awaitWaiters(blocker, 2);
        return List.of(firstCall, secondCall);
      });
      return List.of(calls.getFirst().get(10, TimeUnit.SECONDS), calls.getLast().get(10, TimeUnit.SECONDS));
    }
  }

  private void awaitWaiters(int blocker, int writers) {
    await().pollInSameThread().pollInterval(Duration.ofMillis(20)).atMost(Duration.ofSeconds(5)).until(() ->
        count("""
            WITH RECURSIVE blocked(pid) AS (
              SELECT ?::integer UNION
              SELECT l.pid FROM pg_locks l JOIN blocked b ON b.pid=ANY(pg_blocking_pids(l.pid))
              WHERE NOT l.granted
            ) SELECT count(*) FROM blocked
            """, blocker) == writers + 1);
  }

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

  @DisplayName("TC-MED-006-A The last unconfirmed slot is shared across purposes even when the winning reply is lost")
  @Test void concurrentReservationAtOwnerLimit() throws Exception {
    var first = uploadAppealablePhoto();
    var photo = ticket(new byte[]{1, 2, 3});
    var document = photo.toBuilder().setPurpose(MediaPurpose.MEDIA_PURPOSE_VERIFICATION_DOCUMENT).build();
    for (int i = 0; i < 14; i++) memberRpc(WEB, false).createUploadTicket(i % 2 == 0 ? photo : document);
    var outcomes = overlap(LOCK_OWNER, owner.toString(), () -> memberRpc(WEB, true).createUploadTicket(photo),
        () -> memberRpc(IOS, true).createUploadTicket(document));
    assertThat(outcomes).containsExactlyInAnyOrder(Status.Code.UNAVAILABLE, Status.Code.RESOURCE_EXHAUSTED);
    assertThat(count("SELECT count(*) FROM media_assets WHERE owner_user_id=? AND state='uploaded'", owner)).isEqualTo(16);
    assertThat(count("SELECT count(*) FROM audit_events WHERE actor_user_id=? AND event_type='media_upload_ticket_created'", owner))
        .isEqualTo(16);
    assertThat(count("SELECT count(*) FROM internal_event_outbox WHERE actor_user_id=? AND event_name='internal.media.upload_ticket_issued'", owner))
        .isEqualTo(16);
    assertThat(memberRpc(OTHER, false).createUploadTicket(photo).getMediaId()).isNotBlank();
    var refused = outcomes.getFirst() == Status.Code.RESOURCE_EXHAUSTED ? photo : document;
    expect(Status.Code.RESOURCE_EXHAUSTED, () -> memberRpc(WEB, false).createUploadTicket(refused));
    assertThat(memberRpc(IOS, false).completeUpload(first).getState()).isEqualTo(MediaState.MEDIA_STATE_SCANNING);
    assertThat(memberRpc(WEB, false).createUploadTicket(refused).getMediaId()).isNotBlank();
    assertThat(count("SELECT count(*) FROM media_assets WHERE owner_user_id=? AND state='uploaded'", owner)).isEqualTo(16);
    assertThat(count("""
        SELECT count(*) FROM moderation_jobs j JOIN media_assets a ON a.id=j.media_asset_id WHERE a.owner_user_id=?
        """, owner)).isOne();
  }

  private void seedReviewBacklogs() {
    // Seed only the pending counts. No corresponding objects are written.
    database.update("""
        INSERT INTO media_assets(owner_user_id,profile_user_id,purpose,kind,bucket_name,object_key,content_type,
          file_size_bytes,checksum_sha256,state,completion_etag)
        SELECT ?,?,purpose::media_purpose,'image','illamhelp-quarantine','quota/'||purpose||'/'||n,
          'image/jpeg',3,repeat('a',64),'scanning','fixture'
        FROM generate_series(1,63) n CROSS JOIN (VALUES ('profile'), ('verification_document')) p(purpose)
        """, owner, owner);
  }

  @DisplayName("TC-MED-006-B Job and profile reservations compete separately from verification documents")
  @Test void concurrentReservationAtReviewLimit() throws Exception {
    UUID jobId = UUID.randomUUID();
    database.update("""
        INSERT INTO jobs(id,seeker_user_id,title,category,description,location_text,visibility)
        VALUES (?,?,'Repair','Plumbing','Fixture','Pune','public')
        """, jobId, owner);
    seedReviewBacklogs();
    var photo = ticket(new byte[]{1, 2, 3});
    var job = photo.toBuilder().setPurpose(MediaPurpose.MEDIA_PURPOSE_JOB).setJobId(jobId.toString()).build();
    var document = photo.toBuilder().setPurpose(MediaPurpose.MEDIA_PURPOSE_VERIFICATION_DOCUMENT).build();
    assertThat(overlap(LOCK_OWNER, owner.toString(), () -> memberRpc(WEB, true).createUploadTicket(photo),
        () -> memberRpc(IOS, true).createUploadTicket(job)))
        .containsExactlyInAnyOrder(Status.Code.UNAVAILABLE, Status.Code.RESOURCE_EXHAUSTED);
    assertThat(memberRpc(WEB, false).createUploadTicket(document).getMediaId()).isNotBlank();
    for (var request : List.of(job, photo, document)) {
      expect(Status.Code.RESOURCE_EXHAUSTED, () -> memberRpc(IOS, false).createUploadTicket(request));
    }
    assertThat(count("SELECT count(*) FROM media_assets WHERE owner_user_id=?", owner)).isEqualTo(128);
    database.update("UPDATE media_assets SET state='rejected' WHERE owner_user_id=? AND object_key='quota/profile/1'", owner);
    assertThat(memberRpc(WEB, false).createUploadTicket(job).getMediaId()).isNotBlank();
    expect(Status.Code.RESOURCE_EXHAUSTED, () -> memberRpc(IOS, false).createUploadTicket(document));
    database.update("DELETE FROM media_assets WHERE owner_user_id=? AND object_key LIKE 'quota/%'", owner);
  }

  @DisplayName("TC-MED-006-B An appeal and a ticket compete for the last public review slot")
  @ParameterizedTest(name = "appeal first = {0}")
  @ValueSource(booleans = {true, false})
  void concurrentAppealAndTicketAtReviewLimit(boolean appealFirst) throws Exception {
    var completion = uploadAppealablePhoto();
    String id = completion.getMediaId();
    memberRpc(WEB, false).completeUpload(completion);
    var batch = ProcessModerationJobsRequest.newBuilder().setLimit(2).build();
    assertThat(adminRpc(false).processModerationJobs(batch).getProcessed()).isEqualTo(2);
    assertThat(reload().getAppealEligible()).isTrue();
    seedReviewBacklogs();

    var appeal = RequestMediaReviewRequest.newBuilder().setMediaId(id).build();
    var photo = ticket(new byte[]{1, 2, 3});
    Runnable requestReview = () -> memberRpc(WEB, true).requestMediaReview(appeal);
    Runnable reserve = () -> memberRpc(IOS, true).createUploadTicket(photo);
    assertThat(overlap(LOCK_OWNER, owner.toString(), appealFirst ? requestReview : reserve,
        appealFirst ? reserve : requestReview, true))
        .containsExactly(Status.Code.UNAVAILABLE, Status.Code.RESOURCE_EXHAUSTED);
    String backlog = """
        SELECT count(*) FROM media_assets WHERE owner_user_id=? AND purpose<>'verification_document'
          AND state IN ('uploaded','scanning','ai_reviewed','human_review_pending','appeal_pending')
        """;
    assertThat(count(backlog, owner)).isEqualTo(64);
    expect(Status.Code.RESOURCE_EXHAUSTED, () -> memberRpc(WEB, false).createUploadTicket(photo));
    if (appealFirst) {
      assertThat(memberRpc(IOS, false).requestMediaReview(appeal).getState()).isEqualTo(MediaState.MEDIA_STATE_APPEAL_PENDING);
    } else {
      expect(Status.Code.RESOURCE_EXHAUSTED, () -> memberRpc(IOS, false).requestMediaReview(appeal));
      assertThat(memberRpc(WEB, false).completeUpload(completion).getAppealEligible()).isTrue();
    }
    String reviews = "SELECT count(*) FROM moderation_jobs WHERE media_asset_id=?::uuid AND stage='human_review'";
    String audits = "SELECT count(*) FROM audit_events WHERE actor_user_id=? AND event_type='media_review_requested'";
    assertThat(count(reviews, id)).isEqualTo(appealFirst ? 1 : 0);
    assertThat(count(audits, owner)).isEqualTo(appealFirst ? 1 : 0);

    var document = photo.toBuilder().setPurpose(MediaPurpose.MEDIA_PURPOSE_VERIFICATION_DOCUMENT).build();
    String privateId = memberRpc(WEB, false).createUploadTicket(document).getMediaId();
    expect(Status.Code.RESOURCE_EXHAUSTED, () -> memberRpc(IOS, false).createUploadTicket(document));
    expect(Status.Code.NOT_FOUND, () -> memberRpc(OTHER, false).requestMediaReview(appeal));
    expect(Status.Code.ALREADY_EXISTS, () -> memberRpc(WEB, false).requestMediaReview(appeal.toBuilder().setMediaId(privateId).build()));

    // Only the public queue gains a slot. Retry the loser, then replay at capacity.
    assertThat(database.update("UPDATE media_assets SET state='rejected' WHERE owner_user_id=? AND object_key='quota/profile/1'",
        owner)).isOne();
    if (appealFirst) {
      assertThat(memberRpc(IOS, false).createUploadTicket(photo).getMediaId()).isNotBlank();
    } else {
      assertThat(memberRpc(IOS, false).requestMediaReview(appeal).getState()).isEqualTo(MediaState.MEDIA_STATE_APPEAL_PENDING);
    }
    assertThat(memberRpc(WEB, false).requestMediaReview(appeal).getState()).isEqualTo(MediaState.MEDIA_STATE_APPEAL_PENDING);
    assertThat(count(backlog, owner)).isEqualTo(64);
    assertThat(count(reviews, id)).isOne();
    assertThat(count(audits, owner)).isOne();
    expect(Status.Code.RESOURCE_EXHAUSTED, () -> memberRpc(IOS, false).createUploadTicket(document));
    database.update("DELETE FROM media_assets WHERE owner_user_id=? AND object_key LIKE 'quota/%'", owner);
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

  private CompleteUploadRequest uploadAppealablePhoto() throws Exception {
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
    return CompleteUploadRequest.newBuilder().setMediaId(id).setEtag(etag).build();
  }

  @DisplayName("TC-REL-004-A An overlapping manual batch cannot steal a lease or continue with revoked staff access")
  @Test void overlappingBatchesRespectAdmissionLeasesAndStaffRevocation() throws Exception {
    member(reviewer, "rpc_" + reviewer.toString().substring(0, 10), "Reviewer");
    String secondStaff = reviewer.toString();
    staffIdentity(reviewer, secondStaff);
    var first = uploadAppealablePhoto();
    var next = uploadAppealablePhoto();
    memberRpc(WEB, false).completeUpload(first);
    var batch = ProcessModerationJobsRequest.newBuilder().setLimit(4).build();
    // A separate worker has its own semaphore, but contends for the same database leases.
    var independent = beans.createBean(MediaAutomatedModerationWorker.class);
    var started = new CountDownLatch(1);
    var resume = new CountDownLatch(1);
    when(scanner.scan(any())).thenAnswer(call -> {
      started.countDown();
      if (!resume.await(10, TimeUnit.SECONDS)) throw new AssertionError("Scanner was never released");
      return new ClamAvMediaScanner.Screening(ClamAvMediaScanner.Result.CLEAN, Map.of("photoValidation", "format_mismatch"));
    });
    try (var pool = Executors.newVirtualThreadPerTaskExecutor()) {
      var running = pool.submit(() -> expect(Status.Code.PERMISSION_DENIED, () -> adminRpc(false).processModerationJobs(batch)));
      try {
        assertThat(started.await(5, TimeUnit.SECONDS)).isTrue();
        expect(Status.Code.RESOURCE_EXHAUSTED, () -> adminRpc(secondStaff, false).processModerationJobs(batch));
        assertThat(independent.processNext().selected()).isFalse();
        assertThat(count("""
            SELECT count(*) FROM moderation_jobs WHERE media_asset_id=?::uuid AND stage='ai_review'
              AND status='running' AND screening_attempts=1
            """, first.getMediaId())).isOne();
        database.update("UPDATE users SET role='both' WHERE id=?", staff);
        memberRpc(IOS, false).completeUpload(next);
      } finally {
        resume.countDown();
      }
      running.get(10, TimeUnit.SECONDS);
    }
    assertThat(count("""
        SELECT count(*) FROM audit_events WHERE actor_user_id=? AND event_type='media_moderation_batch_interrupted'
          AND metadata @> '{"selected":2,"processed":2,"errors":0,"reason":"staff_access_changed"}'
        """, staff)).isOne();
    assertThat(count("""
        SELECT count(*) FROM moderation_jobs WHERE media_asset_id=?::uuid AND stage='technical_validation'
          AND status='pending' AND screening_attempts=0
        """, next.getMediaId())).isOne();
    assertThat(count("SELECT count(*) FROM notifications WHERE user_id=? AND data->>'mediaId'=?", owner, first.getMediaId())).isOne();
    assertThat(count("SELECT count(*) FROM audit_events WHERE actor_user_id=? AND event_type='media_moderation_batch_requested'",
        reviewer)).isZero();
    assertThat(adminRpc(secondStaff, false).processModerationJobs(batch).getProcessed()).isEqualTo(2);
    assertThat(database.queryForList("SELECT data->>'mediaId' FROM notifications WHERE user_id=?", String.class, owner))
        .containsExactlyInAnyOrder(first.getMediaId(), next.getMediaId());
  }

  @DisplayName("TC-REL-004-A Reconcile lost completion, moderation, appeal and review replies on the same photo")
  @Test void lostDecisionsKeepOneReviewAndOneNoticePerOutcome() throws Exception {
    var completion = uploadAppealablePhoto();
    String id = completion.getMediaId();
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

  @DisplayName("TC-REL-004-A Overlapping completions, appeals and opposing reviewers leave one decision")
  @Test void concurrentLostRepliesReconcileOnlyTheWinningReview() throws Exception {
    member(reviewer, "rpc_" + reviewer.toString().substring(0, 10), "Reviewer");
    String secondStaff = reviewer.toString();
    staffIdentity(reviewer, secondStaff);
    var completion = uploadAppealablePhoto();
    String id = completion.getMediaId();
    assertThat(overlap(LOCK_UPLOAD, id, () -> memberRpc(WEB, true).completeUpload(completion),
        () -> memberRpc(IOS, true).completeUpload(completion)))
        .containsExactly(Status.Code.UNAVAILABLE, Status.Code.UNAVAILABLE);
    assertThat(reload().getState()).isEqualTo(MediaState.MEDIA_STATE_SCANNING);
    assertThat(count("SELECT count(*) FROM moderation_jobs WHERE media_asset_id=?::uuid", id)).isOne();
    assertThat(count("""
        SELECT count(*) FROM internal_event_outbox WHERE actor_user_id=? AND event_name='internal.media.upload_completed'
          AND payload_json->>'mediaId'=?
        """, owner, id)).isOne();

    var batch = ProcessModerationJobsRequest.newBuilder().setLimit(2).build();
    assertThat(adminRpc(false).processModerationJobs(batch).getProcessed()).isEqualTo(2);
    assertThat(reload().getAppealEligible()).isTrue();
    var appeal = RequestMediaReviewRequest.newBuilder().setMediaId(id).build();
    assertThat(overlap(LOCK_UPLOAD, id, () -> memberRpc(WEB, true).requestMediaReview(appeal),
        () -> memberRpc(IOS, true).requestMediaReview(appeal)))
        .containsExactly(Status.Code.UNAVAILABLE, Status.Code.UNAVAILABLE);
    assertThat(reload().getState()).isEqualTo(MediaState.MEDIA_STATE_APPEAL_PENDING);
    assertThat(count("SELECT count(*) FROM moderation_jobs WHERE media_asset_id=?::uuid AND stage='human_review'", id)).isOne();
    assertThat(memberRpc(OTHER, false).listMyMedia(ListMyMediaRequest.getDefaultInstance()).getItemsCount()).isZero();

    var details = GetModerationDetailsRequest.newBuilder().setMediaId(id).build();
    var preview = adminRpc(false).getModerationDetails(details).getMedia();
    assertThat(adminRpc(secondStaff, false).getModerationDetails(details).getMedia().getChecksumSha256())
        .isNotBlank().isEqualTo(preview.getChecksumSha256());
    var approve = ReviewMediaRequest.newBuilder().setMediaId(id).setDecision("approved")
        .setReviewedSha256(preview.getChecksumSha256()).build();
    var reject = approve.toBuilder().setDecision("rejected").setReasonCode("policy_contact_details").build();
    var outcomes = overlap(LOCK_REVIEW, id, () -> adminRpc(true).reviewMedia(approve),
        () -> adminRpc(secondStaff, true).reviewMedia(reject));
    assertThat(outcomes).containsExactlyInAnyOrder(Status.Code.UNAVAILABLE, Status.Code.ALREADY_EXISTS);
    boolean approved = outcomes.getFirst() == Status.Code.UNAVAILABLE;
    var winner = approved ? staff : reviewer;
    var winningToken = approved ? STAFF : secondStaff;
    var losingToken = approved ? secondStaff : STAFF;
    var decision = approved ? approve : reject;
    var expected = approved ? MediaState.MEDIA_STATE_APPROVED : MediaState.MEDIA_STATE_REJECTED;
    var current = reload();
    assertThat(current.getState()).isEqualTo(expected);
    assertThat(current.getRejectionReasonCode()).isEqualTo(decision.getReasonCode());
    assertThat(current.getAppealEligible()).isFalse();
    var replay = adminRpc(winningToken, false).reviewMedia(decision);
    assertThat(replay.getState()).isEqualTo(expected);
    assertThat(replay.getRejectionReasonCode()).isEqualTo(current.getRejectionReasonCode());
    assertThat(replay.getRejectionMessage()).isEqualTo(current.getRejectionMessage());
    expect(Status.Code.ALREADY_EXISTS, () -> adminRpc(losingToken, false).reviewMedia(decision));
    expect(Status.Code.ALREADY_EXISTS, () -> memberRpc(WEB, false).requestMediaReview(appeal));
    database.update("UPDATE users SET role='both' WHERE id=?", winner);
    expect(Status.Code.PERMISSION_DENIED, () -> adminRpc(winningToken, false).reviewMedia(decision));
    assertThat(count("""
        SELECT count(*) FROM moderation_jobs WHERE media_asset_id=?::uuid AND stage='human_review'
          AND assigned_moderator_user_id=? AND status::text=?
        """, id, winner, decision.getDecision())).isOne();
    for (String event : List.of("media_upload_completed", "media_review_requested", "media_human_review_decided")) {
      assertThat(count("SELECT count(*) FROM audit_events WHERE event_type=? AND metadata->>'mediaId'=?", event, id))
          .as(event).isOne();
    }
    assertThat(database.queryForList("""
        SELECT coalesce(data->>'reasonCode', type::text) FROM notifications WHERE user_id=?
        """, String.class, owner)).containsExactlyInAnyOrder("technical_photo_format_mismatch",
        approved ? "media_approved" : "policy_contact_details");
  }
}
