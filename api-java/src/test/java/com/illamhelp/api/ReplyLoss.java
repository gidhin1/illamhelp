package com.illamhelp.api;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.net.InetSocketAddress;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.net.http.HttpTimeoutException;
import java.time.Duration;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

/** One local write reaches the real server, but its caller receives no HTTP status or body. */
public final class ReplyLoss {
  private ReplyLoss() {}

  public static void drop(HttpClient client, HttpRequest write, int expectedStatus) throws Exception {
    assertThat(write.uri().getHost()).isEqualTo("127.0.0.1");
    assertThat(write.method()).isIn("POST", "PATCH", "PUT");
    var received = new AtomicInteger();
    var upstream = new CompletableFuture<Integer>();
    var relay = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 1);
    String fixturePath = "/" + UUID.randomUUID();
    relay.createContext(fixturePath, exchange -> {
      try (exchange) {
        if (received.incrementAndGet() != 1) return;
        // Pin the destination and credentials to the fixture. Never relay an arbitrary URL.
        byte[] bytes = exchange.getRequestBody().readAllBytes();
        var request = HttpRequest.newBuilder(write, (name, value) -> true)
            .method(exchange.getRequestMethod(), HttpRequest.BodyPublishers.ofByteArray(bytes)).build();
        var result = client.send(request, HttpResponse.BodyHandlers.discarding());
        upstream.complete(result.statusCode());
        // Close the connection after the complete upstream response without writing headers.
      } catch (Exception error) {
        upstream.completeExceptionally(error);
      }
    });
    relay.start();
    try {
      URI endpoint = URI.create("http://127.0.0.1:" + relay.getAddress().getPort() + fixturePath);
      var downstream = HttpRequest.newBuilder(write, (name, value) -> false)
          .uri(endpoint).version(HttpClient.Version.HTTP_1_1).timeout(Duration.ofSeconds(15)).build();
      assertThatThrownBy(() -> client.send(downstream, HttpResponse.BodyHandlers.discarding()))
          .isInstanceOf(IOException.class).isNotInstanceOf(HttpTimeoutException.class);
      assertThat(upstream.get(2, TimeUnit.SECONDS)).as("upstream %s status", write.method()).isEqualTo(expectedStatus);
      assertThat(received.get()).as("one downstream attempt").isOne();
    } finally {
      relay.stop(0);
    }
  }
}
