package com.illamhelp.api;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import com.illamhelp.api.common.CommandReceipts;
import java.net.http.HttpResponse;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;

@EnabledIfEnvironmentVariable(named = "PEOPLE_TEST_DB_PORT", matches = "[0-9]+")
class MemberCommandHttpTest extends MemberHttpContract {
  @org.springframework.beans.factory.annotation.Autowired CommandReceipts receipts;
  private static final String WEB = "illamhelp-member-web";
  private static final String ANDROID = "illamhelp-member-android";
  private static final String IOS = "illamhelp-member-ios";
  private static final String JOB = """
      {"category":"plumbing","title":"Fix a pipe","description":"Repair a kitchen pipe","locationText":"Pune","visibility":"public"}
      """;
  private final UUID owner = UUID.randomUUID(), first = UUID.randomUUID(), second = UUID.randomUUID();

  @BeforeEach void signIn() {
    member(owner,"p11_owner","Owner");
    member(first,"p11_first","First");
    member(second,"p11_second","Second");
    identity(owner, WEB);
    identity(first, ANDROID);
    identity(second, IOS);
  }

  @AfterEach void clearMembers() {
    database.update("DELETE FROM notifications WHERE user_id IN (?,?,?)",owner,first,second);
    database.update("DELETE FROM jobs WHERE seeker_user_id IN (?,?,?)",owner,first,second);
    database.update("DELETE FROM users WHERE id IN (?,?,?)",owner,first,second);
  }

  private JsonNode success(HttpResponse<String> reply) throws Exception {
    assertThat(reply.statusCode()).as(reply.body()).isEqualTo(201);
    return json.readTree(reply.body());
  }

  private String resource(HttpResponse<String> reply) throws Exception { return success(reply).get("id").asText(); }

  private int count(String sql, Object... args) { return database.queryForObject(sql,Integer.class,args); }

  private List<HttpResponse<String>> together(Callable<HttpResponse<String>> a, Callable<HttpResponse<String>> b) throws Exception {
    var gate = new CyclicBarrier(2);
    try (var threads = Executors.newVirtualThreadPerTaskExecutor()) {
      var left = threads.submit(() -> { gate.await(5,TimeUnit.SECONDS); return a.call(); });
      var right = threads.submit(() -> { gate.await(5,TimeUnit.SECONDS); return b.call(); });
      return List.of(left.get(15,TimeUnit.SECONDS),right.get(15,TimeUnit.SECONDS));
    }
  }

  @Test void publicPostReachesAnotherMembersDiscoverWhileRelayIsStopped() throws Exception {
    long start = System.nanoTime();
    String id = resource(send(WEB,"/jobs",JOB));
    var response = get(ANDROID,"/jobs/discover?sort=newest&category=plumbing");
    assertThat(response.statusCode()).isEqualTo(200);
    assertThat(json.readTree(response.body()).at("/items/0/id").asText()).isEqualTo(id);
    assertThat(count("SELECT count(*) FROM internal_event_outbox WHERE aggregate_key=? AND status='pending'",id)).isOne();
    System.out.printf("P13 authenticated POST through first Discover HTTP response %.3fs%n",(System.nanoTime()-start)/1e9);
  }

  @Test void postReplayBindsActorContentAndExpiry() throws Exception {
    String key = newCommandKey();
    var replies = together(() -> send(WEB,"/jobs",JOB,key), () -> send(WEB,"/jobs",JOB,key));
    String id = resource(replies.getFirst());
    assertThat(resource(replies.getLast())).isEqualTo(id);
    assertThat(resource(send(WEB,"/jobs",JOB,key))).isEqualTo(id);
    assertThat(send(WEB,"/jobs",JOB.replace("Pune","Delhi"),key).statusCode()).isEqualTo(409);
    assertThat(resource(send(ANDROID,"/jobs",JOB,key))).isNotEqualTo(id);
    assertThat(send(WEB,"/jobs",JOB,null).statusCode()).isEqualTo(400);
    assertThat(send(WEB,"/jobs",JOB,"invalid").statusCode()).isEqualTo(400);
    String old = Instant.now().minusSeconds(86401).getEpochSecond() + "." + UUID.randomUUID();
    assertThat(send(WEB,"/jobs",JOB,old).statusCode()).isEqualTo(409);
    assertThat(count("SELECT count(*) FROM jobs WHERE seeker_user_id=?",owner)).isOne();
    assertThat(count("SELECT count(*) FROM internal_event_outbox WHERE aggregate_key=?",id)).isOne();
    assertThat(count("SELECT count(*) FROM audit_events WHERE actor_user_id=? AND event_type='job_created'",owner)).isOne();
    assertThat(count("SELECT count(*) FROM command_receipts WHERE actor_id=?",owner)).isOne();
  }

  @Test void failedCommandRollsBackAndExpiredReceiptsCannotRecreateAJob() throws Exception {
    String key = newCommandKey();
    String invalid = JOB.replace("\"visibility\"", "\"locationLatitude\":18.5,\"visibility\"");
    assertThat(send(WEB, "/jobs", invalid, key).statusCode()).isEqualTo(400);
    assertThat(count("SELECT count(*) FROM command_receipts WHERE actor_id=?", owner)).isZero();
    String job = resource(send(WEB, "/jobs", JOB, key));
    String old = Instant.now().minusSeconds(90000).getEpochSecond() + "." + UUID.randomUUID();
    database.update("""
        INSERT INTO command_receipts(actor_id,operation,command_key,payload_hash,resource_id,expires_at)
        VALUES (?,'jobs.post',?,'expired',?::uuid,now()-interval '1 hour')
        """, owner, old, job);
    receipts.removeExpired();
    assertThat(count("SELECT count(*) FROM command_receipts WHERE actor_id=?", owner)).isOne();
    assertThat(send(WEB, "/jobs", JOB, old).statusCode()).isEqualTo(409);
    assertThat(resource(send(WEB, "/jobs", JOB, key))).isEqualTo(job);
  }

  @Test void cancelledBookingCannotBeReadByAnotherMemberThroughTheCommand() throws Exception {
    String job = resource(send(WEB, "/jobs", JOB.replace("public", "connections_only")));
    String cancel = "/jobs/" + job + "/booking/cancel";
    success(post(WEB, cancel));
    var other = post(ANDROID, cancel);
    assertThat(other.statusCode()).isEqualTo(400);
    assertThat(other.body()).doesNotContain("Repair a kitchen pipe", "Pune");
    assertThat(count("SELECT count(*) FROM audit_events WHERE event_type='booking_cancelled' AND metadata->>'jobId'=?", job)).isOne();
  }

  @Test void competingAssignmentsAndRetriedBookingAcksHaveOneWinner() throws Exception {
    String job = resource(send(WEB,"/jobs",JOB));
    String path = "/jobs/" + job;
    var applications = together(() -> post(ANDROID,path+"/apply"), () -> post(IOS,path+"/apply"));
    String a = resource(applications.getFirst()), b = resource(applications.getLast());
    String keyA = newCommandKey(), keyB = newCommandKey();
    var decisions = together(() -> send(WEB,"/jobs/applications/"+a+"/accept","{}",keyA),
        () -> send(WEB,"/jobs/applications/"+b+"/accept","{}",keyB));
    assertThat(decisions.stream().filter(r -> r.statusCode()==201)).hasSize(1);
    boolean firstWon = decisions.getFirst().statusCode()==201;
    var losing = firstWon ? decisions.getLast() : decisions.getFirst();
    assertThat(losing.statusCode()).isIn(400,409);
    String winner = firstWon ? a : b, worker = firstWon ? ANDROID : IOS;
    assertThat(resource(send(WEB,"/jobs/applications/"+winner+"/accept","{}",firstWon ? keyA : keyB))).isEqualTo(winner);
    assertThat(count("SELECT count(*) FROM job_applications WHERE job_id=?::uuid AND status='accepted'",job)).isOne();
    assertThat(count("SELECT count(*) FROM job_applications WHERE job_id=?::uuid AND status='rejected'",job)).isOne();
    assertThat(count("SELECT count(*) FROM audit_events WHERE event_type='job_application_accepted' AND metadata->>'jobId'=?",job)).isOne();
    assertThat(count("SELECT count(DISTINCT user_id) FROM notifications WHERE type='job_application_accepted' AND data->>'jobId'=?",job)).isEqualTo(2);
    for (String action : List.of("start","complete","payment-done","payment-received","close")) {
      String token = List.of("start","payment-received").contains(action) ? worker : WEB;
      String command = path+"/booking/"+action, key = newCommandKey();
      for (var reply : together(() -> send(token,command,"{}",key), () -> send(token,command,"{}",key))) {
        assertThat(resource(reply)).isEqualTo(job);
      }
    }
    assertThat(database.queryForObject("SELECT status::text FROM jobs WHERE id=?::uuid",String.class,job)).isEqualTo("closed");
    assertThat(count("SELECT count(*) FROM audit_events WHERE event_type LIKE 'booking_%' AND metadata->>'jobId'=?",job)).isEqualTo(5);
    assertThat(count("SELECT count(*) FROM notifications WHERE data->>'jobId'=?",job)).isEqualTo(5);
  }

  @Test void terminalApplicationStaysFinalAcrossDevicesAndOldKeys() throws Exception {
    String path="/jobs/"+resource(send(WEB,"/jobs",JOB))+"/apply";
    String key=newCommandKey();
    String id=resource(send(ANDROID,path,"{}",key));
    identity(first,IOS);
    String decision=newCommandKey();
    String withdraw="/jobs/applications/"+id+"/withdraw";
    assertThat(resource(send(IOS,withdraw,"{}",decision))).isEqualTo(id);
    assertThat(resource(send(ANDROID,withdraw,"{}",decision))).isEqualTo(id);
    assertThat(send(ANDROID,path,"{}",key).statusCode()).isEqualTo(409);
    assertThat(post(IOS,path).statusCode()).isEqualTo(409);
    assertThat(count("SELECT count(*) FROM audit_events WHERE actor_user_id=? AND event_type='job_application_withdrawn'",first)).isOne();
  }

  private String invite(String name) { return "{\"targetUserId\":\""+name+"\"}"; }

  @Test void oppositeInvitesAndLateDecisionsNeverAffectANewInvitation() throws Exception {
    String request="/connections/request";
    var crossed=together(() -> send(WEB,request,invite("p11_first")), () -> send(ANDROID,request,invite("p11_owner")));
    var row=success(crossed.getFirst());
    assertThat(resource(crossed.getLast())).isEqualTo(row.get("id").asText());
    String edge=row.get("id").asText(), invitation=row.get("invitationId").asText();
    boolean ownerSent=row.get("requestedByUserId").asText().equals("p11_owner");
    String receiver=ownerSent?ANDROID:WEB;
    String key=newCommandKey(), decline="/connections/"+invitation+"/decline";
    success(send(receiver,decline,"{}",key));
    success(send(receiver,decline,"{}",key));
    String next=success(send(WEB,request,invite("p11_first"))).get("invitationId").asText();
    assertThat(next).isNotEqualTo(invitation);
    assertThat(send(receiver,decline,"{}",key).statusCode()).isEqualTo(404);
    assertThat(post(receiver,decline).statusCode()).isEqualTo(404);
    identity(first,IOS);
    for(var reply:together(() -> post(ANDROID,"/connections/"+next+"/accept"), () -> post(IOS,"/connections/"+next+"/accept"))) success(reply);
    for(var reply:together(() -> post(WEB,"/connections/"+edge+"/block"), () -> post(ANDROID,"/connections/"+edge+"/block"))) success(reply);
    assertThat(count("SELECT count(*) FROM audit_events WHERE metadata->>'connectionId'=? AND event_type='connection_requested'",edge)).isEqualTo(2);
    for(String status:List.of("accepted","declined","blocked")) {
      assertThat(count("SELECT count(*) FROM audit_events WHERE metadata->>'connectionId'=? AND event_type=?",edge,"connection_"+status)).isOne();
    }
    assertThat(count("SELECT count(*) FROM notifications WHERE data->>'connectionId'=?",edge)).isEqualTo(4);
  }

  @Test void withdrawingASentInvitationDoesNotNotifyTheSenderOfADecline() throws Exception {
    var invitation = success(send(WEB, "/connections/request", invite("p11_first")));
    String edge = invitation.get("id").asText();
    String decline = "/connections/" + invitation.get("invitationId").asText() + "/decline";
    String key = newCommandKey();
    success(send(WEB, decline, "{}", key));
    success(send(WEB, decline, "{}", key));
    assertThat(count("SELECT count(*) FROM audit_events WHERE metadata->>'connectionId'=? AND event_type='connection_withdrawn'", edge)).isOne();
    assertThat(count("SELECT count(*) FROM notifications WHERE user_id=? AND data->>'connectionId'=?", owner, edge)).isZero();
    assertThat(count("SELECT count(*) FROM notifications WHERE data->>'connectionId'=?", edge)).isOne();
  }

  @Test void simultaneousInvitationsShareTheLastRecipientSlot() throws Exception {
    database.update("INSERT INTO invitation_pressure VALUES (?,date_trunc('hour',now()),29)",owner);
    String body=invite("p11_owner");
    var replies=together(() -> send(ANDROID,"/connections/request",body), () -> send(IOS,"/connections/request",body));
    assertThat(replies.stream().map(HttpResponse::statusCode)).containsExactlyInAnyOrder(201,429);
    assertThat(count("SELECT count(*) FROM connections WHERE user_a_id=? OR user_b_id=?",owner,owner)).isOne();
    assertThat(count("SELECT count(*) FROM notifications WHERE user_id=?",owner)).isOne();
    assertThat(count("SELECT received FROM invitation_pressure WHERE recipient_id=?",owner)).isEqualTo(30);
    database.update("UPDATE invitation_pressure SET window_start=now()-interval '2 hours' WHERE recipient_id=?",owner);
    success(send(replies.getFirst().statusCode()==429 ? ANDROID : IOS,"/connections/request",body));
    assertThat(count("SELECT received FROM invitation_pressure WHERE recipient_id=?",owner)).isOne();
  }
}
