package com.illamhelp.api.config;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import java.net.HttpURLConnection;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.client.SimpleClientHttpRequestFactory;
import org.springframework.web.client.RestClient;

@Configuration
public class ClientConfig {
  @Bean
  RestClient.Builder restClientBuilder() {
    return boundedClient(1500, 3000);
  }

  @Bean(defaultCandidate=false)
  public RestClient.Builder jobSearchClient(AppProperties properties) {
    // Only the requested search endpoint can confirm target membership or a replay.
    var factory = new SimpleClientHttpRequestFactory() {
      @Override
      protected void prepareConnection(HttpURLConnection connection, String method) throws IOException {
        super.prepareConnection(connection, method);
        connection.setInstanceFollowRedirects(false);
      }
    };
    return boundedClient(factory, properties.openSearchTimeoutMs(), properties.openSearchTimeoutMs());
  }

  @Bean(defaultCandidate=false)
  RestClient.Builder policyClient() { return boundedClient(250, 500); }

  private RestClient.Builder boundedClient(int connectMs, int readMs) {
    return boundedClient(new SimpleClientHttpRequestFactory(), connectMs, readMs);
  }

  private RestClient.Builder boundedClient(SimpleClientHttpRequestFactory factory, int connectMs, int readMs) {
    factory.setConnectTimeout(connectMs);
    factory.setReadTimeout(readMs);
    return RestClient.builder().requestFactory(factory);
  }

  @Bean
  ObjectMapper objectMapper() {
    return new ObjectMapper();
  }
}
