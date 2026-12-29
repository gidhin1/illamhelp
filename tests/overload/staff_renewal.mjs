// Run inside the temporary admin wrapper, once per generated MFA identity.
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { staffCode, supervisorCode } from "../../scripts/e2e-staff-otp.cjs";

const env = process.env;
const container = env.KEYCLOAK_CONTAINER_NAME;
const username = env.E2E_ADMIN_USERNAME;
const realm = "illamhelp";
const client = "illamhelp-api";
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
let stage = "disposable fixture checks";

function requireCheck(condition) {
  if (!condition) throw new Error("Fixture expectation failed");
}

function docker(...args) {
  return execFileSync("docker", args, {
    encoding: "utf8", timeout: 20_000, stdio: ["ignore", "pipe", "pipe"]
  }).trim();
}

function kc(...args) {
  return docker("exec", container, "/opt/keycloak/bin/kcadm.sh", ...args,
    "--server", "http://localhost:8080", "-r", realm);
}

function checkFixture() {
  requireCheck(["application", "issuer"].includes(env.STAFF_ROLE_SOURCE));
  requireCheck(/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}\/api$/.test(env.PW_ADMIN_API_BASE_URL));
  requireCheck(/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/.test(env.KEYCLOAK_URL));
  requireCheck(env.PW_ADMIN_API_BASE_URL !== env.KEYCLOAK_URL + "/api");
  requireCheck(env.KEYCLOAK_REALM === realm && env.KEYCLOAK_CLIENT_ID === client);
  requireCheck(/^[a-f0-9]{64}$/.test(container));
  requireCheck(!env.DOCKER_HOST || env.DOCKER_HOST.startsWith("unix://"));
  requireCheck(docker("context", "inspect", "--format", "{{(index .Endpoints \"docker\").Host}}").startsWith("unix://"));
  const format = '{{.Id}} {{.State.Running}} {{.HostConfig.AutoRemove}} {{index .Config.Labels "illamhelp.fixture"}}';
  requireCheck(docker("inspect", "--type", "container", "--format", format, container)
    === container + " true true staff-renewal");
  requireCheck("http://" + docker("port", container, "8080/tcp") === env.KEYCLOAK_URL);
  requireCheck(/^ops_admin_[a-f0-9]{16}$/.test(username) && /^Adm![a-f0-9]{36}9aZ$/.test(env.E2E_ADMIN_PASSWORD));
  requireCheck(/^ops_supervisor_[a-f0-9]{16}$/.test(env.E2E_SUPERVISOR_USERNAME));
  requireCheck(/^Sup![a-f0-9]{36}9aZ$/.test(env.E2E_SUPERVISOR_PASSWORD));
  requireCheck(/^[a-f0-9]{48}$/.test(env.E2E_SUPERVISOR_OTP_SECRET));
  requireCheck(env.E2E_SUPERVISOR_OTP_SECRET !== env.E2E_ADMIN_OTP_SECRET);
  requireCheck(uuid.test(env.E2E_ADMIN_USER_ID) && uuid.test(env.E2E_SUPERVISOR_USER_ID) &&
    env.E2E_ADMIN_USER_ID !== env.E2E_SUPERVISOR_USER_ID);
  requireCheck(/^[a-f0-9]{48}$/.test(env.E2E_ADMIN_OTP_SECRET));
  const state = resolve(env.E2E_ADMIN_STATE_FILE ?? ".cache/e2e-admin-state.env");
  requireCheck(!env.KEYCLOAK_SERVICE_SECRET && !existsSync(resolve(state, "../../.env")));
  requireCheck(state.endsWith("/.cache/e2e-admin-state.env") && lstatSync(state).isFile());
  const receipt = readFileSync(state, "utf8");
  const tag = receipt.match(/^CREATION_TAG=([a-f0-9]{24})$/m)?.[1];
  requireCheck(Boolean(tag));
  requireCheck(receipt ===
    `ISSUER=${container}\nDATABASE=${env.STAFF_POSTGRES_ID}\nDB_NAME=postgres\nREALM=${realm}\n` +
    `CREATION_TAG=${tag}\nADMIN_USERNAME=${username}\nADMIN_ID=${env.E2E_ADMIN_USER_ID}\n` +
    `SUPERVISOR_USERNAME=${env.E2E_SUPERVISOR_USERNAME}\nSUPERVISOR_ID=${env.E2E_SUPERVISOR_USER_ID}\n` +
    "GRANT_STARTED=yes\nGRANTED=yes\n");
  return tag;
}

// Synchronous container checks can outlast the API's idle HTTP timeout. Keep
// each request independent and never retry a potentially spent refresh grant.
async function auth(path, payload, expected) {
  const response = await fetch(env.PW_ADMIN_API_BASE_URL + "/auth/" + path, {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(15_000),
    headers: { "Content-Type": "application/json", Connection: "close" }, body: JSON.stringify(payload)
  });
  if (response.status !== expected) {
    stage += " HTTP " + response.status + " expected " + expected;
    requireCheck(false);
  }
  const body = await response.json();
  if (expected === 201) {
    stage += " response fields";
    requireCheck(body.username === (payload.username || username) && body.roles.includes("admin"));
    requireCheck(body.accessToken && body.refreshToken);
  } else {
    requireCheck(!("accessToken" in body) && !("refreshToken" in body));
    for (const value of [payload.refreshToken, payload.password, payload.otp]) {
      if (value) requireCheck(!JSON.stringify(body).includes(value));
    }
  }
  return body;
}

async function staffRequest(token, path, expected, payload) {
  const reply = await fetch(env.PW_ADMIN_API_BASE_URL + path, {
    method: payload ? "POST" : "GET", redirect: "error", signal: AbortSignal.timeout(15_000),
    headers: { Authorization: "Bearer " + token, "Content-Type": "application/json", Connection: "close" },
    body: payload ? JSON.stringify(payload) : undefined
  });
  if (!expected.includes(reply.status)) {
    stage += " HTTP " + reply.status;
    requireCheck(false);
  }
  const body = await reply.text();
  requireCheck(!body.includes(token));
  return { status: reply.status, body };
}

async function measureBearer(active, withdrawnAt) {
  stage = "issued bearer measurement";
  requireCheck(active.expiresIn > 0 && active.expiresIn <= 30);
  let last = "none";
  while (performance.now() - withdrawnAt < 120_000) {
    const { status, body } = await staffRequest(active.accessToken, "/auth/me", [200, 401]);
    const elapsed = Math.round(performance.now() - withdrawnAt);
    if (status === 401) {
      requireCheck(!body.includes(active.userId));
      console.log("Bearer probe: last 200 at " + last + ", first 401 at " + elapsed + " ms.");
      return;
    }
    requireCheck(JSON.parse(body).userId === active.userId);
    last = elapsed + " ms";
    await sleep(2000);
  }
  throw new Error("Bearer remained valid beyond the measurement window");
}

async function revokeApplicationRole(active) {
  stage = "disposable database checks";
  const db = env.STAFF_POSTGRES_ID;
  requireCheck(/^[a-f0-9]{64}$/.test(db) && db !== container);
  const format = '{{.Id}} {{.State.Running}} {{.HostConfig.AutoRemove}} {{index .Config.Labels "illamhelp.staff-issuer"}}';
  requireCheck(docker("inspect", "--type", "container", "--format", format, db) === db + " true true " + container);
  requireCheck(/^127\.0\.0\.1:\d+$/.test(docker("port", db, "5432/tcp")));
  const owner = randomUUID();
  const request = randomUUID();
  const sql = (input) => execFileSync("docker", [
    "exec", "-i", db, "psql", "-XqAt", "-U", "postgres", "-v", "ON_ERROR_STOP=1",
    "-v", "staff=" + active.userId, "-v", "username=" + username, "-v", "owner=" + owner, "-v", "request=" + request
  ], { encoding: "utf8", timeout: 15_000, input }).trim();
  const queue = "/admin/oversight/verifications";
  const decision = { decision: "rejected", notes: "Synthetic rejection" };
  stage = "supervisor login";
  const supervisor = await auth("login", {
    username: env.E2E_SUPERVISOR_USERNAME, password: env.E2E_SUPERVISOR_PASSWORD, otp: supervisorCode()
  }, 201);
  requireCheck(supervisor.userId === env.E2E_SUPERVISOR_USER_ID && supervisor.userId !== active.userId);
  const assignments = "/admin/oversight/assignments";
  const read = (id, status) => staffRequest(active.accessToken, queue + "?query=" + id, [status]);
  const assign = async id => {
    const before = JSON.parse((await read(id, 200)).body);
    requireCheck(before.items.length === 0);
    const page = JSON.parse((await staffRequest(supervisor.accessToken, assignments + "?limit=100", [200])).body);
    const row = page.items.find(item => item.id === id);
    requireCheck(row && row.assignedVerifier === null && uuid.test(row.revision));
    const updated = JSON.parse((await staffRequest(supervisor.accessToken, assignments + "/" + id,
      [200], { verifier: username, revision: row.revision })).body);
    requireCheck(updated.id === id && updated.assignedVerifier === username && updated.revision !== row.revision);
    const assigned = JSON.parse((await read(id, 200)).body);
    const [item] = assigned.items;
    requireCheck(assigned.items.length === 1 && item.id === id && item.status === "pending" &&
      uuid.test(item.assignmentId) && item.assignmentId === updated.revision);
    return item;
  };
  const review = (item, status) => staffRequest(active.accessToken, queue + "/" + item.id + "/review", [status],
    { ...decision, assignmentId: item.assignmentId });
  // Ensure the same request shape succeeds for this reviewer before withdrawal.
  stage = "positive verification decision";
  const control = sql(`
    WITH member AS (
      INSERT INTO users(id, username, role)
      VALUES (gen_random_uuid(), 'control_' || left(:'request', 8), 'both') RETURNING id
    )
    INSERT INTO verification_requests(user_id, document_type) SELECT id, 'identity' FROM member RETURNING id;
  `);
  requireCheck(uuid.test(control));
  const completed = JSON.parse((await review(await assign(control), 201)).body);
  requireCheck(completed.id === control && completed.reviewerUserId === active.userId && completed.status === "rejected");
  stage = "pending verification";
  sql(`
    INSERT INTO users(id, username, role) VALUES (:'owner', 'applicant_' || left(:'owner', 8), 'both');
    INSERT INTO profiles(user_id, first_name) VALUES (:'owner', 'Fixture');
    INSERT INTO verification_requests(id, user_id, document_type) VALUES (:'request', :'owner', 'identity');
  `);
  const item = await assign(request);
  requireCheck(item.userId === owner);
  stage = "withdraw application role";
  requireCheck(sql(`
    UPDATE users SET role='pending_email' WHERE id=:'staff' AND username=:'username' AND role='admin' RETURNING id;
  `) === active.userId);
  stage = "denied verification decision";
  const denied = await review(item, 403);
  stage = "denied verification read";
  for (const response of [denied, await read(request, 403)]) {
    requireCheck(!response.body.includes(owner) && !response.body.includes(decision.notes));
  }
  return () => {
    stage = "application role and pending decision preserved";
    requireCheck(sql(`
      SELECT count(*) FROM verification_requests r JOIN users u ON u.id=r.user_id
      WHERE r.id=:'request' AND u.id=:'owner' AND NOT u.verified AND r.status='pending'
        AND r.reviewer_user_id IS NULL AND r.reviewed_at IS NULL AND r.reviewer_notes IS NULL
        AND r.assigned_verifier_user_id IS NULL AND NOT EXISTS (SELECT FROM staff_review_grants WHERE user_id=:'staff')
        AND EXISTS (SELECT FROM users WHERE id=:'staff' AND role='pending_email')
        AND NOT EXISTS (SELECT FROM notifications WHERE user_id=:'owner')
        AND NOT EXISTS (SELECT FROM audit_events WHERE actor_user_id=:'staff' AND target_user_id=:'owner'
                        AND event_type IN ('verification_request_approved', 'verification_request_rejected'));
    `) === "1");
  };
}

async function checkStaffRenewal() { // TC-SES-002-B TC-REL-004-A
  const tag = checkFixture();
  stage = "generated staff identity";
  const users = JSON.parse(kc("get", "users", "-q", "username=" + username, "-q", "exact=true"));
  requireCheck(users.length === 1);
  const [user] = users;
  requireCheck(uuid.test(user.id) && user.username === username && user.enabled &&
    user.email === username + "+" + tag + "@illamhelp-e2e.local" && user.firstName === "E2E" && user.lastName === "Admin");
  const clients = JSON.parse(kc("get", "clients", "-q", "clientId=" + client, "--fields", "id,clientId"));
  requireCheck(clients.length === 1 && clients[0].clientId === client && uuid.test(clients[0].id));
  const clientId = clients[0].id;
  const roles = () => JSON.parse(kc("get", `users/${user.id}/role-mappings/clients/${clientId}`));
  const sessions = () => JSON.parse(kc("get", `users/${user.id}/sessions`, "--fields", "id"));
  requireCheck(sessions().length === 0);

  stage = "staff MFA login";
  const left = 30_000 - Date.now() % 30_000;
  if (left < 3000) await sleep(left + 100);
  const signIn = (status) => auth("login", { username, password: env.E2E_ADMIN_PASSWORD, otp: staffCode() }, status);
  const nextCode = (Math.floor(Date.now() / 30_000) + 1) * 30_000;
  const login = await signIn(201);
  requireCheck(login.userId === user.id && user.id === env.E2E_ADMIN_USER_ID);
  stage = "positive staff renewal";
  const renew = (refreshToken, status) => auth("refresh", { refreshToken, staff: true }, status);
  const active = await renew(login.refreshToken, 201);
  stage = "rotated subject";
  requireCheck(active.userId === user.id);
  stage = "distinct refresh grant";
  requireCheck(active.refreshToken !== login.refreshToken);
  stage = "active issuer session";
  const current = sessions();
  requireCheck(current.length === 1);
  stage = "active staff client";
  const [staff] = JSON.parse(kc("get", "clients", "-q", "clientId=illamhelp-staff", "--fields", "id,clientId"));
  requireCheck(staff.clientId === "illamhelp-staff" && uuid.test(staff.id));
  const connected = JSON.parse(kc("get", `clients/${staff.id}/user-sessions`, "--fields", "id,userId"));
  requireCheck(connected.some(session => session.id === current[0].id && session.userId === user.id));

  stage = "single direct admin role";
  const assigned = roles();
  requireCheck(assigned.length === 1 && assigned[0].name === "admin" &&
    assigned[0].clientRole === true && assigned[0].containerId === clientId);
  let verifyPending;
  let withdrawnAt;
  if (env.STAFF_ROLE_SOURCE === "application") {
    verifyPending = await revokeApplicationRole(active);
  } else {
    stage = "active staff bearer";
    const me = await staffRequest(active.accessToken, "/auth/me", [200]);
    stage = "active staff identity";
    requireCheck(JSON.parse(me.body).userId === user.id);
    stage = "disposable staff role removal";
    kc("remove-roles", "--uid", user.id, "--cid", clientId, "--rolename", "admin");
    withdrawnAt = performance.now();
    requireCheck(roles().length === 0);
  }
  stage = "denied staff renewal";
  const deniedRenewal = await renew(active.refreshToken, 403);
  requireCheck(deniedRenewal.code === "STAFF_ACCESS_UNAVAILABLE");
  stage = "retirement of the rejected replacement";
  requireCheck(sessions().length === 0);
  stage = "denied replay";
  await renew(active.refreshToken, 401);
  if (env.STAFF_MEASURE_BEARER === "true") {
    await measureBearer(active, withdrawnAt);
  }
  stage = "denied fresh MFA login";
  if (Date.now() < nextCode + 500) await sleep(nextCode + 500 - Date.now());
  const refused = await signIn(403);
  requireCheck(refused.code === "STAFF_ACCESS_UNAVAILABLE");
  requireCheck(sessions().length === 0);
  verifyPending?.();
}

checkStaffRenewal().catch(() => {
  // Exceptions may contain credentials, response bodies or process arguments.
  console.error("Staff renewal fixture failed during " + stage + ".");
  process.exitCode = 1;
});
