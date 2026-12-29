package com.illamhelp.api;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import com.illamhelp.api.common.CommandReceipts;
import com.illamhelp.api.jobs.JobsService;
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
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.transaction.support.TransactionTemplate;

@EnabledIfEnvironmentVariable(named = "PEOPLE_TEST_DB_PORT", matches = "[0-9]+")
class MemberCommandHttpTest extends MemberHttpContract {
  @Autowired CommandReceipts receipts;
  @Autowired TransactionTemplate transaction;
  @Autowired JobsService jobs;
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
    clearWorkerApproval(first, second);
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
    assertThat(other.statusCode()).isEqualTo(404);
    assertThat(other.body()).doesNotContain("Repair a kitchen pipe", "Pune");
    assertThat(count("SELECT count(*) FROM audit_events WHERE event_type='booking_cancelled' AND metadata->>'jobId'=?", job)).isOne();
  }

  @Test void competingAssignmentsAndRetriedBookingAcksHaveOneWinner() throws Exception {
    approveWorker(first);
    approveWorker(second);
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
    String outsider = firstWon ? IOS : ANDROID;
    for (String action : List.of("start", "complete", "payment-done", "payment-received", "close", "cancel")) {
      var denied = post(outsider, path + "/booking/" + action);
      assertThat(denied.statusCode()).isEqualTo(404);
      assertThat(denied.body()).contains("Job unavailable").doesNotContain(winner);
    }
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
      if (action.equals("complete")) {
        assertThat(send(WEB, path + "/booking/cancel", "{\"applicationId\":\"" + winner + "\"}").statusCode()).isEqualTo(409);
      }
    }
    assertThat(database.queryForObject("SELECT status::text FROM jobs WHERE id=?::uuid",String.class,job)).isEqualTo("closed");
    assertThat(count("SELECT count(*) FROM audit_events WHERE event_type LIKE 'booking_%' AND metadata->>'jobId'=?",job)).isEqualTo(5);
    UUID assigned = firstWon ? first : second, declined = firstWon ? second : first;
    assertThat(alertTypes(job, owner)).containsExactlyInAnyOrder("job_application_received", "job_application_received",
        "job_application_accepted", "job_booking_started", "job_payment_received");
    assertThat(alertTypes(job, assigned)).containsExactlyInAnyOrder("job_application_accepted",
        "job_booking_completed", "job_payment_done", "job_booking_closed");
    assertThat(alertTypes(job, declined)).containsExactly("job_application_rejected");
    var notice = database.queryForObject("SELECT data::text FROM notifications WHERE user_id=?", String.class, declined);
    assertThat(notice).doesNotContain(winner, assigned.toString(), "shortlist");
    JsonNode mine = read(firstWon ? IOS : ANDROID, "/jobs/mine/applications").at("/items/0");
    assertThat(mine.path("status").asText()).isEqualTo("rejected");
    assertThat(mine.get("job").isNull()).isTrue();
  }

  private List<String> alertTypes(String job, UUID user) {
    return database.queryForList("SELECT type::text FROM notifications WHERE data->>'jobId'=? AND user_id=?",
        String.class, job, user);
  }

  private JsonNode read(String actor, String path) throws Exception {
    var reply = get(actor, path);
    assertThat(reply.statusCode()).as(reply.body()).isEqualTo(200);
    return json.readTree(reply.body());
  }

  @Test void cancellationFinalizesOnlyActiveApplicantsAndReplaysWithoutRepeatingAlerts() throws Exception {
    String job = resource(send(WEB, "/jobs", JOB)), path = "/jobs/" + job;
    String key = newCommandKey();
    String active = resource(send(ANDROID, path + "/apply", "{}", key));
    String withdrawn = resource(post(IOS, path + "/apply"));
    success(post(WEB, "/jobs/applications/" + active + "/shortlist"));
    success(post(IOS, "/jobs/applications/" + withdrawn + "/withdraw"));
    String cancel = path + "/booking/cancel", retry = newCommandKey();
    for (var reply : together(() -> send(WEB, cancel, "{}", retry), () -> send(WEB, cancel, "{}", retry))) success(reply);
    assertThat(alertTypes(job, first)).containsExactly("job_application_cancelled");
    assertThat(alertTypes(job, second)).isEmpty();
    assertThat(read(IOS, "/jobs/mine/applications").at("/items/0/status").asText()).isEqualTo("withdrawn");
    JsonNode row = read(ANDROID, "/jobs/mine/applications").at("/items/0");
    assertThat(row.get("job").isNull()).isTrue();
    assertThat(row.path("status").asText()).isEqualTo("cancelled");
    assertThat(read(ANDROID, "/notifications").at("/items/0/title").asText()).isEqualTo("Job cancelled");
    assertThat(send(ANDROID, path + "/apply", "{}", key).statusCode()).isEqualTo(409);
    assertThat(post(ANDROID, "/jobs/applications/" + active + "/withdraw").statusCode()).isEqualTo(409);
    assertThat(post(WEB, "/jobs/applications/" + active + "/reject").statusCode()).isEqualTo(409);
  }

  @Test void onlyTheCurrentAssignmentCanBeRevokedBeforeTheDatabaseDeadline() throws Exception {
    approveWorker(first);
    approveWorker(second);
    String job = resource(send(WEB, "/jobs", JOB)), path = "/jobs/" + job;
    String application = resource(post(ANDROID, path + "/apply"));
    success(post(WEB, "/jobs/applications/" + application + "/accept"));
    String revoke = path + "/booking/revoke-assignment", key = newCommandKey();
    String body = "{\"applicationId\":\"" + application + "\"}";
    var ownerView = read(WEB, path);
    var deadline = Instant.parse(ownerView.path("assignmentRevokeUntil").asText());
    var now = Instant.parse(ownerView.path("serverNow").asText());
    assertThat(java.time.Duration.between(now, deadline).toSeconds()).isBetween(1700L, 1800L);
    assertThat(read(ANDROID, path).path("assignmentRevokeUntil").isNull()).isTrue();
    assertThat(post(WEB, revoke).statusCode()).isEqualTo(400);
    assertThat(send(ANDROID, revoke, body).statusCode()).isEqualTo(403);
    for (int i = 0; i < 2; i++) assertThat(success(send(WEB, revoke, body, key)).path("status").asText()).isEqualTo("posted");
    assertThat(read(ANDROID, "/jobs/mine/applications").at("/items/0/status").asText()).isEqualTo("rejected");
    assertThat(read(ANDROID, "/jobs/mine/assigned").path("items").size()).isZero();
    assertThat(post(ANDROID, path + "/apply").statusCode()).isEqualTo(409);
    assertThat(alertTypes(job, first)).containsExactlyInAnyOrder("job_application_accepted", "job_assignment_revoked");
    assertThat(read(WEB, "/notifications").at("/items/0/body").asText()).contains("new applications");

    String next = resource(post(IOS, path + "/apply"));
    success(post(WEB, "/jobs/applications/" + next + "/accept"));
    assertThat(post(WEB, path + "/booking/cancel").statusCode()).isEqualTo(409);
    assertThat(send(WEB, path + "/booking/cancel", body).statusCode()).isEqualTo(409);
    assertThat(send(WEB, revoke, body, key).statusCode()).isEqualTo(409);
    assertThat(send(WEB, revoke, body).statusCode()).isEqualTo(409);
    database.update("UPDATE job_applications SET updated_at=clock_timestamp()-interval '31 minutes' WHERE id=?::uuid", next);
    var expired = read(WEB, path);
    assertThat(Instant.parse(expired.path("assignmentRevokeUntil").asText())).isBefore(Instant.parse(expired.path("serverNow").asText()));
    var conflict = send(WEB, revoke, body.replace(application, next));
    assertThat(conflict.statusCode()).isEqualTo(409);
    assertThat(conflict.body()).contains("ASSIGNMENT_REVOKE_EXPIRED");
    assertThat(alertTypes(job, second)).containsExactly("job_application_accepted");
    assertThat(read(WEB, path).path("acceptedApplicationId").asText()).isEqualTo(next);
  }

  @Test void cancellationAndStartSerializeAndReconcileOnBothClients() throws Exception {
    approveWorker(first);
    String job = resource(send(WEB, "/jobs", JOB)), path = "/jobs/" + job;
    String id = resource(post(ANDROID, path + "/apply"));
    success(post(WEB, "/jobs/applications/" + id + "/accept"));
    var replies = together(() -> post(ANDROID, path + "/booking/start"), () -> send(WEB, path + "/booking/cancel", "{\"applicationId\":\"" + id + "\"}"));
    success(replies.getLast());
    assertThat(replies.getFirst().statusCode()).isIn(201, 409);
    assertThat(alertTypes(job, owner).contains("job_booking_started")).isEqualTo(replies.getFirst().statusCode() == 201);
    assertThat(alertTypes(job, first)).containsExactlyInAnyOrder("job_application_accepted", "job_booking_cancelled");
    for (String actor : List.of(WEB, ANDROID)) assertThat(read(actor, path).path("status").asText()).isEqualTo("cancelled");
    assertThat(read(ANDROID, "/jobs/mine/applications").at("/items/0/status").asText()).isEqualTo("rejected");
  }

  @Test void rollbackDiscardsTheBatchAlertsAndReceiptBeforeAnIdenticalRetry() throws Exception {
    String job = resource(send(WEB, "/jobs", JOB)), path = "/jobs/" + job;
    String key = newCommandKey();
    success(post(ANDROID, path + "/apply"));
    success(post(IOS, path + "/apply"));
    transaction.executeWithoutResult(tx -> {
      receipts.run(owner.toString(), "jobs.cancel", key, job, new JobsService.CancelBookingRequest(null, null),
          () -> jobs.cancelBooking(job, owner.toString(), null, null), ignored -> { throw new AssertionError("unexpected replay"); });
      assertThat(alertTypes(job, first)).containsExactly("job_application_cancelled");
      assertThat(alertTypes(job, second)).containsExactly("job_application_cancelled");
      tx.setRollbackOnly();
    });
    assertThat(count("SELECT count(*) FROM command_receipts WHERE actor_id=? AND command_key=?", owner, key)).isZero();
    assertThat(count("SELECT count(*) FROM audit_events WHERE event_type='booking_cancelled' AND metadata->>'jobId'=?",job)).isZero();
    assertThat(alertTypes(job, first)).isEmpty();
    assertThat(alertTypes(job, second)).isEmpty();
    assertThat(read(ANDROID, path).get("status").asText()).isEqualTo("posted");
    success(send(WEB, path + "/booking/cancel", "{}", key));
    assertThat(alertTypes(job, first)).containsExactly("job_application_cancelled");
    assertThat(alertTypes(job, second)).containsExactly("job_application_cancelled");
  }

  @Test void concurrentStartAndRevokeHaveOneDurableWinner() throws Exception {
    approveWorker(first);
    String job = resource(send(WEB, "/jobs", JOB)), path = "/jobs/" + job;
    String id = resource(post(ANDROID, path + "/apply"));
    success(post(WEB, "/jobs/applications/" + id + "/accept"));
    var replies = together(() -> post(ANDROID, path + "/booking/start"),
        () -> send(WEB, path + "/booking/revoke-assignment", "{\"applicationId\":\"" + id + "\"}"));
    boolean started = replies.getFirst().statusCode() == 201;
    assertThat(replies.getFirst().statusCode()).isEqualTo(started ? 201 : 404);
    assertThat(replies.getLast().statusCode()).isEqualTo(started ? 409 : 201);
    assertThat(read(WEB, path).path("status").asText()).isEqualTo(started ? "in_progress" : "posted");
    assertThat(read(ANDROID, "/jobs/mine/applications").at("/items/0/status").asText())
        .isEqualTo(started ? "accepted" : "rejected");
    assertThat(alertTypes(job, owner)).containsExactlyInAnyOrder("job_application_received", "job_application_accepted",
        started ? "job_booking_started" : "job_assignment_revoked");
    assertThat(alertTypes(job, first).contains("job_assignment_revoked")).isEqualTo(!started);
  }

  @Test void inboxIsAccountScopedExpiresAndKeepsTheFirstReadAcrossDevices() throws Exception {
    identity(first, IOS);
    UUID current = UUID.randomUUID(), old = UUID.randomUUID();
    database.update("""
        INSERT INTO notifications(id,user_id,type,title,body,created_at) VALUES
          (?,?,'job_booking_completed','Done','Check work',now()),
          (?,?,'job_booking_completed','Old','Expired',now()-interval '90 days'),
          (gen_random_uuid(),?,'job_booking_completed','Other','Other',now())
        """, current, first, old, first, owner);
    String countPath = "/notifications/unread-count", inbox = "/notifications?unreadOnly=true";
    var page = read(ANDROID, inbox);
    assertThat(page.path("unreadCount").asInt()).isOne();
    assertThat(page.path("items").size()).isOne();
    String mark = "/notifications/" + current + "/read";
    assertThat(patch(WEB, mark).statusCode()).isEqualTo(404);
    assertThat(patch(IOS, "/notifications/" + old + "/read").statusCode()).isEqualTo(404);
    var replies = together(() -> patch(ANDROID, mark), () -> patch(IOS, mark));
    for (var reply : replies) assertThat(reply.statusCode()).as(reply.body()).isEqualTo(200);
    assertThat(json.readTree(replies.getFirst().body()).get("readAt"))
        .isEqualTo(json.readTree(replies.getLast().body()).get("readAt"));
    assertThat(read(ANDROID, countPath).get("unreadCount").asInt()).isZero();
    assertThat(read(IOS, inbox).path("items").size()).isZero();
    assertThat(json.readTree(patch(IOS, "/notifications/read-all").body()).get("updated").asInt()).isZero();
    assertThat(read(WEB, countPath).get("unreadCount").asInt()).isOne();
    assertThat(count("SELECT count(*) FROM notifications WHERE id=? AND NOT read", old)).isOne();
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

  private void assertConnectionAlerts(String actor, String edge, String... types) throws Exception {
    var inbox = read(actor, "/notifications").get("items");
    var actual = new java.util.ArrayList<String>();
    for (var alert : inbox) {
      actual.add(alert.get("type").asText());
      assertThat(alert.get("data")).isEqualTo(json.createObjectNode().put("connectionId", edge));
      assertThat(alert.get("body").asText()).doesNotContain("p11_", owner.toString(), first.toString());
    }
    assertThat(actual).containsExactlyInAnyOrder(types);
  }

  @Test void simultaneousStrangerBlocksCreateOnePrivatePairAndOneAuditEvent() throws Exception {
    String targetFirst = "{\"targetUserId\":\"p11_first\"}";
    String targetOwner = "{\"targetUserId\":\"p11_owner\"}";
    String key = newCommandKey();
    var replies = together(() -> send(WEB, "/people/block", targetFirst, key),
        () -> send(ANDROID, "/people/block", targetOwner, key));
    for (var reply : replies) {
      assertThat(reply.statusCode()).as(reply.body()).isEqualTo(200);
      assertThat(json.readTree(reply.body())).isEqualTo(json.createObjectNode().put("status", "blocked"));
    }
    assertThat(send(WEB, "/people/block", targetFirst, key).body()).isEqualTo(replies.get(0).body());
    assertThat(send(ANDROID, "/people/block", targetOwner, key).body()).isEqualTo(replies.get(1).body());
    assertThat(count("SELECT count(*) FROM connections WHERE ? IN (user_a_id,user_b_id) AND status='blocked'", owner)).isOne();
    assertThat(count("""
        SELECT count(*) FROM audit_events WHERE actor_user_id IN (?,?) AND event_type='connection_blocked'
        """, owner, first)).isOne();
    assertThat(count("SELECT count(*) FROM notifications WHERE user_id IN (?,?)", owner, first)).isZero();
  }

  @Test void oppositeInvitesAndLateDecisionsNeverAffectANewInvitation() throws Exception {
    String request="/connections/request";
    var crossed=together(() -> send(WEB,request,invite("p11_first")), () -> send(ANDROID,request,invite("p11_owner")));
    var row=success(crossed.getFirst());
    assertThat(resource(crossed.getLast())).isEqualTo(row.get("id").asText());
    String edge=row.get("id").asText(), invitation=row.get("invitationId").asText();
    boolean ownerSent=row.get("requestedByUserId").asText().equals("p11_owner");
    String receiver=ownerSent?ANDROID:WEB;
    String sender=ownerSent?WEB:ANDROID;
    assertConnectionAlerts(receiver, edge, "connection_request_received");
    assertConnectionAlerts(sender, edge);
    assertConnectionAlerts(IOS, edge);
    String key=newCommandKey(), decline="/connections/"+invitation+"/decline";
    success(send(receiver,decline,"{}",key));
    success(send(receiver,decline,"{}",key));
    assertConnectionAlerts(sender, edge, "connection_request_declined");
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
    assertConnectionAlerts(WEB, edge, ownerSent ? "connection_request_declined" : "connection_request_received",
        "connection_request_accepted");
    assertConnectionAlerts(IOS, edge, ownerSent ? "connection_request_received" : "connection_request_declined",
        "connection_request_received");
  }

  @Test void withdrawingASentInvitationDoesNotNotifyTheSenderOfADecline() throws Exception {
    var invitation = success(send(WEB, "/connections/request", invite("p11_first")));
    String edge = invitation.get("id").asText();
    String decline = "/connections/" + invitation.get("invitationId").asText() + "/decline";
    String key = newCommandKey();
    success(send(WEB, decline, "{}", key));
    success(send(WEB, decline, "{}", key));
    assertThat(count("SELECT count(*) FROM audit_events WHERE metadata->>'connectionId'=? AND event_type='connection_withdrawn'", edge)).isOne();
    assertConnectionAlerts(WEB, edge);
    assertConnectionAlerts(ANDROID, edge, "connection_request_received");
    assertConnectionAlerts(IOS, edge);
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
