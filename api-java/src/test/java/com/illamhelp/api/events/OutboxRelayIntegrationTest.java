package com.illamhelp.api.events;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.google.protobuf.StringValue;
import com.illamhelp.api.config.AppProperties;
import com.illamhelp.api.jobs.JobSearchProjection;
import com.illamhelp.api.jobs.JobsSearchService;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import io.nats.client.Message;
import io.nats.client.Nats;
import java.net.URI;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.function.BooleanSupplier;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.client.RestClient;

@EnabledIfEnvironmentVariable(named="P13_NATS_URL",matches=".+")
class OutboxRelayIntegrationTest {
  private final String searchUrl = System.getenv("P13_SEARCH_URL");
  private final String natsUrl = System.getenv("P13_NATS_URL");
  private final String index = "jobs-"+UUID.randomUUID();
  private final UUID owner = UUID.randomUUID();
  private final RestClient http = RestClient.create();
  private JdbcTemplate db;
  private OutboxQueue queue;
  private JobSearchProjection projection;

  private JetStreamRelay relay() {
    return new JetStreamRelay(queue,projection,new SimpleMeterRegistry(),natsUrl,"","");
  }

  private void post(UUID id) {
    db.update("""
        INSERT INTO jobs(id,seeker_user_id,title,category,description,location_text,location_label)
        VALUES (?,?,'Garden work','Gardening','private instructions','exact address','Pune')
        """,id,owner);
  }

  private long count(String sql) { return db.queryForObject(sql,Long.class); }

  private Map<?,?> doc(String target, UUID job) {
    return http.get().uri(searchUrl+"/"+target+"/_doc/"+job).retrieve().body(Map.class);
  }

  private void expire(OutboxQueue.Claim claim) {
    db.update("UPDATE internal_event_outbox SET available_at=now() WHERE id=?",claim.id());
  }

  private static void until(BooleanSupplier test, int seconds) throws Exception {
    long end = System.nanoTime()+Duration.ofSeconds(seconds).toNanos();
    while (!test.getAsBoolean()) {
      if (System.nanoTime()>=end) throw new AssertionError("Timed out waiting for convergence");
      Thread.sleep(100);
    }
  }

  private void rebuild(String action, String target, boolean expectSuccess) throws Exception {
    var command = new ProcessBuilder("python3","../scripts/job-search-rebuild.py",action,target,
        "docker","exec","-i",System.getenv("P13_DB"),"psql","-U","postgres","-d","relay_contract");
    command.environment().put("OPENSEARCH_URL",searchUrl);
    command.environment().put("OPENSEARCH_INDEX_JOBS",index);
    command.environment().remove("OPENSEARCH_USERNAME");
    int code = command.inheritIO().start().waitFor();
    assertThat(code==0).isEqualTo(expectSuccess);
  }

  @Test void reproducesCrashWindowsAndRebuildsThroughLiveAliases() throws Exception {
    assertThat(URI.create(searchUrl).getHost()).isEqualTo("127.0.0.1");
    assertThat(URI.create(natsUrl).getHost()).isEqualTo("127.0.0.1");
    var data = new DriverManagerDataSource("jdbc:postgresql://127.0.0.1:"+System.getenv("PEOPLE_TEST_DB_PORT")
        +"/relay_contract","postgres",System.getenv("PEOPLE_TEST_DB_PASSWORD"));
    Flyway.configure().dataSource(data).load().migrate();
    db = new JdbcTemplate(data);
    var jdbc = JdbcClient.create(data);
    queue = new OutboxQueue(jdbc);
    var props = mock(AppProperties.class);
    when(props.openSearchEnabled()).thenReturn(true);
    when(props.openSearchUrl()).thenReturn(searchUrl);
    when(props.openSearchIndexJobs()).thenReturn(index);
    var search = new JobsSearchService(props,RestClient.builder());
    projection = new JobSearchProjection(jdbc,search);
    assertThatThrownBy(() -> projection.refresh(UUID.randomUUID()))
        .isInstanceOf(IllegalStateException.class).hasMessage("Missing job search projection");
    db.update("INSERT INTO users(id,username,role) VALUES (?,'relay_fixture','both')", owner);
    var tx = new TransactionTemplate(new DataSourceTransactionManager(data));
    tx.executeWithoutResult(status -> { post(UUID.randomUUID()); status.setRollbackOnly(); });
    assertThat(count("SELECT count(*) FROM internal_event_outbox")).isZero();

    UUID job = UUID.randomUUID();
    post(job);
    var first = relay();
    first.connect();
    var abandoned = queue.claim().getFirst();
    assertThat(queue.claim()).isEmpty();
    first.publish(abandoned);
    first.close(); // Broker accepted it. No PostgreSQL success mark.
    expire(abandoned);
    var restarted = relay();
    restarted.connect();
    var retry = queue.claim().getFirst();
    assertThat(retry.id()).isEqualTo(abandoned.id());
    assertThat(queue.published(abandoned)).isFalse();
    restarted.publish(retry);
    assertThat(queue.published(retry)).isTrue();

    Message delivery = restarted.fetch().getFirst();
    assertThat(delivery.getHeaders().getFirst("IllamHelp-Order")).isEqualTo(Long.toString(retry.order()));
    assertThat(StringValue.parseFrom(delivery.getData()).getValue()).isEqualTo(job.toString());
    projection.refresh(job);
    restarted.close(); // OpenSearch committed. No durable consumer acknowledgement.
    var resumed = relay();
    resumed.connect();
    try (var probe = Nats.connect(natsUrl)) {
      assertThat(probe.jetStreamManagement().getStreamInfo(JetStreamRelay.STREAM).getStreamState().getMsgCount()).isOne();
      Message redelivery = null;
      long deadline = System.nanoTime()+Duration.ofSeconds(45).toNanos();
      while (redelivery==null && System.nanoTime()<deadline) {
        var messages = resumed.fetch();
        if (!messages.isEmpty()) redelivery=messages.getFirst();
      }
      assertThat(redelivery).isNotNull();
      assertThat(redelivery.metaData().deliveredCount()).isGreaterThan(1);
      resumed.consume(redelivery);
      assertThat(doc(index,job).get("_version")).isEqualTo(1);

      // Verify both media signals reach the stream in order and retain only the opaque media ID.
      String media = UUID.randomUUID().toString();
      byte[] reference = illamhelp.internal.events.MediaEvents.MediaChanged.newBuilder().setMediaId(media).build().toByteArray();
      for (String subject : List.of("internal.media.upload_ticket_issued","internal.media.upload_completed")) {
        db.update("""
            INSERT INTO internal_event_outbox(event_name,payload_json,payload_protobuf)
            VALUES (?,jsonb_build_object('mediaId',?::text),?)
            """,subject,media,reference);
      }
      for (String subject : List.of("internal.media.upload_ticket_issued","internal.media.upload_completed")) {
        var mediaClaim = queue.claim();
        assertThat(mediaClaim).hasSize(1);
        var item = mediaClaim.getFirst();
        assertThat(item.subject()).isEqualTo(subject);
        resumed.publish(item);
        resumed.publish(item);
        assertThat(queue.published(item)).isTrue();
        var stored = probe.jetStreamManagement().getLastMessage(JetStreamRelay.STREAM,subject);
        assertThat(stored.getData()).isEqualTo(reference);
      }
      assertThat(probe.jetStreamManagement().getStreamInfo(JetStreamRelay.STREAM).getStreamState().getMsgCount()).isEqualTo(3);
      // Restriction, closure and permanent deletion arrive while the consumer is down.
      String shadow = index+"-candidate";
      rebuild("attach",shadow,true);
      rebuild("switch",shadow,false);
      rebuild("replay",shadow,true);
      db.update("UPDATE jobs SET visibility='connections_only' WHERE id=?",job);
      projection.refresh(job);
      assertThat(doc(index,job).get("_source")).isEqualTo(Map.of("active",false));
      db.update("UPDATE jobs SET visibility='public',status='closed' WHERE id=?",job);
      projection.refresh(job);
      assertThat(doc(shadow,job).get("_source")).isEqualTo(Map.of("active",false));
      db.update("DELETE FROM jobs WHERE id=?",job);
      // Redeliver the original bytes after erasure. Neither index may regain the old document.
      probe.jetStream().publish(JetStreamRelay.JOBS, delivery.getData());
      resumed.consume(resumed.fetch().getFirst());
      assertThat(doc(index,job).get("_source")).isEqualTo(Map.of("active",false));
      assertThat(doc(shadow,job).get("_version")).isEqualTo(4);
      var stale= http.put().uri(searchUrl+"/"+shadow+"/_doc/"+job+"?version_type=external&version=1")
          .body(Map.of("active",true)).exchange((req,res) -> res.getStatusCode().value());
      assertThat(stale).isEqualTo(409);

      // One failing aggregate exhausts its retries while another can still publish.
      db.update("""
          UPDATE internal_event_outbox SET event_name='unrouted.fixture'
          WHERE id=(SELECT id FROM internal_event_outbox WHERE status='pending' ORDER BY delivery_order LIMIT 1)
          """);
      var poison = queue.claim().getFirst();
      for (int i=0;i<8;i++) {
        resumed.deliver(poison);
        if (i<7) {
          assertThat(queue.claim()).isEmpty();
          expire(poison);
          poison=queue.claim().getFirst();
        }
      }
      assertThat(count("SELECT count(*) FROM internal_event_outbox WHERE status='failed'")).isOne();
      // A missing broker delivery must also be repairable from a snapshot of current heads.
      UUID missing = UUID.randomUUID();
      post(missing);
      db.update("UPDATE internal_event_outbox SET status='published',published_at=now() WHERE aggregate_key=?",missing.toString());
      UUID hot=UUID.randomUUID();
      post(hot);
      var unrelated=queue.claim().getFirst();
      resumed.publish(unrelated);
      assertThat(queue.published(unrelated)).isTrue();
      db.update("UPDATE internal_event_outbox SET event_name='internal.jobs.changed',status='pending',attempt_count=0,available_at=now() WHERE id=?",poison.id());
      for (int i=0;i<48;i++) db.update("UPDATE jobs SET title=? WHERE id=?","Garden work "+i,hot);
      for (int i=0;i<16;i++) post(UUID.randomUUID());
      rebuild("replay",shadow,true);
      var age=queue.oldestPendingSeconds();
      long start=System.nanoTime();
      resumed.start();
      until(() -> count("SELECT count(*) FROM internal_event_outbox WHERE status<>'published'")==0,90);
      until(() -> {
        try {
          var consumer=probe.jetStreamManagement().getConsumerInfo(JetStreamRelay.STREAM,"job-search");
          return consumer.getNumPending()==0 && consumer.getNumAckPending()==0;
        } catch(Exception e) { throw new IllegalStateException(e); }
      },30);
      System.out.printf("P13 catch-up %.3fs, oldest pending %.3fs, 48 changes to one job plus 16 independent posts%n",
          (System.nanoTime()-start)/1e9,age);
      assertThat(doc(shadow,hot).get("_version")).isEqualTo(49);
      assertThat(doc(shadow,missing).get("_version")).isEqualTo(1);
      rebuild("switch",shadow,true);
      assertThat(doc(index,job).get("_source")).isEqualTo(Map.of("active",false));
      rebuild("switch",index+"-initial",true);
      assertThat(doc(index,job).get("_source")).isEqualTo(Map.of("active",false));

      UUID fresh=UUID.randomUUID();
      long posted=System.nanoTime();
      post(fresh);
      assertThat(db.queryForObject("SELECT count(*) FROM job_discover_postings WHERE job_id=?",Long.class,fresh)).isPositive();
      long visible=System.nanoTime();
      until(() -> search.searchJobIds(new JobsSearchService.SearchCriteria(null,null,null,50)).ids().contains(fresh.toString()),15);
      System.out.printf("P13 post-to-local-Discover-postings %.3fs, post-to-search %.3fs%n",
          (visible-posted)/1e9,(System.nanoTime()-posted)/1e9);
      probe.jetStream().publish(JetStreamRelay.JOBS,new byte[]{0});
      until(() -> count("SELECT count(*) FROM job_search_delivery_failures WHERE reason='invalid_reference'")==1,10);
    } finally {
      resumed.close();
    }
  }
}
