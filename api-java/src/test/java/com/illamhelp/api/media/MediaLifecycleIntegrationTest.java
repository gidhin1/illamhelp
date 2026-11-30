package com.illamhelp.api.media;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.doAnswer;

import com.illamhelp.api.MemberHttpContract;
import com.illamhelp.api.common.ApiException;
import com.illamhelp.api.common.AuthenticatedUser;
import com.illamhelp.api.storage.StorageService;
import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.security.MessageDigest;
import java.util.HexFormat;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;

@EnabledIfEnvironmentVariable(named="PEOPLE_TEST_DB_PORT", matches="[0-9]+")
@EnabledIfEnvironmentVariable(named="P12_S3", matches="http://127[.]0[.]0[.]1:[0-9]+")
class MediaLifecycleIntegrationTest extends MemberHttpContract {
  @Autowired MediaService media;
  @Autowired MediaAutomatedModerationWorker worker;
  @Autowired MediaModerationService reviews;
  @Autowired JdbcClient jdbc;
  @Autowired StorageService storage;
  @MockitoSpyBean ClamAvMediaScanner scanner;
  final UUID owner=UUID.randomUUID(), staff=UUID.randomUUID();
  final byte[] bytes = {10,20,30,40};
  final HttpClient http = HttpClient.newHttpClient();
  final String web = "illamhelp-member-web";

  @DynamicPropertySource static void settings(DynamicPropertyRegistry props) {
    props.add("illamhelp.minio-endpoint", () -> System.getenv("P12_S3"));
    props.add("illamhelp.minio-access-key", () -> System.getenv("MEDIA_ACCESS_KEY"));
    props.add("illamhelp.minio-secret-key", () -> System.getenv("MEDIA_SECRET_KEY"));
  }

  @BeforeEach void setup() {
    member(owner,"owner_"+owner.toString().substring(0,8),"Owner");
    member(staff,"staff_"+staff.toString().substring(0,8),"Staff");
    identity(owner,web);
  }

  @AfterEach void clear() {
    for (String key : database.queryForList("SELECT object_key FROM media_assets WHERE owner_user_id=?",String.class,owner)) {
      storage.eraseVersionPage("illamhelp-quarantine", key);
    }
    database.update("DELETE FROM notifications WHERE user_id=?",owner);
    database.update("DELETE FROM media_assets WHERE owner_user_id=?",owner);
    database.update("DELETE FROM jobs WHERE seeker_user_id=?",owner);
    database.update("DELETE FROM users WHERE id IN (?,?)",owner,staff);
  }

  private MediaService.UploadTicketResponse ticket(String purpose, String job, long length) throws Exception {
    String sha = HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes));
    return media.uploadTicket(owner.toString(),new MediaService.UploadTicketInput("video","video/mp4",length,sha,"sample.mp4",job,purpose));
  }

  private String upload(MediaService.UploadTicketResponse ticket) throws Exception {
    var put = HttpRequest.newBuilder(URI.create(ticket.uploadUrl())).PUT(HttpRequest.BodyPublishers.ofByteArray(bytes));
    ticket.requiredHeaders().forEach(put::header);
    var reply = http.send(put.build(),HttpResponse.BodyHandlers.discarding());
    assertThat(reply.statusCode()).isEqualTo(200);
    return reply.headers().firstValue("etag").orElseThrow();
  }

  private int count(String sql, Object... args) { return database.queryForObject(sql,Integer.class,args); }

  private AuthenticatedUser viewer(UUID id) {
    return new AuthenticatedUser(id.toString(),"fixture",null,List.of("both"),"both",id.toString());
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
    var file = ticket("profile",null,4);
    upload(file);
    database.update("UPDATE media_assets SET created_at=now()-interval '25 hours', upload_cleanup_after=now()-interval '1 minute' WHERE id=?::uuid",file.mediaId());
    assertThatThrownBy(() -> media.complete(owner.toString(),file.mediaId(),null)).hasMessageContaining("expired");
    sweeper.sweep();
    assertThatThrownBy(() -> storage.headObject(file.bucketName(),file.objectKey())).isInstanceOf(software.amazon.awssdk.services.s3.model.S3Exception.class);
    assertThat(count("SELECT count(*) FROM media_assets WHERE owner_user_id=?",owner)).isZero();
  }

  @Test void scannerOutageAndReplayPreservePrivateJobAndVerificationAudiences() throws Exception {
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
    doAnswer(inv -> { started.countDown(); resume.await(20,TimeUnit.SECONDS); throw new IOException("scanner unavailable"); })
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
    var reject=new MediaModerationService.ReviewMediaInput("rejected","fixture","reviewer note");
    reviews.reviewMedia(staff.toString(),file.mediaId(),reject);
    reviews.reviewMedia(staff.toString(),file.mediaId(),reject);
    assertThat(count("SELECT count(*) FROM notifications WHERE user_id=? AND type='media_rejected'",owner)).isOne();
    assertThatThrownBy(() -> reviews.reviewMedia(staff.toString(),file.mediaId(),new MediaModerationService.ReviewMediaInput("approved",null,null))).isInstanceOf(ApiException.class);
    assertThat(media.listJobMedia(viewer(owner),job.toString(),25,null).items()).isEmpty();
    assertThat(http.send(HttpRequest.newBuilder(unsigned).GET().build(), HttpResponse.BodyHandlers.discarding()).statusCode()).isEqualTo(403);
    var privateFile=ticket("profile",null,bytes.length);
    media.complete(owner.toString(),privateFile.mediaId(),upload(privateFile));
    var document=ticket("verification_document",null,bytes.length);
    media.complete(owner.toString(),document.mediaId(),upload(document));
    database.update("UPDATE media_assets SET state='approved' WHERE id IN (?::uuid,?::uuid)",privateFile.mediaId(),document.mediaId());
    var approved=media.listProfileMedia(viewer(owner),owner.toString(),25,null).items();
    assertThat(approved).extracting(MediaService.PublicMediaRecord::id).containsExactly(privateFile.mediaId());
    assertThatThrownBy(() -> media.listProfileMedia(viewer(staff),owner.toString(),25,null)).isInstanceOf(ApiException.class);
    var range=HttpRequest.newBuilder(URI.create(approved.getFirst().downloadUrl())).header("Range","bytes=1-2").build();
    assertThat(http.send(range,HttpResponse.BodyHandlers.ofByteArray()).body()).containsExactly(20,30);
  }
}
