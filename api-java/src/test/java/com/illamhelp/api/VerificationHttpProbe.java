package com.illamhelp.api;

import static org.assertj.core.api.Assertions.assertThat;

import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.net.InetSocketAddress;
import java.net.URI;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import org.springframework.beans.factory.config.BeanPostProcessor;
import org.springframework.http.client.SimpleClientHttpRequestFactory;
import org.springframework.web.client.RestClient;

/** Observe the API's injected HTTP builders before services construct their clients. */
final class VerificationHttpProbe implements BeanPostProcessor {
  private final AtomicInteger attempts = new AtomicInteger();
  private volatile URI control;

  @Override
  public Object postProcessAfterInitialization(Object bean, String name) {
    if (bean instanceof RestClient.Builder builder) {
      builder.requestInterceptor((request, body, execution) -> {
        var target = control;
        if (target != null && (attempts.incrementAndGet() != 1 || !target.equals(request.getURI()))) {
          // Even a publisher that suppresses its own exception must fail the test.
          // Never forward its URL, headers or body to the receiver.
          throw new IOException("Unexpected outbound HTTP during verification");
        }
        return execution.execute(request, body);
      });
    }
    return bean;
  }

  @FunctionalInterface
  interface Scenario {
    void run() throws Exception;
  }

  void withStalledReceiver(RestClient.Builder builder, Scenario scenario) throws Exception {
    var arrived = new CountDownLatch(1);
    var release = new CountDownLatch(1);
    var receiver = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 1);
    String path = "/" + UUID.randomUUID();
    receiver.createContext(path, exchange -> {
      try (exchange) {
        arrived.countDown();
        if (release.await(25, TimeUnit.SECONDS)) exchange.sendResponseHeaders(204, -1);
      } catch (InterruptedException interrupted) {
        Thread.currentThread().interrupt();
      }
    });
    receiver.start();
    try (var pool = Executors.newVirtualThreadPerTaskExecutor()) {
      // A deliberately stalled, empty control request proves the observer and
      // receiver are both live. Only the control has an extended read timeout.
      var factory = new SimpleClientHttpRequestFactory();
      factory.setConnectTimeout(2000);
      factory.setReadTimeout(30000);
      var client = builder.clone().requestFactory(factory).build();
      attempts.set(0);
      control = URI.create("http://127.0.0.1:" + receiver.getAddress().getPort() + path);
      var pending = pool.submit(() -> client.post().uri(control).retrieve().toBodilessEntity());
      try {
        assertThat(arrived.await(5, TimeUnit.SECONDS)).isTrue();
        assertThat(attempts.get()).as("observed positive control").isOne();
        scenario.run();
        assertThat(pending.isDone()).as("receiver still stalled after the decision").isFalse();
      } finally {
        release.countDown();
      }
      assertThat(pending.get(5, TimeUnit.SECONDS).getStatusCode().value()).isEqualTo(204);
      assertThat(attempts.get()).as("only the positive control, no verification traffic").isOne();
    } finally {
      control = null;
      receiver.stop(0);
    }
  }
}
