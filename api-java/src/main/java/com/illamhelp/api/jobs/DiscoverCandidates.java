package com.illamhelp.api.jobs;

import com.illamhelp.api.common.ScopedListCursor;

import com.illamhelp.api.common.ApiException;
import io.micrometer.core.instrument.MeterRegistry;
import java.sql.SQLException;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.Arrays;
import java.util.Collection;
import java.util.Comparator;
import java.util.EnumMap;
import java.util.EnumSet;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;
import java.util.function.Supplier;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.dao.DataAccessException;
import org.springframework.dao.DataAccessResourceFailureException;
import org.springframework.dao.QueryTimeoutException;
import org.springframework.dao.TransientDataAccessException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionException;
import org.springframework.transaction.support.TransactionTemplate;

@Service
class DiscoverCandidates {
  enum Source {
    TRADE(150), LEXICAL(100), RECENT(75), CONNECTION(75);
    final int cap;
    Source(int cap) { this.cap = cap; }
  }

  record Result(List<JobLists.Card> cards, boolean partial) {}
  record Intent(String trade, String area, List<String> words, List<String> preferences, List<String> literalWords) {}
  record Query(String sql, Map<String,Object> params) {}

  private final JdbcClient db;
  private final TransactionTemplate read;
  private final MeterRegistry metrics;

  private final Semaphore admission;

  DiscoverCandidates(JdbcClient db, PlatformTransactionManager manager, MeterRegistry metrics,
                     @Value("${illamhelp.discover.max-concurrent:4}") int maxConcurrent) {
    if (maxConcurrent < 1) throw new IllegalArgumentException("Discover concurrency must be positive.");
    this.admission = new Semaphore(maxConcurrent);
    this.db = db;
    this.metrics = metrics;
    read = new TransactionTemplate(manager);
    read.setReadOnly(true);
  }

  // Each statement gets its own transaction so a cancelled source cannot poison
  // another read, and the final authority query sees newly committed restrictions.
  <T> T timed(String stage, Supplier<T> work) {
    long start = System.nanoTime();
    try {
      return read.execute(status -> {
        db.sql("SET LOCAL statement_timeout = '250ms'").update();
        return work.get();
      });
    } catch (DataAccessException | TransactionException failure) {
      metrics.counter("illamhelp.discover.read_failures","stage",stage).increment();
      throw failure;
    } finally {
      metrics.timer("illamhelp.discover.duration", "stage", stage)
          .record(System.nanoTime() - start, TimeUnit.NANOSECONDS);
    }
  }

  Intent resolve(UUID actor, JobLists.Filters filters) {
    return db.sql("""
        SELECT discover_query_term('trade',:trade), discover_query_term('area',:area),
               discover_keywords(:q), ARRAY(
                 SELECT DISTINCT coalesce((discover_matches('trade',discover_normalize(t),false))[1],discover_normalize(t))
                 FROM profiles p, unnest(p.service_categories[1\\:4]) t WHERE p.user_id=:actor
               ), CASE WHEN :rankText THEN discover_keywords(:q,false) ELSE ARRAY[]::text[] END
        """).param("trade", filters.category()).param("area", filters.area()).param("q", filters.q())
        .param("rankText", filters.sort() == JobLists.Sort.recommended && !filters.q().isEmpty())
        .param("actor",actor).query((rs,n) -> new Intent(rs.getString(1),rs.getString(2),
            Arrays.asList((String[]) rs.getArray(3).getArray()), Arrays.asList((String[]) rs.getArray(4).getArray()),
            Arrays.asList((String[]) rs.getArray(5).getArray()))).single();
  }

  Result retrieve(UUID actor, JobLists.Filters filters, ScopedListCursor.Position after, int target) {
    long deadline = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(1000);
    return withIntent(actor, filters, intent -> collect(actor, filters, intent, after, target, deadline));
  }

  List<JobLists.Card> refreshRanked(UUID actor, JobLists.Filters filters, List<UUID> ids) {
    return withIntent(actor, filters, intent -> new Result(timed("authority",
        () -> scoreRows(ids, actor, filters, intent).stream()
            .map(row -> row.hit().card().withReason(row.reason())).toList()), false)).cards();
  }

  private Result withIntent(UUID actor, JobLists.Filters filters, java.util.function.Function<Intent,Result> work) {
    if (!admission.tryAcquire()) {
      metrics.counter("illamhelp.discover.unavailable","stage","admission").increment();
      throw unavailable();
    }
    try {
      Intent intent = timed("intent", () -> resolve(actor, filters));
      if (!filters.q().isEmpty() && intent.words().isEmpty()) return new Result(List.of(), false);
      return work.apply(intent);
    } catch (DataAccessException failure) {
      if (failure.getMostSpecificCause() instanceof SQLException sql && "IH001".equals(sql.getSQLState())) {
        throw new ApiException(HttpStatus.BAD_REQUEST, "That name matches more than one place or trade. Enter a more specific name, including the state for a place.");
      }
      if (!temporary(failure)) throw failure;
      throw unavailable();
    } catch (TransactionException failure) {
      throw unavailable();
    } finally {
      admission.release();
    }
  }

  Result collect(UUID actor, JobLists.Filters filters, Intent intent, ScopedListCursor.Position after, int target, long sourceDeadline) {
    var sources = EnumSet.of(Source.CONNECTION);
    if (!intent.trade().isEmpty() || !intent.preferences().isEmpty()) sources.add(Source.TRADE);
    if (!intent.words().isEmpty()) sources.add(Source.LEXICAL);
    if (intent.words().isEmpty() || !intent.area().isEmpty()) sources.add(Source.RECENT);
    Source coverage = sources.contains(Source.LEXICAL) ? Source.LEXICAL : Source.RECENT;
    var positions = new EnumMap<Source,ScopedListCursor.Position>(Source.class);
    var ids = new LinkedHashSet<UUID>();
    List<JobLists.Card> cards = List.of();
    boolean degraded = false;
    for (int round = 0; round < 2 && !sources.isEmpty(); round++) {
      var refill = EnumSet.noneOf(Source.class);
      ScopedListCursor.Position floor = null;
      for (var source : sources) {
        var position = positions.getOrDefault(source, after);
        try {
          if (System.nanoTime() - sourceDeadline >= 0) throw new QueryTimeoutException("Discover source budget elapsed");
          var hits = timed(source.name(), () -> {
            if (System.nanoTime() - sourceDeadline >= 0) throw new QueryTimeoutException("Discover source budget elapsed");
            return fetch(source, actor, filters, intent, position);
          });
          metrics.summary("illamhelp.discover.source.ids","source",source.name()).record(hits.size());
          for (var hit : hits) ids.add(hit.id());
          if (hits.size() == source.cap) {
            if (source == coverage) floor = hits.getLast();
            refill.add(source);
            positions.put(source,hits.getLast());
          }
        } catch (DataAccessException failure) {
          if (!temporary(failure)) throw failure;
          degraded = true;
          metrics.counter("illamhelp.discover.degraded","source",source.name()).increment();
        }
      }
      if (!ids.isEmpty()) {
        metrics.summary("illamhelp.discover.authority.examined").record(ids.size());
        var completeThrough = floor;
        cards = timed("authority", () -> filters.sort() == JobLists.Sort.recommended
            ? recommended(ids, actor, filters, intent, target)
            : authorize(ids, actor, filters, intent, after, completeThrough, target));
      }
      if (cards.size() >= target || refill.isEmpty()) break;
      sources = refill;
      // A healthy Recommended source can hit its cap before the ranked window fills.
      // Newest still needs its chronological frontier. Lost access still consumes the refill.
      if (round == 1 && (filters.sort() == JobLists.Sort.newest || cards.size() < ids.size())) {
        degraded = true;
      }
    }
    if (degraded && cards.isEmpty()) throw unavailable();
    return new Result(cards, degraded);
  }

  private static boolean temporary(DataAccessException failure) {
    if (failure instanceof TransientDataAccessException ||
        failure instanceof DataAccessResourceFailureException) return true;
    if (!(failure.getMostSpecificCause() instanceof SQLException sql) || sql.getSQLState()==null) return false;
    return sql.getSQLState().equals("57014") || sql.getSQLState().equals("55P03") || sql.getSQLState().startsWith("08");
  }

  private static ApiException unavailable() {
    return new ApiException(HttpStatus.SERVICE_UNAVAILABLE,"Job search is temporarily unavailable. Try again.");
  }

  private static final String DISTANCE_KM = "job_distance_km(area.latitude, area.longitude, :lat, :lon)";
  private static final String RADIUS_LIMIT = "job_radius_limit_km(:radius)";
  private static final String LATITUDE_BAND = "degrees(" + RADIUS_LIMIT + " / 6371.0)";

  private static final String NEIGHBORS = """
      WITH neighbors AS MATERIALIZED (
        SELECT peer FROM (
          (SELECT user_b_id peer, decided_at FROM connections WHERE user_a_id=:actor AND status='accepted'
           ORDER BY decided_at DESC, user_b_id LIMIT 25)
          UNION ALL
          (SELECT user_a_id peer, decided_at FROM connections WHERE user_b_id=:actor AND status='accepted'
           ORDER BY decided_at DESC, user_a_id LIMIT 25)
        ) sides ORDER BY decided_at DESC, peer LIMIT 25
      )
      , heads AS MATERIALIZED (
        SELECT hit.job_id FROM neighbors n CROSS JOIN LATERAL (
          SELECT job_id FROM job_discover_postings p WHERE p.kind='poster' AND p.term=n.peer::text
      """;

  Query statement(Source source, UUID actor, JobLists.Filters filters, Intent intent,
                  ScopedListCursor.Position after, ScopedListCursor.Position floor, Collection<UUID> ids, int limit) {
    var params = new HashMap<String,Object>();
    params.put("actor",actor);
    params.put("take",limit);
    boolean authority = ids != null;
    String select = authority ? JobLists.CARD_COLUMNS : "j.id, j.created_at ";
    if (authority && filters.sort() == JobLists.Sort.recommended) {
      select += ", j.seeker_user_id, j.discover_trade, " + (filters.radiusKm() == null ? "NULL::float8" : DISTANCE_KM) + " AS km";
      if (intent.words().isEmpty()) {
        select += ", 0 AS tier";
      } else {
        // The public projection already enforced every expanded keyword. Distinguish
        // literal and approved aliases from matches that required spelling correction.
        select += """
            , CASE WHEN discover_normalize(:raw) IN (discover_normalize(j.title),discover_normalize(j.category),j.discover_trade) THEN 3
                   WHEN j.discover_words @> CAST(:literal AS text[]) THEN 2 ELSE 1 END AS tier,
              ts_rank(setweight(to_tsvector('simple',j.title),'A')
                      || setweight(to_tsvector('simple',j.category),'B')
                      || to_tsvector('simple',array_to_string(j.discover_words,' ')),
                      plainto_tsquery('simple',:resolved),32) AS lexical,
              greatest(word_similarity(:raw,lower(j.title)),similarity(:raw,j.discover_trade)) AS fuzzy
            """;
        params.put("raw", filters.q());
        params.put("literal", intent.literalWords().toArray(String[]::new));
        params.put("resolved", String.join(" ", intent.words()));
      }
    }
    String from = source == Source.CONNECTION ? " FROM heads JOIN jobs j ON j.id=heads.job_id " : " FROM jobs j ";
    if (filters.radiusKm() != null) from += "JOIN public_areas area ON area.canonical = j.discover_area ";
    StringBuilder sql = new StringBuilder("SELECT ").append(select).append(from).append(JobLists.DISCOVER_ELIGIBILITY);
    if (authority) {
      sql.append(" AND j.id IN (:ids)");
      params.put("ids",ids);
    }
    if (!intent.trade().isEmpty()) {
      sql.append(" AND j.discover_trade=:trade");
      params.put("trade",intent.trade());
    } else if (source == Source.TRADE) {
      sql.append(" AND j.discover_trade IN (:trades)");
      params.put("trades",intent.preferences());
    }
    if (!intent.area().isEmpty()) {
      sql.append(" AND j.discover_area=:area");
      params.put("area",intent.area());
    }
    if (!intent.words().isEmpty()) {
      sql.append(" AND j.discover_words @> CAST(:words AS text[])");
      params.put("words",intent.words().toArray(String[]::new));
    }
    if (filters.radiusKm()!=null) {
      sql.append(" AND area.latitude BETWEEN :lat - ").append(LATITUDE_BAND)
          .append(" AND :lat + ").append(LATITUDE_BAND)
          .append(" AND ").append(DISTANCE_KM).append(" <= ").append(RADIUS_LIMIT);
      if (source == Source.TRADE) {
        sql.append(" AND ").append(DISTANCE_KM).append(" > rings.low * ").append(RADIUS_LIMIT)
            .append(" AND ").append(DISTANCE_KM).append(" <= rings.high * ").append(RADIUS_LIMIT);
      }
      params.put("lat",filters.latitude());
      params.put("lon",filters.longitude());
      params.put("radius",filters.radiusKm());
    }
    if (source == Source.LEXICAL) {
      // Drive common terms from the posting index in page order. The inner
      // lookup is for a single primary key. Only eligible jobs count toward :take.
      params.put("anchor",intent.words().stream().max(Comparator.comparingInt(String::length)).orElseThrow());
      sql = new StringBuilder("SELECT hit.* FROM job_discover_postings term CROSS JOIN LATERAL (")
          .append(sql).append(" AND j.id=term.job_id LIMIT 1) hit WHERE term.kind='word' AND term.term=:anchor");
    }
    String time = source == Source.LEXICAL ? "term.created_at" : "j.created_at";
    String id = source == Source.LEXICAL ? "term.job_id" : "j.id";
    if (after != null) {
      sql.append(" AND (").append(time).append(",").append(id).append(") < (:afterTime,:afterId)");
      params.put("afterTime",OffsetDateTime.ofInstant(after.createdAt(),ZoneOffset.UTC));
      params.put("afterId",after.id());
    }

    if (floor != null) {
      // A specialized source may reach older rows before the exhaustive chronological
      // source does. A cursor below that frontier would skip unseen jobs on page two.
      sql.append(" AND (j.created_at,j.id) >= (:floorTime,:floorId)");
      params.put("floorTime",OffsetDateTime.ofInstant(floor.createdAt(),ZoneOffset.UTC));
      params.put("floorId",floor.id());
    }
    sql.append(" ORDER BY ").append(time).append(" DESC, ").append(id).append(" DESC");
    if (source == Source.CONNECTION) {
      String continuation = after == null ? "" : " AND (p.created_at,p.job_id) < (:afterTime,:afterId)";
      String heads = NEIGHBORS + continuation + " ORDER BY p.created_at DESC,p.job_id DESC LIMIT 3) hit)";
      return new Query(heads + " " + sql + " LIMIT :take",params);
    }
    if (source == Source.TRADE && filters.radiusKm() != null) {
      // Reserve fifty slots per distance band when a member supplies coordinates.
      return new Query("SELECT hit.* FROM (VALUES (-1.0,1.0/3),(1.0/3,2.0/3),(2.0/3,1.0)) rings(low,high)"
          + " CROSS JOIN LATERAL (" + sql + " LIMIT 50) hit ORDER BY hit.created_at DESC,hit.id DESC LIMIT :take", params);
    }
    return new Query(sql + " LIMIT :take",params);
  }

  List<ScopedListCursor.Position> fetch(Source source, UUID actor, JobLists.Filters filters, Intent intent, ScopedListCursor.Position after) {
    var query = statement(source,actor,filters,intent,after,null,null,source.cap);
    return db.sql(query.sql()).params(query.params()).query((rs,n) ->
        new ScopedListCursor.Position(rs.getTimestamp("created_at").toInstant(),rs.getObject("id",UUID.class))).list();
  }

  private List<JobLists.Card> recommended(Collection<UUID> ids, UUID actor, JobLists.Filters filters, Intent intent, int target) {
    // Rank the full authorized union, including older specialized-source hits.
    // The chronological frontier and page limit apply only to Newest.
    return DiscoverRanking.top(scoreRows(ids, actor, filters, intent), target);
  }

  private List<DiscoverRanking.Scored> scoreRows(Collection<UUID> ids, UUID actor, JobLists.Filters filters, Intent intent) {
    var query = statement(null, actor, filters, intent, null, null, ids, ids.size());
    var now = java.time.Instant.now();
    return db.sql(query.sql()).params(query.params()).query((rs, n) -> {
      int tier = rs.getInt("tier");
      double match = switch (tier) {
        case 3 -> 1;
        case 2 -> rs.getDouble("lexical");
        case 1 -> rs.getDouble("fuzzy");
        default -> 0;
      };
      var hit = new DiscoverRanking.Hit(JobLists.card(rs, "apply"), rs.getObject("seeker_user_id", UUID.class),
          rs.getString("discover_trade"), rs.getObject("km", Double.class), tier, match);
      return DiscoverRanking.score(hit, filters, intent, now);
    }).list();
  }

  List<JobLists.Card> authorize(Collection<UUID> ids, UUID actor, JobLists.Filters filters,
                               Intent intent, ScopedListCursor.Position after, ScopedListCursor.Position floor, int target) {
    var query = statement(null,actor,filters,intent,after,floor,ids,target);
    return db.sql(query.sql()).params(query.params()).query((rs,n) -> JobLists.card(rs,"apply")).list();
  }
}
