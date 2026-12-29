package com.illamhelp.api.media;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.junit.jupiter.api.Assumptions.assumeTrue;
import static org.mockito.Mockito.doAnswer;

import com.illamhelp.api.MemberHttpContract;
import com.illamhelp.api.common.ApiException;
import com.illamhelp.api.common.AuthenticatedUser;
import com.illamhelp.api.storage.StorageService;
import java.awt.Color;
import java.awt.Font;
import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.util.HexFormat;
import java.util.List;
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
import org.junit.jupiter.api.io.TempDir;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

@EnabledIfEnvironmentVariable(named="PEOPLE_TEST_DB_PORT", matches="[0-9]+")
@EnabledIfEnvironmentVariable(named="P12_S3", matches="http://127[.]0[.]0[.]1:[0-9]+")
class MediaLifecycleIntegrationTest extends MemberHttpContract {
  private static final String FFMPEG = System.getenv().getOrDefault("VIDEO_FFMPEG_EXECUTABLE", "/usr/bin/ffmpeg");
  private static final String FFPROBE = System.getenv().getOrDefault("VIDEO_FFPROBE_EXECUTABLE", "/usr/bin/ffprobe");
  private static final String CLAMD_PORT = System.getenv("ILLAMHELP_PHOTO_SMOKE_CLAMD_PORT");

  @Autowired MediaService media;
  @Autowired MediaAutomatedModerationWorker worker;
  @Autowired MediaModerationService reviews;
  @Autowired JdbcClient jdbc;
  @Autowired PlatformTransactionManager transactions;
  @Autowired StorageService storage;
  @MockitoSpyBean ClamAvMediaScanner scanner;
  @MockitoSpyBean MediaDerivativeEncoder encoder;
  final UUID owner=UUID.randomUUID(), staff=UUID.randomUUID(), stranger=UUID.randomUUID();
  final AuthenticatedUser reviewer = new AuthenticatedUser(staff.toString(), "staff_" + staff.toString().substring(0,8),
      List.of("support"), "both", staff.toString());
  final String ownerName = "owner_" + owner.toString().substring(0,8);
  final byte[] bytes = {10,20,30,40};
  final HttpClient http = HttpClient.newHttpClient();
  final String web = "illamhelp-member-web";
  final String other = "illamhelp-member-android";

  @DynamicPropertySource static void settings(DynamicPropertyRegistry props) {
    props.add("illamhelp.video-ffmpeg-executable", () -> FFMPEG);
    props.add("illamhelp.video-ffprobe-executable", () -> FFPROBE);
    if (CLAMD_PORT != null) {
      props.add("illamhelp.clamav-host", () -> "127.0.0.1");
      props.add("illamhelp.clamav-port", () -> CLAMD_PORT);
    }
    props.add("illamhelp.minio-endpoint", () -> System.getenv("P12_S3"));
    props.add("illamhelp.minio-access-key", () -> System.getenv("MEDIA_ACCESS_KEY"));
    props.add("illamhelp.minio-secret-key", () -> System.getenv("MEDIA_SECRET_KEY"));
  }

  @BeforeEach void setup() {
    member(owner,ownerName,"Owner");
    member(staff,reviewer.publicUserId(),"Staff");
    database.update("UPDATE users SET role='support' WHERE id=?",staff);
    grantReview(staff, "verification", "moderation");
    member(stranger,"other_"+stranger.toString().substring(0,8),"Other");
    identity(owner,web);
    identity(stranger,other);
  }

  @AfterEach void clear() {
    for (String key : database.queryForList("SELECT object_key FROM media_assets WHERE owner_user_id=?",String.class,owner)) {
      storage.eraseVersionPage("illamhelp-quarantine", key);
    }
    for (var copy : database.queryForList("SELECT review_bucket, review_key FROM media_assets WHERE owner_user_id=? AND review_key IS NOT NULL",owner)) {
      storage.eraseVersionPage((String)copy.get("review_bucket"),(String)copy.get("review_key"));
    }
    database.update("DELETE FROM verification_requests WHERE user_id=?",owner);
    database.update("DELETE FROM notifications WHERE user_id=?",owner);
    database.update("DELETE FROM media_assets WHERE owner_user_id=?",owner);
    database.update("DELETE FROM jobs WHERE seeker_user_id=?",owner);
    database.update("DELETE FROM users WHERE id IN (?,?,?)",owner,staff,stranger);
  }

  private MediaService.UploadTicketResponse ticket(String purpose, String job, long length) throws Exception {
    String sha = HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes));
    return media.uploadTicket(owner.toString(),new MediaService.UploadTicketInput("video","video/mp4",length,sha,"sample.mp4",job,purpose));
  }

  private String upload(MediaService.UploadTicketResponse ticket) throws Exception {
    return upload(ticket, bytes);
  }

  private String upload(MediaService.UploadTicketResponse ticket, byte[] content) throws Exception {
    var put = HttpRequest.newBuilder(URI.create(ticket.uploadUrl())).PUT(HttpRequest.BodyPublishers.ofByteArray(content));
    ticket.requiredHeaders().forEach(put::header);
    var reply = http.send(put.build(),HttpResponse.BodyHandlers.discarding());
    assertThat(reply.statusCode()).isEqualTo(200);
    return reply.headers().firstValue("etag").orElseThrow();
  }

  private int count(String sql, Object... args) { return database.queryForObject(sql,Integer.class,args); }

  private void singleMediaAlert(String mediaId, String reason, String message) throws Exception {
    var response = get(web, "/notifications");
    assertThat(response.statusCode()).isEqualTo(200);
    assertThat(response.body()).doesNotContain("reviewer note", "quarantine", "review/", "versionId=", staff.toString());
    var items = json.readTree(response.body()).get("items");
    assertThat(items.size()).isOne();
    var alert = items.get(0);
    assertThat(alert.get("type").asText()).isEqualTo(reason == null ? "media_approved" : "media_rejected");
    assertThat(alert.get("body").asText()).isEqualTo(message);
    var data = json.createObjectNode().put("mediaId", mediaId);
    if (reason != null) data.put("reasonCode", reason);
    assertThat(alert.get("data")).isEqualTo(data);
    assertThat(json.readTree(get(other, "/notifications").body()).get("items").size()).isZero();
  }

  private AuthenticatedUser viewer(UUID id) {
    return new AuthenticatedUser(id.toString(),"fixture",List.of("both"),"both",id.toString());
  }

  private record JobCopy(boolean video, String mediaId, String jobId, String digest, byte[] preview, URI original) {}

  private byte[] download(String signedUrl) throws Exception {
    var request = HttpRequest.newBuilder(URI.create(signedUrl)).GET().build();
    var response = http.send(request, HttpResponse.BodyHandlers.ofByteArray());
    assertThat(response.statusCode()).isEqualTo(200);
    return response.body();
  }

  private void assertOriginalPrivate(URI original) throws Exception {
    var request = HttpRequest.newBuilder(original).GET().build();
    assertThat(http.send(request, HttpResponse.BodyHandlers.discarding()).statusCode()).isEqualTo(403);
  }

  private JobCopy pendingJobCopy(byte[] source, String contentType) throws Exception {
    UUID job = UUID.randomUUID();
    database.update("""
        INSERT INTO jobs(id,seeker_user_id,title,category,description,location_text,visibility)
        VALUES (?,?,'Repair a tap','Plumbing','Repair','Pune','public')
        """, job, owner);
    String hash = HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(source));
    var file = media.uploadTicket(owner.toString(), new MediaService.UploadTicketInput(
        contentType.split("/")[0], contentType, (long) source.length, hash, "sample", job.toString(), "job"));
    media.complete(owner.toString(), file.mediaId(), upload(file, source));
    // The full scanner harness supplies a disposable clamd on loopback. The
    // ordinary storage suite substitutes only its verdict, never the encoder.
    if (CLAMD_PORT == null) {
      org.mockito.Mockito.doReturn(new ClamAvMediaScanner.Screening(ClamAvMediaScanner.Result.CLEAN))
          .when(scanner).scan(org.mockito.ArgumentMatchers.any());
    }
    assertThat(worker.processNext().technicalApproved()).isOne();
    assertThat(worker.processNext().aiCompleted()).isOne();
    var preview = reviews.getModerationDetails(reviewer, file.mediaId(), null).media();
    byte[] displayed = download(preview.previewUrl());
    String digest = HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(displayed));
    assertThat(digest).isNotEqualTo(hash).isEqualTo(preview.checksumSha256());
    assertThat(media.listJobMedia(viewer(stranger), job.toString(), 25, null).items()).isEmpty();
    var original = URI.create(file.uploadUrl().split("[?]")[0]);
    assertOriginalPrivate(original);
    return new JobCopy(contentType.startsWith("video/"), file.mediaId(), job.toString(), digest, displayed, original);
  }

  private byte[] publishJobCopy(JobCopy copy) throws Exception {
    var approval = new MediaModerationService.ReviewMediaInput("approved", null, null, copy.digest(), copy.video());
    if (copy.video()) {
      var unconfirmed = new MediaModerationService.ReviewMediaInput("approved", null, null, copy.digest(), false);
      assertThatThrownBy(() -> reviews.reviewMedia(reviewer, copy.mediaId(), unconfirmed))
          .isInstanceOf(ApiException.class).hasMessageContaining("confirm video playback");
    }
    reviews.reviewMedia(reviewer, copy.mediaId(), approval);
    var listing = media.listJobMedia(viewer(stranger), copy.jobId(), 25, null).items();
    assertThat(listing).extracting(MediaService.PublicMediaRecord::id).containsExactly(copy.mediaId());
    var member = listing.getFirst();
    var published = download(member.downloadUrl());
    assertThat(published).isEqualTo(copy.preview());
    assertThat(member.fileSizeBytes()).isEqualTo((long) published.length);
    assertOriginalPrivate(copy.original());
    // Even the same checksum cannot authorise a replacement object version.
    database.update("UPDATE media_assets SET review_version='replacement' WHERE id=?::uuid", copy.mediaId());
    assertThat(media.listJobMedia(viewer(stranger), copy.jobId(), 25, null).items()).isEmpty();
    assertThatThrownBy(() -> reviews.reviewMedia(reviewer, copy.mediaId(), approval))
        .isInstanceOfSatisfying(ApiException.class, e -> assertThat(e.status().value()).isEqualTo(409));
    return published;
  }

  @Test
  @DisplayName("TC-MED-017-A Published JPEG retains upright pixels without GPS or device data")
  void publishesUprightJobPhotoWithoutPrivateTags(@TempDir Path directory) throws Exception {
    byte[] original = Files.readAllBytes(TaggedMediaFixtures.image(directory, "jpeg", 6, false));
    assertThat(new String(original, StandardCharsets.ISO_8859_1)).contains(TaggedMediaFixtures.MARKER, "Exif");
    byte[] published = publishJobCopy(pendingJobCopy(original, "image/jpeg"));
    assertThat(new String(published, StandardCharsets.ISO_8859_1)).doesNotContain(TaggedMediaFixtures.MARKER, "Exif");
    var pixels = ImageIO.read(new ByteArrayInputStream(published));
    assertThat(pixels.getWidth()).isEqualTo(48);
    assertThat(pixels.getHeight()).isEqualTo(96);
    assertThat(new Color(pixels.getRGB(10, 10)).getRed()).isGreaterThan(230);
    assertThat(new Color(pixels.getRGB(10, 85)).getBlue()).isGreaterThan(230);
  }

  @Test
  @DisplayName("TC-MED-017-A Published MP4 retains upright picture and audio without tags, captions or chapters")
  void publishesUprightJobVideoWithoutPrivateTracks(@TempDir Path directory) throws Exception {
    assumeTrue(Files.isExecutable(Path.of(FFMPEG)) && Files.isExecutable(Path.of(FFPROBE)), "FFmpeg tools required");
    var original = TaggedMediaFixtures.taggedVideo(directory, FFMPEG, FFPROBE);
    byte[] published = publishJobCopy(pendingJobCopy(Files.readAllBytes(original), "video/mp4"));
    assertThat(new String(published, StandardCharsets.ISO_8859_1)).doesNotContain(TaggedMediaFixtures.MARKER);
    var output = TaggedMediaFixtures.inspect(FFPROBE, Files.write(directory.resolve("published.mp4"), published));
    assertThat(output.toString()).doesNotContain("rotation", "location", "subtitle", TaggedMediaFixtures.MARKER);
    assertThat(output.path("chapters").size()).isZero();
    assertThat(output.path("streams").size()).isEqualTo(2);
    assertThat(output.at("/streams/0/width").asInt()).isEqualTo(64);
    assertThat(output.at("/streams/0/height").asInt()).isEqualTo(96);
    assertThat(output.at("/streams/1/codec_type").asText()).isEqualTo("audio");
  }

  @Test
  @DisplayName("TC-MED-017-A A visible address requires staff rejection even after metadata removal")
  void withholdsAddressPlacardAfterReview() throws Exception {
    var placard = new BufferedImage(320, 90, BufferedImage.TYPE_INT_RGB);
    var graphics = placard.createGraphics();
    try {
      graphics.setColor(Color.WHITE);
      graphics.setFont(new Font(Font.SANS_SERIF, Font.BOLD, 26));
      graphics.drawString("42 SAMPLE LANE", 20, 54);
    } finally {
      graphics.dispose();
    }
    var bytes = new ByteArrayOutputStream();
    assertThat(ImageIO.write(placard, "png", bytes)).isTrue();
    var copy = pendingJobCopy(bytes.toByteArray(), "image/png");
    var pixels = ImageIO.read(new ByteArrayInputStream(copy.preview()));
    // The address is baked into the pixels. Metadata removal alone cannot hide it.
    assertThat(java.util.Arrays.stream(pixels.getRGB(0, 0, 320, 90, null, 0, 320))
        .filter(pixel -> (pixel & 0xff) > 220).count()).isGreaterThan(200);
    var rejection = new MediaModerationService.ReviewMediaInput("rejected", "policy_private_information",
        "reviewer note", copy.digest(), false);
    var decision = reviews.reviewMedia(reviewer, copy.mediaId(), rejection);
    reviews.reviewMedia(reviewer, copy.mediaId(), rejection);
    singleMediaAlert(copy.mediaId(), "policy_private_information", decision.rejectionMessage());
    assertThat(decision.rejectionMessage()).contains("private information").doesNotContain("SAMPLE LANE", "reviewer note");
    assertThat(media.listJobMedia(viewer(stranger), copy.jobId(), 25, null).items()).isEmpty();
    assertThat(reviews.getModerationDetails(reviewer, copy.mediaId(), null).media().previewUrl()).isEmpty();
    assertOriginalPrivate(copy.original());
  }

  @Test void quotaAndExpiryRecoverBytesWithoutStartingModeration() throws Exception {
    assertThatThrownBy(() -> ticket("profile",null,104857601)).isInstanceOf(ApiException.class);
    for (int i=0; i<15; i++) ticket("profile",null,4);
    try (var threads = Executors.newVirtualThreadPerTaskExecutor()) {
      var race = new CountDownLatch(1);
      var replies = java.util.stream.IntStream.range(0,4).mapToObj(i -> threads.submit(() -> {
        race.await();
        try { ticket("profile",null,4); return 201; }
        catch (ApiException error) { return error.status().value(); }
      })).toList();
      race.countDown();
      var statuses = new java.util.ArrayList<Integer>();
      for (var result : replies) statuses.add(result.get(5,TimeUnit.SECONDS));
      assertThat(statuses).containsExactlyInAnyOrder(201,429,429,429);
    }
    assertThat(count("SELECT count(*) FROM moderation_jobs m JOIN media_assets a ON a.id=m.media_asset_id WHERE a.owner_user_id=?",owner)).isZero();
    database.update("UPDATE media_assets SET created_at=now()-interval '25 hours', upload_cleanup_after=now()-interval '1 minute' WHERE owner_user_id=?",owner);
    var sweeper = new AbandonedUploadCleanup(jdbc,storage);
    sweeper.sweep();
    assertThat(count("SELECT count(*) FROM media_assets WHERE owner_user_id=?",owner)).isZero();
    assertThat(count("SELECT count(*) FROM notifications WHERE user_id=?",owner)).isZero();
    var file = ticket("profile",null,4);
    upload(file);
    database.update("UPDATE media_assets SET created_at=now()-interval '25 hours', upload_cleanup_after=now()-interval '1 minute' WHERE id=?::uuid",file.mediaId());
    assertThatThrownBy(() -> media.complete(owner.toString(),file.mediaId(),null)).hasMessageContaining("expired");
    sweeper.sweep();
    assertThatThrownBy(() -> storage.headObject(file.bucketName(),file.objectKey())).isInstanceOf(software.amazon.awssdk.services.s3.model.S3Exception.class);
    assertThat(count("SELECT count(*) FROM media_assets WHERE owner_user_id=?",owner)).isZero();
  }

  @Test void cleanImagePublishesOnlyExactReviewedBytesAndAbandonedCopiesAreReaped() throws Exception {
    var image = new java.awt.image.BufferedImage(4,3,java.awt.image.BufferedImage.TYPE_INT_RGB);
    var data = new java.io.ByteArrayOutputStream();
    javax.imageio.ImageIO.write(image, "png", data);
    byte[] png = data.toByteArray();
    String hash = HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(png));
    var file = media.uploadTicket(owner.toString(),new MediaService.UploadTicketInput("image","image/png",(long)png.length,
        hash, "work.png",null,"profile"));
    var put = HttpRequest.newBuilder(URI.create(file.uploadUrl())).PUT(HttpRequest.BodyPublishers.ofByteArray(png));
    file.requiredHeaders().forEach(put::header);
    var upload = http.send(put.build(),HttpResponse.BodyHandlers.discarding());
    assertThat(upload.statusCode()).isEqualTo(200);
    media.complete(owner.toString(),file.mediaId(),upload.headers().firstValue("ETag").orElseThrow());
    org.mockito.Mockito.doReturn(new ClamAvMediaScanner.Screening(ClamAvMediaScanner.Result.CLEAN))
        .when(scanner).scan(org.mockito.ArgumentMatchers.any());
    assertThat(worker.processNext().technicalApproved()).isOne();
    assertThat(worker.processNext().aiCompleted()).isOne();
    var preview = reviews.getModerationDetails(reviewer,file.mediaId(),null).media();
    assertThat(preview.contentType()).isEqualTo("image/jpeg");
    assertThat(preview.checksumSha256()).isNotEqualTo(hash);
    byte[] displayed = http.send(HttpRequest.newBuilder(URI.create(preview.previewUrl())).GET().build(),
        HttpResponse.BodyHandlers.ofByteArray()).body();
    assertThat(HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(displayed))).isEqualTo(preview.checksumSha256());
    assertThat(media.listProfileMedia(viewer(owner),ownerName,25,null).items()).isEmpty();
    var approval = new MediaModerationService.ReviewMediaInput("approved", null, "reviewer note", preview.checksumSha256(), false);
    try (var pool = Executors.newVirtualThreadPerTaskExecutor()) {
      var first = pool.submit(() -> reviews.reviewMedia(reviewer, file.mediaId(), approval));
      var retry = pool.submit(() -> reviews.reviewMedia(reviewer, file.mediaId(), approval));
      assertThat(first.get(8, TimeUnit.SECONDS).id()).isEqualTo(retry.get(8, TimeUnit.SECONDS).id());
    }
    singleMediaAlert(file.mediaId(), null, "People with access can now see your photo or video.");
    var member = media.listProfileMedia(viewer(owner),ownerName,25,null).items().getFirst();
    assertThat(member.ownerUserId()).isEqualTo(ownerName);
    assertThat(member.profileUserId()).isEqualTo(ownerName);
    assertThat(member.downloadUrl()).doesNotContain("quarantine").contains("versionId=");
    assertThat(http.send(HttpRequest.newBuilder(URI.create(member.downloadUrl())).GET().build(),
        HttpResponse.BodyHandlers.ofByteArray()).body()).isEqualTo(displayed);
    database.update("UPDATE moderation_jobs SET details='{}' WHERE media_asset_id=?::uuid AND stage='human_review'",file.mediaId());
    assertThat(media.listProfileMedia(viewer(owner),ownerName,25,null).items()).isEmpty();
    String key = "review/" + UUID.randomUUID();
    var path = java.nio.file.Files.write(java.nio.file.Files.createTempFile("unbound",".jpg"), displayed);
    var lost = storage.storeReviewCopy(false,key,path,preview.checksumSha256(),preview.contentType(),displayed.length);
    java.nio.file.Files.delete(path);
    database.update("INSERT INTO media_copy_staging(object_key,bucket_name,cleanup_after) VALUES (?,?,now())",key,lost.bucket());
    new AbandonedUploadCleanup(jdbc,storage).sweep();
    assertThat(count("SELECT count(*) FROM media_copy_staging WHERE object_key=?",key)).isZero();
    assertThatThrownBy(() -> storage.headObject(lost.bucket(),key)).isInstanceOf(software.amazon.awssdk.services.s3.model.S3Exception.class);
    assertThat(http.send(HttpRequest.newBuilder(URI.create(member.downloadUrl())).GET().build(),
        HttpResponse.BodyHandlers.ofByteArray()).body()).isEqualTo(displayed);
  }

  @Test void twentyItemBatchKeepsOneFailureForRetryWithoutRepeatingNotices() throws Exception {
    database.update("""
        WITH uploads AS (
          INSERT INTO media_assets(owner_user_id,profile_user_id,purpose,kind,bucket_name,object_key,content_type,
            file_size_bytes,checksum_sha256,state)
          SELECT ?,?,'profile','image','illamhelp-quarantine','batch/'||n,'image/jpeg',3,repeat('a',64),'scanning'
          FROM generate_series(1,23) n RETURNING id)
        INSERT INTO moderation_jobs(media_asset_id,stage) SELECT id,'ai_review' FROM uploads
        """,owner,owner);
    var attempts = new java.util.concurrent.atomic.AtomicInteger();
    doAnswer(call -> {
      if (attempts.incrementAndGet() == 5) throw new IOException("fixture outage");
      return new ClamAvMediaScanner.Screening(ClamAvMediaScanner.Result.INFECTED);
    }).when(scanner).scan(org.mockito.ArgumentMatchers.any());
    var batch = new MediaModerationService.ProcessModerationInput(200);
    assertThat(reviews.processPendingJobs(reviewer,batch))
        .isEqualTo(new MediaModerationService.ProcessModerationResult(20,19,0,19,0,1));
    assertThat(count("SELECT count(*) FROM notifications WHERE user_id=? AND type='media_rejected'",owner)).isEqualTo(19);
    assertThat(database.update("""
        UPDATE moderation_jobs SET screening_available_at=now() WHERE status='pending' AND screening_attempts=1
          AND media_asset_id IN (SELECT id FROM media_assets WHERE owner_user_id=?)
        """,owner)).isOne();
    assertThat(reviews.processPendingJobs(reviewer,batch))
        .isEqualTo(new MediaModerationService.ProcessModerationResult(4,4,0,4,0,0));
    assertThat(reviews.processPendingJobs(reviewer,batch).selected()).isZero();
    assertThat(count("SELECT count(*) FROM notifications WHERE user_id=? AND type='media_rejected'",owner)).isEqualTo(23);
    assertThat(count("""
        SELECT count(DISTINCT data->>'mediaId') FROM notifications WHERE user_id=?
          AND type='media_rejected' AND data->>'reasonCode'='malware_detected'
        """, owner)).isEqualTo(23);
    assertThat(count("SELECT count(*) FROM media_assets WHERE owner_user_id=? AND state='rejected' AND review_key IS NULL", owner)).isEqualTo(23);
    String id=database.queryForObject("SELECT id::text FROM media_assets WHERE owner_user_id=? LIMIT 1",String.class,owner);
    assertThat(reviews.getModerationDetails(reviewer,id,null).media().previewUrl()).isEmpty();
    assertThatThrownBy(() -> reviews.reviewMedia(reviewer,id,
        new MediaModerationService.ReviewMediaInput("approved",null,null,"a".repeat(64), false))).isInstanceOf(ApiException.class);
  }

  private void queueTechnicalCheck(String contentType, long size) {
    database.update("""
        WITH item AS (
          INSERT INTO media_assets(owner_user_id,profile_user_id,purpose,kind,bucket_name,object_key,content_type,
            file_size_bytes,checksum_sha256,state)
          VALUES (?,?,'profile','image','illamhelp-quarantine','early',?,?,repeat('a',64),'scanning') RETURNING id)
        INSERT INTO moderation_jobs(media_asset_id,stage) SELECT id,'technical_validation' FROM item
        """,owner,owner,contentType,size);
  }

  @ParameterizedTest @CsvSource({"image/jpeg,0,technical_size_out_of_bounds",
      "application/pdf,100,technical_unsupported_content_type"})
  void earlyTechnicalRejectionNotifiesOnlyOnce(String contentType, long size, String reason) throws Exception {
    queueTechnicalCheck(contentType, size);
    assertThat(worker.processNext().technicalRejected()).isOne();
    assertThat(worker.processNext().selected()).isFalse();
    var asset = media.listMine(owner.toString(),25,null).items().getFirst();
    assertThat(asset.rejectionReasonCode()).isEqualTo(reason);
    singleMediaAlert(asset.id(), reason, asset.rejectionMessage());
  }

  @Test void queuedTechnicalCheckCannotOverwriteANewerDecisionOrSendARejection() throws Exception {
    queueTechnicalCheck("image/jpeg", 0);
    try (var pool = Executors.newVirtualThreadPerTaskExecutor()) {
      var attempt = new TransactionTemplate(transactions).execute(status -> {
        // The claim sees 'scanning'. Commit another decision after the worker reaches this row.
        int blocker = database.queryForObject("""
            UPDATE media_assets SET state='human_review_pending' WHERE owner_user_id=? RETURNING pg_backend_pid()
            """, Integer.class, owner);
        var work = pool.submit(worker::processNext);
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(5);
        while (!work.isDone() && System.nanoTime() < deadline) {
          if (count("SELECT count(*) FROM pg_locks WHERE NOT granted AND ? = ANY(pg_blocking_pids(pid))", blocker) > 0) {
            return work;
          }
          java.util.concurrent.locks.LockSupport.parkNanos(TimeUnit.MILLISECONDS.toNanos(20));
        }
        throw new AssertionError("Worker did not reach the pending decision");
      });
      assertThat(attempt.get(5, TimeUnit.SECONDS).technicalRejected()).isZero();
    }
    assertThat(count("SELECT count(*) FROM media_assets WHERE owner_user_id=? AND state='human_review_pending'", owner)).isOne();
    assertThat(count("SELECT count(*) FROM notifications WHERE user_id=?", owner)).isZero();
  }

  @ParameterizedTest
  @DisplayName("TC-MOD-002-A TC-MOD-007-A TC-MOD-011-A Only verified overlong videos receive one technical rejection")
  @CsvSource({"profile,59,1", "job,60,1", "profile,61,60", "job,61,1", "verification_document,61,1"})
  void enforcesSourceVideoDuration(String purpose, int seconds, int fps, @TempDir Path directory) throws Exception {
    assumeTrue(Files.isExecutable(Path.of(FFMPEG)) && Files.isExecutable(Path.of(FFPROBE)), "FFmpeg tools required");
    var path = directory.resolve("upload.mp4");
    VideoContentScanner.run(List.of(FFMPEG, "-nostdin", "-v", "error", "-f", "lavfi", "-i",
        "color=c=red:s=96x64:r=" + fps + ":d=" + seconds, "-an", "-c:v", "libx264", path.toString()), 15, false);
    byte[] source = Files.readAllBytes(path);
    String hash = HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(source));
    UUID job = null;
    if ("job".equals(purpose)) {
      job = UUID.randomUUID();
      database.update("""
          INSERT INTO jobs(id,seeker_user_id,title,category,description,location_text,visibility)
          VALUES (?,?,'Repair a tap','Plumbing','Repair','Pune','public')
          """, job, owner);
    }
    var file = media.uploadTicket(owner.toString(), new MediaService.UploadTicketInput(
        "video", "video/mp4", (long) source.length, hash, "sample.mp4", job == null ? null : job.toString(), purpose));
    String id = file.mediaId();
    String etag = upload(file, source);
    media.complete(owner.toString(), id, etag);
    if (CLAMD_PORT == null) {
      org.mockito.Mockito.doReturn(new ClamAvMediaScanner.Screening(ClamAvMediaScanner.Result.CLEAN))
          .when(scanner).scan(org.mockito.ArgumentMatchers.any());
    }
    assertThat(worker.processNext().technicalApproved()).isOne();
    var outcome = worker.processNext();
    var asset = media.listMine(owner.toString(), 25, null).items().getFirst();
    assertThat(worker.processNext().selected()).isFalse();
    assertOriginalPrivate(URI.create(file.uploadUrl().split("[?]")[0]));
    assertThat(media.listProfileMedia(viewer(owner), ownerName, 25, null).items()).isEmpty();
    if (job != null) assertThat(media.listJobMedia(viewer(stranger), job.toString(), 25, null).items()).isEmpty();
    if (seconds <= 60) {
      assertThat(outcome.aiCompleted()).isOne();
      assertThat(asset.state()).isEqualTo("human_review_pending");
      assertThat(asset.rejectionReasonCode()).isNull();
      assertThat(reviews.getModerationDetails(reviewer, id, null).media().previewUrl()).contains("versionId=");
      assertThat(count("SELECT count(*) FROM notifications WHERE user_id=?", owner)).isZero();
      return;
    }
    String reason = "technical_video_too_long";
    String message = "This video is longer than 60 seconds. Trim it to 60 seconds or less and upload it again.";
    assertThat(outcome.technicalRejected()).isOne();
    assertThat(asset.state()).isEqualTo("rejected");
    assertThat(asset.rejectionReasonCode()).isEqualTo(reason);
    assertThat(asset.rejectionMessage()).isEqualTo(message);
    assertThat(asset.appealEligible()).isFalse();
    assertThat(media.complete(owner.toString(), id, etag).rejectionReasonCode()).isEqualTo(reason);
    assertThatThrownBy(() -> media.requestReview(owner.toString(), id))
        .isInstanceOfSatisfying(ApiException.class, e -> assertThat(e.status().value()).isEqualTo(409));
    assertThat(count("""
        SELECT count(*) FROM moderation_jobs WHERE media_asset_id=?::uuid AND stage='ai_review'
          AND status='rejected' AND reason_code=? AND completed_at IS NOT NULL
        """, id, reason)).isOne();
    assertThat(count("SELECT count(*) FROM moderation_jobs WHERE media_asset_id=?::uuid AND stage='human_review'", id)).isZero();
    assertThat(count("""
        SELECT count(*) FROM media_assets WHERE id=?::uuid AND review_key IS NULL AND screened_sha256 IS NULL
          AND moderation_reason_codes=ARRAY[?::text]
        """, id, reason)).isOne();
    if ("verification_document".equals(purpose)) {
      assertThat(media.listVerificationDocuments(owner.toString(), 25, null).items().getFirst().rejectionMessage())
          .isEqualTo(message);
      assertThatThrownBy(() -> reviews.getModerationDetails(reviewer, id, null)).isInstanceOf(ApiException.class);
    } else {
      assertThat(reviews.getModerationDetails(reviewer, id, null).media().previewUrl()).isEmpty();
    }
    singleMediaAlert(id, reason, message);
  }

  @ParameterizedTest
  @ValueSource(booleans = {false, true})
  void incompleteScreeningAndReplayPreservePrivateJobAndVerificationAudiences(boolean limitExceeded) throws Exception {
    UUID job=UUID.randomUUID();
    database.update("""
        INSERT INTO jobs(id,seeker_user_id,title,category,description,location_text,visibility)
        VALUES (?,?,'Fix the sink','Plumbing','Repair','Pune','connections_only')
        """,job,owner);
    var file=ticket("job",job.toString(),bytes.length);
    String etag=upload(file);
    // Knowing the object key or the PUT URL never grants an unsigned GET.
    var unsigned = URI.create(file.uploadUrl().split("[?]")[0]);
    assertThat(http.send(HttpRequest.newBuilder(unsigned).GET().build(), HttpResponse.BodyHandlers.discarding()).statusCode()).isEqualTo(403);
    try (var threads=Executors.newVirtualThreadPerTaskExecutor()) {
      var first=threads.submit(() -> media.complete(owner.toString(),file.mediaId(),etag));
      var second=threads.submit(() -> media.complete(owner.toString(),file.mediaId(),etag));
      assertThat(first.get(8,TimeUnit.SECONDS).id()).isEqualTo(second.get(8,TimeUnit.SECONDS).id());
    }
    assertThatThrownBy(() -> media.complete(owner.toString(),file.mediaId(),"different")).isInstanceOf(ApiException.class);
    assertThat(count("SELECT count(*) FROM moderation_jobs WHERE media_asset_id=?::uuid",file.mediaId())).isOne();
    assertThat(count("SELECT count(*) FROM audit_events WHERE event_type='media_upload_completed' AND actor_user_id=?",owner)).isOne();
    assertThat(media.listJobMedia(viewer(owner),job.toString(),25,null).items()).isEmpty();
    assertThat(worker.processNext().technicalApproved()).isOne();
    var started=new CountDownLatch(1);
    var resume=new CountDownLatch(1);
    doAnswer(inv -> {
      started.countDown();
      resume.await(20, TimeUnit.SECONDS);
      if (limitExceeded) return new ClamAvMediaScanner.Screening(ClamAvMediaScanner.Result.UNVERIFIED);
      throw new IOException("scanner unavailable");
    })
        .when(scanner).scan(org.mockito.ArgumentMatchers.any());
    try (var threads=Executors.newVirtualThreadPerTaskExecutor()) {
      var scanning=threads.submit(worker::processNext);
      try {
        assertThat(started.await(5,TimeUnit.SECONDS)).isTrue();
        assertThat(worker.processNext().selected()).isFalse();
        database.update("""
            WITH videos AS (
              INSERT INTO media_assets(owner_user_id,job_id,purpose,kind,bucket_name,object_key,content_type,file_size_bytes,checksum_sha256,state)
              SELECT ?,?,'job','video','illamhelp-quarantine','p15-backlog/'||n,'video/mp4',4,repeat('a',64),'scanning'
              FROM generate_series(1,64) n RETURNING id)
            INSERT INTO moderation_jobs(media_asset_id,stage) SELECT id,'ai_review' FROM videos
            """,owner,job);
        assertThatThrownBy(() -> ticket("profile", null, 4))
            .isInstanceOfSatisfying(ApiException.class, error -> assertThat(error.status().value()).isEqualTo(429));
        // Public media waiting for review must leave the separate private document workflow available.
        assertThat(ticket("verification_document", null, 4).mediaId()).isNotBlank();
        long start=System.nanoTime();
        for(int read=0;read<20;read++) assertThat(get(web,"/jobs/discover?sort=newest").statusCode()).isEqualTo(200);
        assertThat(post(web,"/jobs/"+job+"/booking/cancel").statusCode()).isEqualTo(201);
        System.out.printf("P15 blocked scanner with 64 queued videos: 20 Discover reads and booking cancellation in %.3fs%n",(System.nanoTime()-start)/1e9);
        assertThat(count("SELECT count(*) FROM moderation_jobs m JOIN media_assets a ON a.id=m.media_asset_id WHERE a.owner_user_id=? AND a.object_key LIKE 'p15-backlog/%' AND m.status='pending'",owner)).isEqualTo(64);
      } finally {
        resume.countDown();
        database.update("DELETE FROM media_assets WHERE owner_user_id=? AND object_key LIKE 'p15-backlog/%'",owner);
      }
      assertThat(scanning.get(5,TimeUnit.SECONDS).errors()).isOne();
    }
    assertThat(media.listJobMedia(viewer(owner),job.toString(),25,null).items()).isEmpty();
    for(int retry=0;retry<3;retry++) {
      database.update("UPDATE moderation_jobs SET screening_available_at=now() WHERE media_asset_id=?::uuid",file.mediaId());
      worker.processNext();
    }
    assertThat(count("SELECT count(*) FROM moderation_jobs WHERE media_asset_id=?::uuid AND status='error' AND reason_code='scanner_unavailable'",file.mediaId())).isOne();
    assertThat(count("SELECT count(*) FROM notifications WHERE user_id=? AND type='media_rejected'", owner)).isZero();
    var withheld=reviews.getModerationDetails(reviewer,file.mediaId(),null).media();
    assertThat(withheld.previewUrl()).isEmpty();
    var override=new MediaModerationService.ReviewMediaInput("approved",null,null,"a".repeat(64), false);
    assertThatThrownBy(() -> reviews.reviewMedia(reviewer,file.mediaId(),override)).isInstanceOf(ApiException.class);
    org.mockito.Mockito.doReturn(new ClamAvMediaScanner.Screening(ClamAvMediaScanner.Result.CLEAN,
        java.util.Map.of("videoFrames","contact_candidate","videoFlaggedSeconds","35.20","videoContactSecond","35")))
        .when(scanner).scan(org.mockito.ArgumentMatchers.any());
    // Use deterministic output bytes here. The encoder suite exercises real tagged video.
    doAnswer(call -> {
      java.nio.file.Path path=call.getArgument(0);
      byte[] clean={5,20,30,45};
      var output=java.nio.file.Files.write(path.resolveSibling("review.mp4"),clean);
      return new MediaDerivativeEncoder.Derivative(output,"video/mp4",clean.length,
          HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(clean)));
    }).when(encoder).encode(org.mockito.ArgumentMatchers.any(),org.mockito.ArgumentMatchers.eq("video/mp4"));
    database.update("UPDATE moderation_jobs SET screening_available_at=now() WHERE media_asset_id=?::uuid",file.mediaId());
    assertThat(worker.processNext().aiCompleted()).isOne();
    var preview=reviews.getModerationDetails(reviewer,file.mediaId(),null).media();
    assertThat(preview.previewUrl()).contains("versionId=").doesNotContain("quarantine");
    assertThatThrownBy(() -> reviews.reviewMedia(reviewer,file.mediaId(),override)).isInstanceOf(ApiException.class);
    var reject=new MediaModerationService.ReviewMediaInput("rejected","policy_contact_details","reviewer note",preview.checksumSha256(), true);
    var decision = reviews.reviewMedia(reviewer,file.mediaId(),reject);
    assertThat(reviews.reviewMedia(reviewer,file.mediaId(),reject)).isEqualTo(decision);
    singleMediaAlert(file.mediaId(), "policy_contact_details", "This video shows contact details near 0:35. Cover them and upload it again.");
    assertThatThrownBy(() -> reviews.reviewMedia(reviewer,file.mediaId(),override)).isInstanceOf(ApiException.class);
    assertThat(media.listJobMedia(viewer(owner),job.toString(),25,null).items()).isEmpty();
    assertThat(http.send(HttpRequest.newBuilder(unsigned).GET().build(), HttpResponse.BodyHandlers.discarding()).statusCode()).isEqualTo(403);
    var privateFile=ticket("profile",null,bytes.length);
    media.complete(owner.toString(),privateFile.mediaId(),upload(privateFile));
    var document=ticket("verification_document",null,bytes.length);
    media.complete(owner.toString(),document.mediaId(),upload(document));
    assertThat(media.listMine(owner.toString(),25,null).items()).filteredOn(asset -> file.mediaId().equals(asset.id()))
        .singleElement().satisfies(record -> assertThat(record.rejectionMessage()).contains("video","0:35").doesNotContain("reviewer note"));
    for(int i=0;i<4;i++) assertThat(worker.processNext().processed()).isOne();
    var profile=reviews.getModerationDetails(reviewer,privateFile.mediaId(),null).media();
    reviews.reviewMedia(reviewer,privateFile.mediaId(),new MediaModerationService.ReviewMediaInput(
        "approved",null,null,profile.checksumSha256(), true));
    assertThatThrownBy(() -> reviews.getModerationDetails(reviewer,document.mediaId(),null)).isInstanceOf(ApiException.class);
    assertThatThrownBy(() -> reviews.reviewMedia(reviewer,document.mediaId(),override)).isInstanceOf(ApiException.class);
    UUID request=UUID.randomUUID();
    database.update("INSERT INTO verification_requests(id,user_id,document_type,document_media_ids) VALUES (?,?,'identity',ARRAY[?::uuid])",
        request,owner,document.mediaId());
    assignReview(request, staff);
    assertThat(reviews.getModerationDetails(reviewer,document.mediaId(),request.toString()).media().previewUrl())
        .contains("illamhelp-private","versionId=");
    assertThat(count("SELECT count(*) FROM notifications WHERE user_id=? AND data->>'mediaId'=?", owner, document.mediaId())).isZero();
    assertThatThrownBy(() -> reviews.getModerationDetails(reviewer,document.mediaId(),UUID.randomUUID().toString()))
        .isInstanceOf(ApiException.class);
    var approved=media.listProfileMedia(viewer(owner),ownerName,25,null).items();
    assertThat(approved).extracting(MediaService.PublicMediaRecord::id).containsExactly(privateFile.mediaId());
    assertThatThrownBy(() -> media.listProfileMedia(viewer(stranger),ownerName,25,null)).isInstanceOf(ApiException.class);
    var range=HttpRequest.newBuilder(URI.create(approved.getFirst().downloadUrl())).header("Range","bytes=1-2").build();
    assertThat(http.send(range,HttpResponse.BodyHandlers.ofByteArray()).body()).containsExactly(20,30);
  }
}
