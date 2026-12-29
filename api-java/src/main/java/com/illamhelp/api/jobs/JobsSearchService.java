package com.illamhelp.api.jobs;

import com.illamhelp.api.config.AppProperties;
import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;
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
      if (results.size() > criteria.limit() || Boolean.TRUE.equals(response.get("timed_out"))
          || (response.get("_shards") instanceof Map<?,?> shards && shards.get("failed") instanceof Number failed
              && failed.intValue() != 0)) return new SearchResult(false, List.of());
      var ids = new java.util.LinkedHashSet<String>();
      for (var result : results) {
        if (!(result instanceof Map<?,?> hit) || !(hit.get("_id") instanceof String id)
            || !java.util.UUID.fromString(id).toString().equals(id) || !ids.add(id)) {
          return new SearchResult(false, List.of());
        }
      }
      return new SearchResult(true, List.copyOf(ids));
    } catch (RuntimeException unavailable) {
      return new SearchResult(false,List.of());
    }
  }

  List<String> projectionTargets() {
    ensureIndex();
    // Resolve targets before each write. A rebuild registers its shadow before taking a snapshot.
    String targetAlias = alias() + "-targets";
    var response = client.get().uri(url("_alias/" + targetAlias)).headers(this::authorize)
        .retrieve().toEntity(Map.class);
    Map<?, ?> targets = response.getBody();
    if (response.getStatusCode().value() != 200 || targets == null || targets.isEmpty()) {
      throw new IllegalStateException("Missing search targets");
    }
    // Match the concrete index names accepted by job-search-rebuild.py.
    var concrete = Pattern.compile(Pattern.quote(alias()) + "-[a-z0-9_-]+");
    for (var entry : targets.entrySet()) {
      if (!(entry.getKey() instanceof String index) || !concrete.matcher(index).matches() || targetAlias.equals(index)
          || !(entry.getValue() instanceof Map<?, ?> metadata) || !(metadata.get("aliases") instanceof Map<?, ?> aliases)
          || !(aliases.get(targetAlias) instanceof Map<?, ?>)) {
        throw new IllegalStateException("Invalid search target registration");
      }
    }
    return targets.keySet().stream().map(String.class::cast).toList();
  }

  void writeProjection(List<String> targets, String id, long revision, String doc) {
    for (String index : targets) {
      String target = url(index + "/_doc/" + id);
      try {
        var response = client.put().uri(target + "?version_type=external&version=" + revision)
            .headers(this::authorize).contentType(org.springframework.http.MediaType.APPLICATION_JSON)
            .body(doc).retrieve().toEntity(Map.class);
        Map<?, ?> receipt = response.getBody();
        String expected = switch (response.getStatusCode().value()) {
          case 200 -> "updated";
          case 201 -> "created";
          default -> throw new IllegalStateException("Unexpected search projection status");
        };
        if (receipt == null || revisionOf(receipt, index, id) != revision || !expected.equals(receipt.get("result"))) {
          throw new IllegalStateException("Search did not confirm the projection write");
        }
      } catch (HttpClientErrorException.Conflict conflict) {
        Map<?, ?> body = conflict.getResponseBodyAs(Map.class);
        if (body == null || !(body.get("error") instanceof Map<?, ?> error)
            || !"version_conflict_engine_exception".equals(error.get("type"))) {
          throw new IllegalStateException("Unexpected search write conflict");
        }
        // A lost acknowledgement can lead to a replay. Confirm the stored revision
        // on this concrete target without fetching the contents of a removed job.
        var response = client.get().uri(target + "?_source=false").headers(this::authorize)
            .retrieve().toEntity(Map.class);
        Map<?, ?> current = response.getBody();
        if (response.getStatusCode().value() != 200 || current == null || !Boolean.TRUE.equals(current.get("found"))
            || revisionOf(current, index, id) < revision) {
          throw new IllegalStateException("Search did not confirm the projection replay");
        }
      }
    }
  }

  private static long revisionOf(Map<?, ?> receipt, String index, String id) {
    Object value = receipt.get("_version");
    if (!index.equals(receipt.get("_index")) || !id.equals(receipt.get("_id"))
        || !(value instanceof Integer || value instanceof Long)) {
      throw new IllegalStateException("Invalid search projection receipt");
    }
    return ((Number) value).longValue();
  }

  private void checkAlias() {
    var response = client.head().uri(url("_alias/" + alias())).headers(this::authorize).retrieve().toBodilessEntity();
    if (response.getStatusCode().value() != 200) throw new IllegalStateException("Unconfirmed search alias");
  }

  private synchronized void ensureIndex() {
    if (initialized) return;
    try {
      checkAlias();
    } catch (HttpClientErrorException.NotFound absent) {
      try {
        var created = client.put().uri(url(alias()+"-initial")).headers(this::authorize).body(Map.of(
            "aliases",Map.of(alias(),Map.of(),alias()+"-targets",Map.of()),
            "settings",Map.of("number_of_shards",1,"number_of_replicas",0),
            "mappings",Map.of("dynamic","strict","properties",Map.of(
                "active",Map.of("type","boolean"),"category_normalized",Map.of("type","keyword"),
                "title",Map.of("type","text"),"location_label",Map.of("type","text"),
                "status",Map.of("type","keyword"),"created_at",Map.of("type","date")))))
            .retrieve().toBodilessEntity();
        if (created.getStatusCode().value() != 200) throw new IllegalStateException("Unconfirmed search initialization");
      } catch (HttpClientErrorException.BadRequest race) {
        if (!race.getResponseBodyAsString().contains("resource_already_exists_exception")) throw race;
      }
      checkAlias();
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
