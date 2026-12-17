package com.illamhelp.api.connections;

import com.illamhelp.api.common.ApiException;
import com.illamhelp.api.common.ScopedListCursor;
import com.illamhelp.api.common.RankedWindows;
import java.sql.SQLException;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Arrays;
import java.util.List;
import java.util.UUID;
import org.springframework.dao.DataAccessException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;

@Service
public class PeopleDirectory {
  private final JdbcClient db;
  private final ScopedListCursor cursors;

  private final RankedWindows windows;
  private static final String POLICY = RankedWindows.policy(PeopleDirectory.class);

  PeopleDirectory(JdbcClient db, ScopedListCursor cursors, RankedWindows windows) {
    this.windows = windows;
    this.db = db;
    this.cursors = cursors;
  }

  record Member(String userId, String displayName, String locationLabel, List<String> serviceCategories,
                String action, UUID invitationId) {}
  record Relationship(String id, String invitationId, String userAId, String userBId, String requestedByUserId, String status,
                      String requestedAt, String decidedAt, String displayName, String locationLabel, List<String> serviceCategories) {}
  record Page<T>(List<T> items, int limit, String nextCursor, Instant asOf, boolean partial) {}
  private record Hit<T>(T item, ScopedListCursor.Position position) {}

  Page<Member> search(UUID actor, String mode, String q, String area, String widerArea, int limit, String cursor) {
    boolean workers = mode.equals("workers");
    if (q.isBlank() && (!workers || area.isBlank())) {
      throw new ApiException(HttpStatus.BAD_REQUEST, workers ? "Enter a service or area." : "Enter a name or member ID.");
    }
    if (!widerArea.isBlank() && (!workers || area.isBlank())) {
      throw new ApiException(HttpStatus.BAD_REQUEST, "Choose a worker search area before adding a wider area.");
    }
    String scope = scope(actor.toString(), mode, q, area, widerArea, POLICY);
    try {
      var result = windows.page(scope, limit, cursor,
          () -> select(actor, workers, q, area, widerArea),
          ids -> hydrate(actor, workers, q, area, widerArea, ids));
      return new Page<>(result.items(), limit, result.nextCursor(), result.asOf(), result.partial());
    } catch (DataAccessException e) {
      if (e.getMostSpecificCause() instanceof SQLException sql && "IH001".equals(sql.getSQLState())) {
        throw new ApiException(HttpStatus.BAD_REQUEST, "Enter the area with its state to narrow your search.");
      }
      throw e;
    }
  }

  private RankedWindows.Selection select(UUID actor, boolean workers, String q, String area, String wider) {
    String source = workers
        ? "people_workers(:actor,discover_normalize(:q),discover_query_term('area',:area,false),discover_query_term('area',:wider,false),:day)"
        : "people_lookup(:actor,discover_normalize(:q),discover_query_term('area',:area,false))";
    var query = db.sql("SELECT candidate FROM " + source + " ORDER BY priority,tie LIMIT :cap")
        .param("actor", actor).param("q", q).param("area", area).param("cap", RankedWindows.CAP);
    if (workers) query = query.param("wider", wider).param("day", cursors.now().atZone(ZoneOffset.UTC).toLocalDate().toString());
    return new RankedWindows.Selection(query.query(UUID.class).list(), false);
  }

  private List<RankedWindows.Entry<Member>> hydrate(UUID actor, boolean workers, String q, String area, String wider, List<UUID> ids) {
    // Resolve the filters once and recheck visibility and postings for each
    // ranked ID in one query. A match cannot pull in a second candidate.
    String eligibility = workers ? """
        v.action='connect' AND (v.last_decline IS NULL OR v.last_decline<=now()-interval '30 days')
        AND EXISTS (SELECT FROM people_worker_postings p WHERE p.user_id=v.user_id
          AND (p.place=f.place OR (f.wider<>'' AND p.place=f.wider))
          AND p.term=f.term AND ((f.term='' AND p.source='area') OR (f.term<>'' AND p.source IN ('exact','related'))))
        """ : """
        lower(v.username)=f.term OR
        ((f.place='' OR f.place=ANY(v.places)) AND (
          (length(f.term)>=4 AND similarity(discover_normalize(v.display_name),f.term)>=0.5)
          OR EXISTS (SELECT FROM people_name_postings p WHERE p.user_id=v.user_id
            AND p.place=f.place AND p.source IN ('full','token') AND starts_with(p.term,f.term))))
        """;
    return db.sql("""
        WITH filters AS MATERIALIZED (SELECT discover_normalize(:q) term,discover_query_term('area',:area,false) place,
          discover_query_term('area',:wider,false) wider)
        SELECT selected.* FROM filters f
        CROSS JOIN unnest(CAST(ARRAY[:ids] AS uuid[])) candidate(id)
        CROSS JOIN LATERAL (
          SELECT v.* FROM people_visible(:actor) v
          WHERE v.user_id=candidate.id AND (%s)
          LIMIT 1
        ) selected
        """.formatted(eligibility)).param("actor", actor).param("ids", ids).param("q", q).param("area", area).param("wider", wider)
        .query((r,i) -> new RankedWindows.Entry<>(r.getObject("user_id", UUID.class),
            new Member(r.getString("username"), r.getString("display_name"), r.getString("location_label"),
                Arrays.asList((String[]) r.getArray("service_categories").getArray()), r.getString("action"),
                r.getObject("invitation",UUID.class)))).list();
  }

  Page<Relationship> relationships(UUID actor, String section, int limit, String cursor) {
    String scope = scope(actor.toString(), section);
    var token = cursors.decodeToken(scope, cursor);
    var after = token == null ? null : token.position();
    Instant expiry = token == null ? Instant.ofEpochSecond(cursors.now().getEpochSecond() + ScopedListCursor.TTL_SECONDS) : token.expiresAt();
    // Each side seeks through its own participant/status index. Only two short pages reach the merge.
    String seek = after == null ? "" : "AND (c.requested_at,c.id)<(cast(:time as timestamptz),:id)";
    String edge = """
        SELECT c.*,m.username other_name,m.display_name,m.location_label,m.service_categories
        FROM connections c JOIN people_public_members m ON m.user_id=%s
        WHERE %s=:actor AND c.status='%s' %s ORDER BY c.requested_at DESC,c.id DESC LIMIT :cap
        """;
    String recipient = "(CASE WHEN c.requested_by_user_id=c.user_a_id THEN c.user_b_id ELSE c.user_a_id END)";
    String rows = switch (section) {
      case "incoming" -> edge.formatted("c.requested_by_user_id", recipient, "pending", seek);
      case "sent" -> edge.formatted(recipient, "c.requested_by_user_id", "pending", seek);
      default -> "(" + edge.formatted("c.user_b_id", "c.user_a_id", "accepted", seek) + ") UNION ALL ("
          + edge.formatted("c.user_a_id", "c.user_b_id", "accepted", seek) + ")";
    };
    var query = db.sql("SELECT e.*,u.username actor_name FROM (" + rows
        + ") e JOIN users u ON u.id=:actor ORDER BY requested_at DESC,e.id DESC LIMIT :cap")
        .param("actor", actor).param("cap", limit + 1);
    if (after != null) query = query.param("time", after.createdAt().toString()).param("id", after.id());
    var hits = query.query((r, i) -> {
      UUID id = r.getObject("id", UUID.class);
      Instant time = r.getTimestamp("requested_at").toInstant();
      String me = r.getString("actor_name"), other = r.getString("other_name");
      boolean first = actor.equals(r.getObject("user_a_id", UUID.class));
      var decided = r.getTimestamp("decided_at");
      var item = new Relationship(id.toString(), r.getString("invitation_id"), first ? me : other, first ? other : me,
          actor.equals(r.getObject("requested_by_user_id", UUID.class)) ? me : other, r.getString("status"),
          time.toString(), decided == null ? null : decided.toInstant().toString(), r.getString("display_name"),
          r.getString("location_label"), Arrays.asList((String[]) r.getArray("service_categories").getArray()));
      return new Hit<>(item, new ScopedListCursor.Position(time, id));
    }).list();
    return page(hits, limit, scope, expiry);
  }

  private static String scope(String... fields) {
    StringBuilder result = new StringBuilder("people/");
    for (String field : fields) result.append(field.length()).append('/').append(field);
    return result.toString();
  }

  private <T> Page<T> page(List<Hit<T>> hits, int limit, String scope, Instant expiry) {
    return new Page<>(hits.stream().limit(limit).map(Hit::item).toList(), limit,
        hits.size() > limit ? cursors.encodeUntil(scope, hits.get(limit - 1).position(), expiry) : null,
        expiry.minusSeconds(ScopedListCursor.TTL_SECONDS), false);
  }
}
