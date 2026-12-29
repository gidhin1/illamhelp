package com.illamhelp.api.jobs;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import com.illamhelp.api.MemberHttpContract;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.test.context.TestPropertySource;

@EnabledIfEnvironmentVariable(named="PEOPLE_TEST_DB_PORT", matches="[0-9]+")
@TestPropertySource(properties={"illamhelp.discover.recommended-enabled=true", "illamhelp.job-search-provider=postgresql"})
class DiscoverRankingHttpTest extends MemberHttpContract {
  private static final String TOKEN = "illamhelp-member-web";
  private static final String PUNE = "area=Pune&category=plumbing&latitude=18.52&longitude=73.86&radiusKm=10";
  private final UUID viewer = UUID.randomUUID(), established = UUID.randomUUID(), newcomer = UUID.randomUUID();
  private final Map<String,UUID> jobs = new LinkedHashMap<>();
  private final Map<String,Map<String,Object>> published = new LinkedHashMap<>();

  @BeforeEach void setup() {
    member(viewer,"ranking_worker","Worker");
    member(established,"ranking_poster","Poster");
    member(newcomer,"ranking_new","New poster");
    database.update("UPDATE users SET created_at=now()-interval '1 year' WHERE id=?", established);
    identity(viewer,TOKEN);
    job("near","Repair kitchen pipe","plumbing","Pune",12,2,true,"public");
    job("far","Repair sink pipe","plumbing","Pune",2,8,false,"public");
    job("restricted","Repair hidden pipe","plumbing","Pune",1.0/12,1,false,"connections_only");
    job("outside","Repair outdoor pipe","plumbing","Mumbai",1,11,true,"public");
  }

  @AfterEach void cleanup() {
    database.update("DELETE FROM jobs WHERE seeker_user_id IN (?,?)",established,newcomer);
    database.update("DELETE FROM users WHERE id IN (?,?,?)",viewer,established,newcomer);
  }

  private void job(String key,String title,String trade,String area,double ageHours,double km,boolean isNew,String visibility) {
    UUID id = UUID.nameUUIDFromBytes(("p07/"+key).getBytes(StandardCharsets.UTF_8));
    jobs.put(key,id);
    published.put(key,Map.of("title",title,"trade",trade,"area",area,"ageHours",ageHours,"newPoster",isNew));
    double latitude = switch (area) { case "Kochi" -> 9.93; case "Wayanad" -> 11.61; default -> 18.52; };
    double longitude = switch (area) { case "Kochi" -> 76.27; case "Wayanad" -> 76.08; default -> 73.86; };
    database.update("""
        INSERT INTO jobs(id,seeker_user_id,title,category,description,location_text,location_label,
                         created_at,location_latitude,location_longitude,visibility)
        VALUES(?,?,?,?,'Household repair',?,?,now()-? * interval '1 hour',?+degrees(?/6371.0),?,?::job_visibility)
        """,id,isNew?newcomer:established,title,trade,area,area,ageHours,latitude,km,longitude,visibility);
  }

  private JsonNode response(String path) throws Exception {
    var result=get(TOKEN,path);
    assertThat(result.statusCode()).as(result.body()).isEqualTo(200);
    return json.readTree(result.body());
  }

  private List<String> keys(JsonNode items) {
    var keys=new ArrayList<String>();
    for (var row:items) {
      var id=UUID.fromString(row.path("id").asText());
      keys.add(jobs.entrySet().stream().filter(pair -> pair.getValue().equals(id)).findFirst().orElseThrow().getKey());
    }
    return keys;
  }

  @Test void puneOrderAndApplyRaceThroughTheMemberApi() throws Exception {
    String path="/jobs/discover?"+PUNE;
    var recommended=response(path+"&sort=recommended");
    // Same city centre and trade. Freshness wins even with the private coordinates reversed.
    assertThat(keys(recommended.path("items"))).containsExactly("far","near");
    database.update("UPDATE jobs SET location_text='Moved',location_latitude=0,location_longitude=0 WHERE id=?",
        jobs.get("far"));
    assertThat(response(path+"&sort=recommended").path("items")).isEqualTo(recommended.path("items"));
    var reason = recommended.at("/items/0/reason");
    assertThat(reason.path("match").asText()).isEqualTo("trade");
    assertThat(reason.path("radiusKm").asDouble()).isEqualTo(10.0);
    assertThat(reason.size()).isEqualTo(2);
    assertThat(recommended.path("limit").asInt()).isEqualTo(20);
    assertThat(recommended.toString()).doesNotContain("distanceKm","latitude","longitude","seeker_user_id","score");
    var newest=response(path+"&sort=newest&limit=1");
    assertThat(keys(newest.path("items"))).containsExactly("far");
    String cursor=newest.path("nextCursor").asText();
    assertThat(keys(response(path+"&sort=newest&limit=1&cursor="+cursor).path("items"))).containsExactly("near");
    assertThat(get(TOKEN,path+"&sort=recommended&cursor="+cursor).statusCode()).isEqualTo(400);
    assertThat(get(TOKEN,path+"&sort=unsupported").statusCode()).isEqualTo(400);

    UUID near=jobs.get("near"), application=UUID.randomUUID();
    database.update("INSERT INTO job_applications(id,job_id,provider_user_id,status) VALUES (?,?,?,'accepted')",
        application,near,established);
    database.update("UPDATE jobs SET status='accepted',assigned_provider_user_id=?,accepted_application_id=? WHERE id=?",
        established,application,near);
    var apply=post(TOKEN,"/jobs/"+near+"/apply");
    assertThat(apply.statusCode()).isEqualTo(409);
    assertThat(apply.body()).contains("no longer open");
    for (var sort:List.of("newest","recommended"))
      assertThat(keys(response(path+"&sort="+sort).path("items"))).containsExactly("far");
  }

  @DisplayName("TC-DSC-005-A Healthy bounded retrieval never asks members to retry")
  @org.junit.jupiter.params.ParameterizedTest
  @org.junit.jupiter.params.provider.ValueSource(ints = {149, 150, 151})
  void recentSourceAtBudgetIsHealthy(int supply) throws Exception {
    database.update("""
        INSERT INTO jobs(seeker_user_id,title,category,description,location_text,location_label,created_at)
        SELECT ?, 'Kitchen ' || n, 'cleaning', 'Clean kitchen', 'Kochi', 'Kochi',
               now() - n * interval '1 minute'
        FROM generate_series(1, ?) n
        """, established, supply);
    String path = "/jobs/discover?sort=recommended&area=Kochi&limit=50";
    var seen = new java.util.HashSet<String>();
    String cursor = "";
    for (int page = 0; page < 3; page++) {
      var result = response(path + cursor);
      assertThat(result.required("partial").booleanValue()).isFalse();
      var ids = result.required("items").findValuesAsText("id");
      assertThat(ids).hasSize(Math.min(50, supply - 50 * page));
      for (String id : ids) assertThat(seen.add(id)).isTrue();
      if (page == 2) {
        assertThat(result.path("nextCursor").isTextual()).isFalse();
      } else {
        assertThat(result.path("nextCursor").isTextual()).isTrue();
        cursor = "&cursor=" + result.get("nextCursor").asText();
      }
    }
    assertThat(seen).hasSize(Math.min(supply, 150));
  }

  @DisplayName("TC-PRF-008-A Discover uses only current service choices for automatic trade matches")
  @Test void clearsSkillMatchesEvenOnAnOpenPage() throws Exception {
    job("recent", "Clean a kitchen", "cleaning", "Kochi", 1, 1, true, "public");
    job("cook", "Prepare meals", "cooking", "Kochi", 2, 1, false, "public");
    job("cook-older", "Prepare dinner", "cooking", "Kochi", 4, 1, true, "public");
    String path = "/jobs/discover?area=Kochi&sort=recommended";
    var initial = response(path).get("items");
    assertThat(keys(initial)).containsExactly("recent", "cook", "cook-older");
    assertThat(initial.findValuesAsText("match")).isEmpty();

    database.update("UPDATE profiles SET service_categories=ARRAY['cooking'] WHERE user_id=?", viewer);
    var selected = response(path + "&limit=1");
    assertThat(keys(selected.get("items"))).containsExactly("cook");
    assertThat(selected.at("/items/0/reason/match").asText()).isEqualTo("trade");
    assertThat(selected.get("nextCursor").isTextual()).isTrue();

    database.update("UPDATE profiles SET service_categories='{}' WHERE user_id=?", viewer);
    var remaining = response(path + "&cursor=" + selected.get("nextCursor").asText()).get("items");
    assertThat(keys(remaining)).containsExactly("cook-older", "recent");
    assertThat(remaining.findValuesAsText("match")).isEmpty();
    assertThat(response(path).get("items")).isEqualTo(initial);
    assertThat(keys(response(path + "&category=cooking").get("items"))).containsExactly("cook", "cook-older");
  }

  @Test void ranksOlderSpecialistHitsOutsideTheChronologicalFrontier() throws Exception {
    job("older","Furniture repair","carpentry","Kochi",240,1,true,"public");
    database.update("UPDATE profiles SET service_categories=ARRAY['carpenter'] WHERE user_id=?",viewer);
    database.update("""
        INSERT INTO jobs(seeker_user_id,title,category,description,location_text,location_label)
        SELECT ?, 'Sweep '||n,'cleaning','Work','Kochi','Kochi' FROM generate_series(1,160) n
        """,established);
    assertThat(response("/jobs/discover?area=Kochi&sort=recommended&limit=1").at("/items/0/title").asText())
        .isEqualTo("Furniture repair");
    assertThat(response("/jobs/discover?area=Kochi&sort=newest&limit=1").at("/items/0/title").asText())
        .startsWith("Sweep ");
  }

  @Test void capturesThreeOrdersForTheFrozenPilot() throws Exception {
    job("exact","Plumbing","maintenance","Kochi",36,1,true,"public");
    job("lexical","Plumber wanted","maintenance","Kochi",1,1,false,"public");
    job("rural","Repair wooden door","carpentry","Wayanad",36,1,true,"public");
    for (int i=0;i<12;i++) job("kochi-"+i,"Kitchen plumbing "+i,"maintenance","Kochi",2+i,1,false,"public");
    var cases = new ArrayList<Map<String,Object>>();
    for (var fixture:List.of(
        List.of("pune","en","Pune","local","",PUNE),
        List.of("kochi","en","Kochi","dense","plumbing","area=Kochi"),
        List.of("kochi-ml","ml","Kochi","dense","പ്ലംബർ","area=Kochi"),
        List.of("kochi-latin","transliterated","Kochi","dense","plambar","area=Kochi"),
        List.of("kochi-typo","en","Kochi","dense","plumbr","area=Kochi"),
        List.of("rural","en","Wayanad","sparse","wooden","area=Wayanad"),
        List.of("empty","en","Jaipur","empty","carpenter","area=Jaipur"))) {
      String q=URLEncoder.encode(fixture.get(4),StandardCharsets.UTF_8);
      String filters=fixture.get(5);
      String path="/jobs/discover?q="+q+"&"+filters;
      var orders=new LinkedHashMap<String,List<String>>();
      for (var sort:List.of("recommended","newest"))
        orders.put(sort,keys(response(path+"&sort="+sort+"&limit=10").path("items")));
      orders.put("text",keys(response("/jobs/search?q="+q+"&"+filters.replace("area=","locationText=")+"&limit=10")));
      assertThat(orders.values()).allSatisfy(order -> assertThat(order).doesNotContain("restricted"));
      cases.add(Map.of("case",fixture.get(0),"language",fixture.get(1),"area",fixture.get(2),"supply",fixture.get(3),
          "query",fixture.get(4),"filters",filters,"orders",orders));
    }
    var output=Path.of("target","discover-ranking-pilot.json");
    Files.createDirectories(output.getParent());
    json.writerWithDefaultPrettyPrinter().writeValue(output.toFile(),Map.of("cases",cases,"jobs",published));
    var exact=response("/jobs/discover?q=plumbing&area=Kochi&sort=recommended");
    assertThat(exact.at("/items/0/title").asText()).isEqualTo("Plumbing");
    assertThat(exact.at("/items/0/reason/match").asText()).isEqualTo("exact");
    assertThat(response("/jobs/discover?q=plambar&area=Kochi&sort=recommended").at("/items/0/reason/match").asText())
        .isEqualTo("keywords");
    assertThat(response("/jobs/discover?q=plumbr&area=Kochi&sort=recommended").at("/items/0/reason/match").asText())
        .isEqualTo("similar");
  }
}
