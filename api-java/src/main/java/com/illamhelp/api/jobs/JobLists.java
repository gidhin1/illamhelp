package com.illamhelp.api.jobs;

import com.illamhelp.api.common.ScopedListCursor;
import com.illamhelp.api.common.RankedWindows;

import com.illamhelp.api.common.ApiException;
import io.micrometer.core.instrument.Counter;
import io.micrometer.core.instrument.MeterRegistry;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.dao.DataAccessException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;

@Service
public class JobLists {
  interface Positioned {
    UUID id();
    Instant createdAt();
  }

  // The client owns the sentence. Only the public area or the selected search
  // radius may accompany a match. Never return coordinates or actual distance.
  @com.fasterxml.jackson.annotation.JsonInclude(com.fasterxml.jackson.annotation.JsonInclude.Include.NON_NULL)
  public record Reason(String match, String area, Double radiusKm) {}

  public record Card(UUID id, String title, String category, String locationLabel, String status,
                     String visibility, Instant createdAt, String action,
                     @com.fasterxml.jackson.annotation.JsonInclude(com.fasterxml.jackson.annotation.JsonInclude.Include.NON_NULL)
                     Reason reason) implements Positioned {
    Card withReason(Reason why) {
      return new Card(id, title, category, locationLabel, status, visibility, createdAt, action, why);
    }
  }
  public record Posted(Card job, Long applicantCount) {}
  public record Application(UUID id, String status, Instant createdAt, Card job) implements Positioned {}
  public record Page<T>(List<T> items, int limit, String nextCursor) {}
  public record DiscoverPage(List<Card> items, int limit, String nextCursor, boolean partial, String sort, boolean recommendedAvailable, Instant asOf) {}
  enum Sort {
    newest, recommended;
    static Sort parse(String value) {
      if (value == null) return newest;
      try { return valueOf(value); }
      catch (IllegalArgumentException invalid) { throw badRequest("Choose Recommended or Newest."); }
    }
  }

  public record Filters(String q, String category, String area, Double latitude, Double longitude, Double radiusKm, Sort sort) {
    Filters(String q, String category, String area, Double latitude, Double longitude, Double radiusKm) {
      this(q, category, area, latitude, longitude, radiusKm, Sort.newest);
    }
    public Filters {
      q = term(q, 100);
      category = term(category, 64);
      area = term(area, 160);
      if (latitude != null || longitude != null || radiusKm != null) {
        range(latitude, -90, 90, "latitude");
        range(longitude, -180, 180, "longitude");
        range(radiusKm, 1, 100, "radiusKm");
      }
    }

    // Length prefixes keep literal delimiters in place and trade names unambiguous.
    String scope() {
      return q.length() + ":" + q + category.length() + ":" + category + area.length() + ":" + area + ":" + latitude + ":" + longitude + ":" + radiusKm;
    }

    private static String term(String value, int max) {
      if (value == null) return "";
      String term = ScopedListCursor.normalizeFilter(value);
      if (term.length() > max || term.indexOf(0) >= 0) throw badRequest("Invalid job list filter.");
      return term;
    }

    private static void range(Double value, double min, double max, String field) {
      if (value == null || !Double.isFinite(value) || value < min || value > max) {
        throw badRequest("Supply latitude, longitude and a radius from 1 to 100 km. Check " + field + ".");
      }
    }
  }

  static final String CARD_COLUMNS = """
      j.id, j.title, j.category, j.location_label, j.visibility::text, j.status::text, j.created_at
      """;
  static final String DISCOVER_ELIGIBILITY = """
      WHERE j.status = 'posted' AND j.seeker_user_id <> :actor
        AND job_audience_allows(j.seeker_user_id, :actor, j.visibility)
        AND NOT EXISTS (SELECT FROM account_deletions d WHERE d.subject_hash = encode(digest(j.seeker_user_id::text, 'sha256'), 'hex'))
        AND NOT EXISTS (SELECT FROM job_applications a WHERE a.job_id = j.id AND a.provider_user_id = :actor)
      """;
  private static final String APPLICATIONS = """
      SELECT a.id AS application_id, a.created_at AS submitted, a.status::text AS application_status,
      """ + CARD_COLUMNS + """
      FROM job_applications a
      LEFT JOIN jobs j ON j.id = a.job_id AND (
        j.assigned_provider_user_id = :actor OR j.seeker_user_id = :actor OR
        (j.status = 'posted' AND job_audience_allows(j.seeker_user_id, :actor, j.visibility)
          AND NOT EXISTS (SELECT FROM account_deletions d WHERE d.subject_hash = encode(digest(j.seeker_user_id::text, 'sha256'), 'hex'))))
      WHERE a.provider_user_id = :actor
      """;
  private final JdbcClient db;
  private final ScopedListCursor cursors;
  private final Counter unavailableCounts;
  private final DiscoverCandidates candidates;

  private final RankedWindows windows;
  private static final String RANKING = RankedWindows.policy(DiscoverRanking.class, DiscoverCandidates.class, DiscoverCandidates.Source.class, JobLists.class);
  private final boolean recommendedAvailable;

  public JobLists(JdbcClient db, ScopedListCursor cursors, MeterRegistry meters, DiscoverCandidates candidates,
                 org.springframework.core.env.Environment env, RankedWindows windows) {
    this.windows = windows;
    recommendedAvailable = env.getProperty("illamhelp.discover.recommended-enabled", Boolean.class,
        List.of("development", "test").contains(env.getProperty("NODE_ENV", "production")));
    this.db = db;
    this.candidates = candidates;
    this.cursors = cursors;
    unavailableCounts = meters.counter("illamhelp.jobs.applicant_counts.unavailable");
  }

  public DiscoverPage discover(UUID actor, Filters filters, Integer requested, String cursor) {
    boolean recommended = filters.sort() == Sort.recommended;
    if (recommended && !recommendedAvailable) {
      if (cursor != null) throw ScopedListCursor.invalid();
      throw badRequest("Recommended is unavailable. Choose Newest.");
    }
    String scope = actor + "/discover/" + filters.sort() + "/" + RANKING + "/" + filters.scope();
    int limit = requested == null ? 20 : requested;
    validateLimit(limit);
    if (recommended) {
      var window = windows.page(scope, limit, cursor, () -> {
        var found = candidates.retrieve(actor, filters, null, RankedWindows.CAP);
        return new RankedWindows.Selection(found.cards().stream().map(Card::id).toList(), found.partial());
      }, ids -> entries(candidates.refreshRanked(actor, filters, ids)));
      return new DiscoverPage(window.items(), limit, window.nextCursor(), window.partial(), "recommended", true, window.asOf());
    }
    var query = new Query(actor, "discover/newest/" + RANKING + "/" + filters.scope(), limit, cursor);
    var found = candidates.retrieve(actor, filters, query.position, limit + 1);
    var page = query.page(found.cards());
    var items = page.items().stream().map(card -> card.withReason(new Reason("posting_date", null, null))).toList();
    return new DiscoverPage(items, page.limit(), found.partial() ? null : page.nextCursor(), found.partial(), "newest", recommendedAvailable, query.expiresAt.minusSeconds(ScopedListCursor.TTL_SECONDS));
  }

  private static List<RankedWindows.Entry<Card>> entries(List<Card> cards) {
    return cards.stream().map(card -> new RankedWindows.Entry<>(card.id(), card)).toList();
  }

  private static void validateLimit(int limit) {
    if (limit < 1 || limit > 50) throw badRequest("Job list limit must be between 1 and 50.");
  }

  public Page<Card> assigned(UUID actor, Integer limit, String cursor) {
    return new Query(actor, "assigned", limit, cursor).cards(
        "SELECT (SELECT worker_booking_eligible(:actor)) AS booking_eligible, " + CARD_COLUMNS
            + " FROM jobs j WHERE j.assigned_provider_user_id = :actor", "view_booking");
  }

  public Page<Posted> posted(UUID actor, Integer limit, String cursor) {
    Page<Card> page = new Query(actor, "posted", limit, cursor).cards(
        "SELECT " + CARD_COLUMNS + " FROM jobs j WHERE j.seeker_user_id = :actor", "manage");
    if (page.items().isEmpty()) return new Page<>(List.of(), page.limit(), page.nextCursor());
    List<UUID> ids = page.items().stream().map(Card::id).toList();
    Map<UUID, Long> counts = new HashMap<>();
    try {
      db.sql("""
          SELECT j.id, count(a.id) AS total FROM jobs j LEFT JOIN job_applications a ON a.job_id = j.id
          WHERE j.id IN (:ids) AND j.seeker_user_id = :actor GROUP BY j.id
          """).param("ids", ids).param("actor", actor)
          .query((rs, n) -> Map.entry(rs.getObject("id", UUID.class), rs.getLong("total")))
          .list().forEach(entry -> counts.put(entry.getKey(), entry.getValue()));
    } catch (DataAccessException unavailable) {
      unavailableCounts.increment();
    }
    return new Page<>(page.items().stream().map(job -> new Posted(job, counts.get(job.id()))).toList(),
        page.limit(), page.nextCursor());
  }

  public Page<Application> applications(UUID actor, Integer limit, String cursor) {
    var query = new Query(actor, "applications", limit, cursor);
    var rows = query.select(APPLICATIONS, "a").query((rs, n) -> new Application(
        rs.getObject("application_id", UUID.class), JobsService.applicantStatus(rs.getString("application_status")),
        rs.getTimestamp("submitted").toInstant(), rs.getObject("id") == null ? null : card(rs, "view_details"))).list();
    return query.page(rows);
  }

  static Card card(ResultSet rs, String action) throws SQLException {
    String status = rs.getString("status");
    if (action.equals("view_booking") && rs.getBoolean("booking_eligible")) {
      action = switch (status) {
        case "accepted" -> "start";
        case "payment_done" -> "payment-received";
        default -> action;
      };
    }
    return new Card(rs.getObject("id", UUID.class), rs.getString("title"), rs.getString("category"),
        rs.getString("location_label"), status, rs.getString("visibility"), rs.getTimestamp("created_at").toInstant(), action, null);
  }

  private final class Query {
    final Map<String, Object> params = new HashMap<>();
    final String scope;
    final int limit;
    final ScopedListCursor.Position position;
    final Instant expiresAt;

    Query(UUID actor, String surface, Integer requested, String cursor) {
      limit = requested == null ? 25 : requested;
      validateLimit(limit);
      scope = actor + "/" + surface;
      var token = cursors.decodeToken(scope, cursor);
      position = token == null ? null : token.position();
      expiresAt = token == null ? Instant.ofEpochSecond(cursors.now().getEpochSecond() + ScopedListCursor.TTL_SECONDS) : token.expiresAt();
      params.put("actor", actor);
      params.put("fetch", limit + 1);
    }

    JdbcClient.StatementSpec select(String sql, String alias) {
      String keys = alias + ".created_at, " + alias + ".id";
      if (position != null) {
        sql += " AND (" + keys + ") < (:afterTime, :afterId)";
        params.put("afterTime", OffsetDateTime.ofInstant(position.createdAt(), ZoneOffset.UTC));
        params.put("afterId", position.id());
      }
      return db.sql(sql + " ORDER BY " + alias + ".created_at DESC, " + alias + ".id DESC LIMIT :fetch").params(params);
    }

    Page<Card> cards(String sql, String action) {
      return page(select(sql, "j").query((rs, n) -> card(rs, action)).list());
    }

    <T extends Positioned> Page<T> page(List<T> rows) {
      if (rows.size() <= limit) return new Page<>(rows, limit, null);
      var last = rows.get(limit - 1);
      return new Page<>(rows.subList(0, limit), limit, cursors.encodeUntil(scope, new ScopedListCursor.Position(last.createdAt(), last.id()), expiresAt));
    }
  }

  private static ApiException badRequest(String message) {
    return new ApiException(HttpStatus.BAD_REQUEST, message);
  }
}
