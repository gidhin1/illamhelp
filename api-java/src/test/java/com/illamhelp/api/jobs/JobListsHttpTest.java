package com.illamhelp.api.jobs;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import com.illamhelp.api.MemberHttpContract;
import java.util.List;
import java.util.UUID;
import javax.sql.DataSource;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.test.context.TestPropertySource;

@EnabledIfEnvironmentVariable(named = "PEOPLE_TEST_DB_PORT", matches = "[0-9]+")
@TestPropertySource(properties = {"spring.datasource.hikari.connection-init-sql=SET lock_timeout='500ms'",
    "illamhelp.discover.recommended-enabled=true"})
class JobListsHttpTest extends MemberHttpContract {
  private final UUID poster = UUID.randomUUID();
  private final UUID worker = UUID.randomUUID();
  private static final String WEB = "illamhelp-member-web";
  private static final String PHONE = "illamhelp-member-ios";
  @Autowired private DataSource dataSource;

  @BeforeEach void setup() {
    member(poster, "inventory_poster", "Poster");
    member(worker, "inventory_worker", "Worker");
    identity(poster, WEB);
    identity(worker, PHONE);
  }

  @AfterEach void cleanup() {
    database.update("DELETE FROM jobs WHERE seeker_user_id IN (?,?)", poster, worker);
    database.update("DELETE FROM users WHERE id IN (?,?)", poster, worker);
    database.update("DELETE FROM discover_aliases WHERE kind='area' AND canonical LIKE ?", poster + "-%");
    database.update("DELETE FROM public_areas WHERE canonical LIKE ?", poster + "-%");
  }

  private UUID job(String title) {
    UUID id = UUID.randomUUID();
    database.update("""
        INSERT INTO jobs(id,seeker_user_id,title,category,description,location_text,location_label,created_at)
        VALUES (?, ?, ?, 'inventory-plumbing','Fix a leak','12 Secret Road','Pune','2020-01-01')
        """, id, poster, title);
    return id;
  }

  private JsonNode page(String token, String path) throws Exception {
    var response = get(token, path);
    assertThat(response.statusCode()).as(response.body()).isEqualTo(200);
    return json.readTree(response.body());
  }

  @Test void filtersBeforeLimitAndScopesPagingToTheRequest() throws Exception {
    UUID a = job("One");
    UUID b = job("Two");
    database.update("""
        INSERT INTO jobs(seeker_user_id, title, category, description, location_text,location_label)
        SELECT ?, 'Recent '||n, 'Gardening', 'Plant', 'Private address','Jaipur' FROM generate_series(1,101) n
        """, poster);
    String path = "/jobs/discover?area=Pune&category=INVENTORY-PLUMBING&limit=1";
    JsonNode first = page(PHONE, path);
    String cursor = first.path("nextCursor").textValue();
    JsonNode second = page(PHONE, path + "&cursor=" + cursor);
    assertThat(second.path("nextCursor").isNull()).isTrue();
    assertThat(java.util.List.of(first.at("/items/0/id").asText(), second.at("/items/0/id").asText()))
        .containsExactlyInAnyOrder(a.toString(), b.toString());
    assertThat(first.toString()).doesNotContain("Secret", "description", "locationLatitude", "locationLongitude", "locationText", "seekerUserId");
    assertThat(first.at("/items/0/locationLabel").asText()).isEqualTo("Pune");
    for (String other : new String[]{"/jobs/discover?area=Jaipur&cursor=", "/jobs/mine/posted?cursor="}) {
      assertThat(get(PHONE, other + cursor).statusCode()).isEqualTo(400);
    }
    assertThat(get(WEB, path + "&cursor=" + cursor).statusCode()).isEqualTo(400);
    assertThat(page(WEB, "/jobs/discover?category=inventory-plumbing").path("items").size()).isZero();
    assertThat(page(PHONE, "/jobs/mine/posted").path("items").size()).isZero();
    for (String invalid : new String[]{"limit=0","limit=51","latitude=0","latitude=NaN&longitude=0&radiusKm=1","cursor=invalid"}) {
      assertThat(get(PHONE, "/jobs/discover?" + invalid).statusCode()).isEqualTo(400);
    }
  }

  private String northOf(double latitude, double distanceKm, String title) {
    UUID id = job(title);
    String area = poster + "-" + id;
    database.update("INSERT INTO public_areas(canonical,label,latitude,longitude) VALUES (?,?,?,73.86)",
        area, area, latitude + Math.toDegrees(distanceKm / 6371.0));
    database.update("INSERT INTO discover_aliases(kind,alias,canonical) VALUES ('area',?,?)", area, area);
    database.update("UPDATE jobs SET location_label=? WHERE id=?", area, id);
    return id.toString();
  }

  @ParameterizedTest
  @CsvSource({"0,1", "18.52,1", "18.52,10", "18.52,100"})
  void radiusIsInclusiveAcrossSearchAndBothDiscoverOrders(double latitude, double radius) throws Exception {
    String edge = northOf(latitude, radius, "Boundary");
    String inside = northOf(latitude, radius - 0.000001, "One millimetre inside");
    northOf(latitude, radius + 0.000001, "One millimetre outside");
    database.update("UPDATE jobs SET location_label=NULL,location_latitude=?,location_longitude=73.86 WHERE id=?",
        latitude, job("Unknown"));
    String query = "?category=inventory-plumbing&latitude=" + latitude + "&longitude=73.86&radiusKm=" + radius;
    for (String path : List.of("/jobs/search" + query, "/jobs/discover" + query, "/jobs/discover" + query + "&sort=recommended")) {
      JsonNode result = page(PHONE, path);
      JsonNode items = result.isArray() ? result : result.path("items");
      assertThat(items.findValuesAsText("id")).as(path).containsExactlyInAnyOrder(edge, inside);
    }
    assertThat(page(PHONE, "/jobs/discover?category=inventory-plumbing").path("items").size()).isEqualTo(4);
  }

  @Test void unsupportedOrAmbiguousLabelsCannotEnterPublicSearchOrPreviews() throws Exception {
    for (String label : List.of("Pune, 10 Marker Road", "Aurangabad", "Pune\u200b", "Poona Heights", "Punne")) {
      UUID id = job("Repair");
      database.update("UPDATE jobs SET location_text='Kochi', location_label=? WHERE id=?", label, id);
      assertThat(database.queryForObject("""
          SELECT j.location_label IS NULL AND j.discover_area IS NULL AND p.document->>'location_label'=''
          FROM jobs j JOIN job_search_projection p ON p.job_id=j.id WHERE j.id=?
          """, Boolean.class, id)).as(label).isTrue();
      assertThat(page(PHONE, "/jobs/" + id).path("locationText").asText()).isEmpty();
    }
    for (String term : List.of("marker", "kochi", "pune", "aurangabad")) {
      assertThat(page(PHONE, "/jobs/search?category=inventory-plumbing&q=" + term)).isEmpty();
      assertThat(page(PHONE, "/jobs/discover?category=inventory-plumbing&area=" +
          (term.equals("aurangabad") ? "Aurangabad%2C%20Bihar" : term)).path("items")).isEmpty();
    }
  }

  @Test void bothSearchEndpointsRejectIncompleteAndInvalidCoordinateFilters() throws Exception {
    for (String path : List.of("/jobs/search?", "/jobs/discover?")) {
      for (String query : List.of("latitude=0&longitude=0", "latitude=0&radiusKm=1", "longitude=0&radiusKm=1",
          "latitude=0&longitude=0&radiusKm=0", "latitude=0&longitude=0&radiusKm=101",
          "latitude=91&longitude=0&radiusKm=1", "latitude=0&longitude=-181&radiusKm=1",
          "latitude=NaN&longitude=0&radiusKm=1", "latitude=0&longitude=0&radiusKm=Infinity")) {
        assertThat(get(PHONE, path + query).statusCode()).as(path + query).isEqualTo(400);
      }
    }
  }

  @Test void createRejectsPartialOrOutOfRangeJobCoordinates() throws Exception {
    String body = """
        {"title":"Fix a leak","description":"Replace a pipe","category":"plumbing","locationText":"Pune",
         "visibility":"public",%s}
        """;
    for (String fields : List.of("\"locationLatitude\":18.52", "\"locationLongitude\":73.86",
        "\"locationLatitude\":-91,\"locationLongitude\":0", "\"locationLatitude\":0,\"locationLongitude\":181")) {
      assertThat(send(WEB, "/jobs", body.formatted(fields)).statusCode()).as(fields).isEqualTo(400);
    }
    assertThat(page(WEB, "/jobs/mine/posted").path("items").size()).isZero();
  }

  @Test void applicationHistoryRespectsBlocksAndAssignment() throws Exception {
    UUID id = job("Sensitive job");
    database.update("UPDATE jobs SET visibility='connections_only' WHERE id=?", id);
    assertThat(page(PHONE, "/jobs/discover?category=inventory-plumbing").path("items").size()).isZero();
    database.update("""
        INSERT INTO connections(user_a_id,user_b_id,requested_by_user_id,status,decided_at)
        VALUES (least(?::uuid,?::uuid),greatest(?::uuid,?::uuid),?,'accepted',now())
        """, poster,worker,poster,worker,poster);
    assertThat(page(PHONE, "/jobs/discover?category=inventory-plumbing").path("items").size()).isOne();
    UUID application = UUID.randomUUID();
    database.update("INSERT INTO job_applications(id,job_id,provider_user_id) VALUES (?,?,?)", application,id,worker);
    assertThat(page(PHONE, "/jobs/discover?category=inventory-plumbing").path("items").size()).isZero();
    assertThat(page(WEB, "/jobs/mine/posted").at("/items/0/applicantCount").asInt()).isOne();
    assertThat(page(WEB, "/jobs/mine/applications").path("items").size()).isZero();
    assertThat(page(PHONE, "/jobs/mine/applications").at("/items/0/job/id").asText()).isEqualTo(id.toString());
    database.update("UPDATE connections SET status='blocked' WHERE requested_by_user_id=?", poster);
    JsonNode hidden = page(PHONE, "/jobs/mine/applications").at("/items/0");
    assertThat(hidden.path("job").isNull()).isTrue();
    assertThat(hidden.path("status").asText()).isEqualTo("applied");
    database.update("UPDATE jobs SET status='accepted',assigned_provider_user_id=?,accepted_application_id=? WHERE id=?",worker,application,id);
    assertThat(page(PHONE, "/jobs/mine/assigned").at("/items/0/id").asText()).isEqualTo(id.toString());
    assertThat(page(PHONE, "/jobs/mine/applications").at("/items/0/job/id").asText()).isEqualTo(id.toString());
    database.update("UPDATE jobs SET status='cancelled',assigned_provider_user_id=NULL,accepted_application_id=NULL WHERE id=?",id);
    assertThat(page(PHONE, "/jobs/mine/applications").at("/items/0/job").isNull()).isTrue();
    assertThat(page(PHONE, "/jobs/mine/assigned").path("items").size()).isZero();
  }

  @Test void unavailableApplicantCountsAreDistinctFromZero() throws Exception {
    job("No applicants");
    try (var connection = dataSource.getConnection(); var statement = connection.createStatement()) {
      connection.setAutoCommit(false);
      statement.execute("LOCK TABLE job_applications IN ACCESS EXCLUSIVE MODE");
      try {
        assertThat(page(WEB, "/jobs/mine/posted").at("/items/0/applicantCount").isNull()).isTrue();
      } finally {
        connection.rollback();
      }
    }
    JsonNode count = page(WEB, "/jobs/mine/posted").at("/items/0/applicantCount");
    assertThat(count.isNumber()).isTrue();
    assertThat(count.asLong()).isZero();
  }
}
