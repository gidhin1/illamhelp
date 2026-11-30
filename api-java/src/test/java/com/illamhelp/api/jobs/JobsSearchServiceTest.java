package com.illamhelp.api.jobs;

import static com.illamhelp.api.TestFixtures.properties;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.*;
import static org.springframework.test.web.client.response.MockRestResponseCreators.*;

import java.util.List;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.web.client.RestClient;

class JobsSearchServiceTest {
  @Test void readsTheActiveAliasAndFiltersTombstones() {
    var builder=RestClient.builder();
    var server=MockRestServiceServer.bindTo(builder).build();
    var service=new JobsSearchService(properties(),builder);
    server.expect(requestTo("http://localhost:9200/_alias/jobs")).andExpect(method(HttpMethod.HEAD)).andRespond(withSuccess());
    server.expect(requestTo("http://localhost:9200/jobs/_search"))
        .andExpect(content().string(org.hamcrest.Matchers.containsString("\"active\":true")))
        .andRespond(withSuccess("{\"hits\":{\"hits\":[{\"_id\":\"job\"}]}}",MediaType.APPLICATION_JSON));
    assertThat(service.searchJobIds(new JobsSearchService.SearchCriteria(null,null,null,5)))
        .isEqualTo(new JobsSearchService.SearchResult(true,List.of("job")));
    server.verify();
  }

  @Test void returnsAuthorityFallbackOnServiceFailure() {
    var builder=RestClient.builder();
    var server=MockRestServiceServer.bindTo(builder).build();
    var service=new JobsSearchService(properties(),builder);
    server.expect(requestTo("http://localhost:9200/_alias/jobs")).andRespond(withStatus(HttpStatus.SERVICE_UNAVAILABLE));
    assertThat(service.searchJobIds(new JobsSearchService.SearchCriteria(null,null,null,5)).available()).isFalse();
  }
}
