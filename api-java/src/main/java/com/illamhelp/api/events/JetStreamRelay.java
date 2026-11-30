package com.illamhelp.api.events;

import com.google.protobuf.StringValue;
import com.illamhelp.api.jobs.JobSearchProjection;
import io.micrometer.core.instrument.MeterRegistry;
import io.nats.client.Connection;
import io.nats.client.JetStream;
import io.nats.client.JetStreamApiException;
import io.nats.client.JetStreamOptions;
import io.nats.client.JetStreamSubscription;
import io.nats.client.Message;
import io.nats.client.Nats;
import io.nats.client.Options;
import io.nats.client.PublishOptions;
import io.nats.client.PullSubscribeOptions;
import io.nats.client.impl.Headers;
import io.nats.client.api.AckPolicy;
import io.nats.client.api.ConsumerConfiguration;
import io.nats.client.api.DiscardPolicy;
import io.nats.client.api.StorageType;
import io.nats.client.api.StreamConfiguration;
import jakarta.annotation.PreDestroy;
import java.io.IOException;
import java.time.Duration;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.stereotype.Component;

@Component
@ConditionalOnProperty(name="illamhelp.outbox.enabled", havingValue="true", matchIfMissing=true)
class JetStreamRelay {
  static final String STREAM = "ILLAMHELP_INTERNAL";
  static final String JOBS = "internal.jobs.changed";
  private final OutboxQueue queue;
  private final JobSearchProjection projection;
  private final MeterRegistry metrics;
  private final Options options;
  private final ScheduledExecutorService worker = Executors.newSingleThreadScheduledExecutor(
      Thread.ofPlatform().name("outbox-relay").daemon().factory());
  private Connection connection;
  private JetStream js;
  private JetStreamSubscription jobs;

  JetStreamRelay(OutboxQueue queue, JobSearchProjection projection, MeterRegistry metrics,
      @Value("${illamhelp.outbox.nats-url}") String url, @Value("${illamhelp.outbox.nats-user}") String user,
      @Value("${illamhelp.outbox.nats-password}") String password) {
    this.queue = queue;
    this.projection = projection;
    this.metrics = metrics;
    var builder = new Options.Builder().server(url).connectionTimeout(Duration.ofSeconds(2)).maxReconnects(-1);
    if (!user.isBlank()) builder.userInfo(user,password);
    options = builder.build();
    metrics.gauge("illamhelp.outbox.oldest.pending.seconds", queue, OutboxQueue::oldestPendingSeconds);
  }

  @EventListener(ApplicationReadyEvent.class)
  void start() {
    worker.scheduleWithFixedDelay(this::tick, 0, 250, TimeUnit.MILLISECONDS);
    worker.scheduleWithFixedDelay(() -> {
      try { queue.prune(); }
      catch (RuntimeException failure) { count("retention_failure"); }
    }, 5, 5, TimeUnit.SECONDS);
  }

  private void tick() {
    try {
      connect();
      for (var item : queue.claim()) deliver(item);
      for (var message : fetch()) consume(message);
    } catch (InterruptedException interrupted) {
      Thread.currentThread().interrupt();
    } catch (Exception failure) {
      count("worker_failure");
      // Avoid consuming attempts while disconnected or waiting for stream provisioning.
      try { TimeUnit.SECONDS.sleep(1); }
      catch (InterruptedException interrupted) { Thread.currentThread().interrupt(); }
    }
  }

  void connect() throws Exception {
    if (connection == null || connection.getStatus()==Connection.Status.CLOSED) {
      connection = Nats.connect(options);
      js = null;
      jobs = null;
    }
    if (connection.getStatus()!=Connection.Status.CONNECTED) throw new IOException("Broker unavailable");
    if (js == null) {
      var management = connection.jetStreamManagement();
      try {
        management.getStreamInfo(STREAM);
      } catch (JetStreamApiException missing) {
        if (missing.getApiErrorCode()!=10059) throw missing;
        management.addStream(StreamConfiguration.builder().name(STREAM).subjects("internal.jobs.*","internal.media.*")
            .storageType(StorageType.File).maxBytes(512L*1024*1024).maxAge(Duration.ofDays(7))
            .discardPolicy(DiscardPolicy.New).duplicateWindow(Duration.ofMinutes(10)).build());
      }
      js = connection.jetStream(JetStreamOptions.builder().requestTimeout(Duration.ofSeconds(2)).build());
    }
    if (projection.enabled() && (jobs == null || !jobs.isActive())) {
      var config = ConsumerConfiguration.builder().durable("job-search").ackPolicy(AckPolicy.Explicit)
          .ackWait(Duration.ofSeconds(30)).maxAckPending(64).build();
      jobs = js.subscribe(JOBS, PullSubscribeOptions.builder().stream(STREAM).configuration(config).build());
    }
  }

  void deliver(OutboxQueue.Claim item) {
    try {
      publish(item);
    } catch (IOException | JetStreamApiException failure) {
      queue.retry(item);
      count("publish_failure");
      return;
    }
    if (queue.published(item)) count("published");
  }

  void publish(OutboxQueue.Claim item) throws IOException, JetStreamApiException {
    var headers = new Headers();
    headers.add("IllamHelp-Order", Long.toString(item.order()));
    js.publish(item.subject(), headers, item.bytes(), PublishOptions.builder().expectedStream(STREAM)
        .messageId(item.id().toString()).build());
  }

  List<Message> fetch() { return jobs == null ? List.of() : jobs.fetch(16, Duration.ofMillis(200)); }

  void consume(Message message) {
    UUID job = null;
    try {
      job = UUID.fromString(StringValue.parseFrom(message.getData()).getValue());
      projection.refresh(job);
    } catch (Exception failure) {
      if (job == null || message.metaData().deliveredCount()>=8) {
        queue.quarantine(message.metaData().streamSequence(), job, job==null ? "invalid_reference" : "projection_failed");
        message.ack();
        count("quarantined");
      } else {
        message.nakWithDelay(Duration.ofSeconds(Math.min(60, 1L << message.metaData().deliveredCount())));
        count("redelivery");
      }
      return;
    }
    message.ack();
    count("consumed");
  }

  private void count(String outcome) { metrics.counter("illamhelp.outbox.delivery","outcome",outcome).increment(); }

  @PreDestroy
  void close() throws InterruptedException {
    worker.shutdownNow();
    worker.awaitTermination(5, TimeUnit.SECONDS);
    if (connection != null) connection.close();
  }
}
