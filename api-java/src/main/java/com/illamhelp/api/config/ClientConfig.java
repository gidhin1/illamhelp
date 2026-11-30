package com.illamhelp.api.config;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.web.client.RestClient;

@Configuration
public class ClientConfig {
  @Bean
  RestClient.Builder restClientBuilder() {
    return boundedClient(1500, 3000);
  }

  @Bean(defaultCandidate=false)
  RestClient.Builder jobSearchClient(AppProperties properties) {
    return boundedClient(properties.openSearchTimeoutMs(), properties.openSearchTimeoutMs());
  }

  @Bean(defaultCandidate=false)
  RestClient.Builder policyClient() { return boundedClient(250, 500); }

  private RestClient.Builder boundedClient(int connectMs, int readMs) {
    var factory = new org.springframework.http.client.SimpleClientHttpRequestFactory();
    factory.setConnectTimeout(connectMs);
    factory.setReadTimeout(readMs);
    return RestClient.builder().requestFactory(factory);
  }

  @Bean
  ObjectMapper objectMapper() {
    return new ObjectMapper();
  }
}
