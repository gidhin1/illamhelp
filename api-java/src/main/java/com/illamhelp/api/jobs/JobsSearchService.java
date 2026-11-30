package com.illamhelp.api.jobs;

import com.illamhelp.api.config.AppProperties;
import java.util.List;
import java.util.Map;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpHeaders;
import org.springframework.stereotype.Service;
import org.springframework.web.client.HttpClientErrorException;
import org.springframework.web.client.RestClient;

@Service
public class JobsSearchService {
  private final AppProperties properties;
  private final RestClient client;
  private volatile boolean initialized;

  @Value("${illamhelp.job-search-provider}")
  private String searchProvider;

  boolean usePostgresRanking() { return "postgresql".equals(searchProvider); }
  boolean indexingEnabled() { return properties.openSearchEnabled(); }

  public JobsSearchService(AppProperties properties, @Qualifier("jobSearchClient") RestClient.Builder builder) {
    this.properties = properties;
    this.client = builder.build();
  }

  public SearchResult searchJobIds(SearchCriteria criteria) {
    if (!indexingEnabled()) return new SearchResult(false,List.of());
    try {
      ensureIndex();
      var filters = new java.util.ArrayList<Map<String,Object>>();
      filters.add(Map.of("term",Map.of("active",true)));
      if (criteria.category()!=null) filters.add(Map.of("term",Map.of("category_normalized",criteria.category())));
      var clauses = new java.util.LinkedHashMap<String,Object>();
      clauses.put("filter",filters);
      if (criteria.query()!=null) clauses.put("must",Map.of("multi_match",Map.of(
          "query",criteria.query(),"fields",List.of("title^4","category_normalized","location_label"),"operator","and")));
      if (criteria.location()!=null) filters.add(Map.of("match_phrase_prefix",Map.of("location_label",criteria.location())));
      Map<?,?> response = client.post().uri(url(alias()+"/_search")).headers(this::authorize)
          .body(Map.of("size",criteria.limit(),"_source",false,"query",Map.of("bool",clauses),
              "sort",List.of(Map.of("created_at","desc")))).retrieve().body(Map.class);
      if (response == null || !(response.get("hits") instanceof Map<?,?> hits)
          || !(hits.get("hits") instanceof List<?> results)) throw new IllegalStateException("Missing search results");
      return new SearchResult(true, results.stream().filter(Map.class::isInstance).map(Map.class::cast)
          .map(hit -> hit.get("_id")).filter(String.class::isInstance).map(String.class::cast).filter(id -> !id.isBlank()).toList());
    } catch (RuntimeException unavailable) {
      return new SearchResult(false,List.of());
    }
  }

  List<String> projectionTargets() {
    ensureIndex();
    // Resolve targets before each write. A rebuild registers its shadow before taking a snapshot.
    Map<?,?> targets = client.get().uri(url("_alias/"+alias()+"-targets")).headers(this::authorize)
        .retrieve().body(Map.class);
    if (targets==null || targets.isEmpty()) throw new IllegalStateException("Missing search targets");
    return targets.keySet().stream().map(String.class::cast).toList();
  }

  void writeProjection(List<String> targets, String id, long revision, String doc) {
    for (String index : targets) {
      try {
        client.put().uri(url(index+"/_doc/"+id+"?version_type=external&version="+revision))
            .headers(this::authorize).contentType(org.springframework.http.MediaType.APPLICATION_JSON).body(doc).retrieve().toBodilessEntity();
      } catch (HttpClientErrorException.Conflict conflict) {
        // External version conflicts are success: an equal or newer state is durable on this target.
        if (!conflict.getResponseBodyAsString().contains("version_conflict_engine_exception")) throw conflict;
      }
    }
  }

  private synchronized void ensureIndex() {
    if (initialized) return;
    try {
      client.head().uri(url("_alias/"+alias())).headers(this::authorize).retrieve().toBodilessEntity();
    } catch (HttpClientErrorException.NotFound absent) {
      try {
        client.put().uri(url(alias()+"-initial")).headers(this::authorize).body(Map.of(
            "aliases",Map.of(alias(),Map.of(),alias()+"-targets",Map.of()),
            "settings",Map.of("number_of_shards",1,"number_of_replicas",0),
            "mappings",Map.of("dynamic","strict","properties",Map.of(
                "active",Map.of("type","boolean"),"category_normalized",Map.of("type","keyword"),
                "title",Map.of("type","text"),"location_label",Map.of("type","text"),
                "status",Map.of("type","keyword"),"created_at",Map.of("type","date")))))
            .retrieve().toBodilessEntity();
      } catch (HttpClientErrorException.BadRequest race) {
        if (!race.getResponseBodyAsString().contains("resource_already_exists_exception")) throw race;
        client.head().uri(url("_alias/"+alias())).headers(this::authorize).retrieve().toBodilessEntity();
      }
    }
    initialized = true;
  }

  private String alias() { return properties.openSearchIndexJobs(); }
  private String url(String path) { return properties.openSearchUrl().replaceAll("/+$","")+"/"+path; }
  private void authorize(HttpHeaders headers) {
    if (properties.openSearchUsername()!=null && !properties.openSearchUsername().isBlank())
      headers.setBasicAuth(properties.openSearchUsername(),properties.openSearchPassword());
  }

  public record SearchCriteria(String query, String category, String location, int limit) {}
  public record SearchResult(boolean available,List<String> ids) {}
}
