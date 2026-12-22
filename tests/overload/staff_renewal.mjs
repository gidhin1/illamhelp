// Run inside the temporary admin wrapper,
// once per disposable realm. Only this fixture's generated account may change.
import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { staffCode } from "../../scripts/e2e-staff-otp.cjs";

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
  requireCheck(/^ops_admin_\d{10}$/.test(username) && /^Adm!\d{8}aZ$/.test(env.E2E_ADMIN_PASSWORD));
  requireCheck(/^[a-f0-9]{48}$/.test(env.E2E_ADMIN_OTP_SECRET));
  const state = resolve(env.E2E_ADMIN_STATE_FILE ?? ".cache/e2e-admin-state.env");
  requireCheck(!env.KEYCLOAK_SERVICE_SECRET && !existsSync(resolve(state, "../../.env")));
  requireCheck(state.endsWith("/.cache/e2e-admin-state.env") && lstatSync(state).isFile());
  requireCheck(readFileSync(state, "utf8") ===
    `E2E_ADMIN_CREATED_USERNAME=${username}\nE2E_ADMIN_CREATED_REALM=${realm}\n`);
}

async function auth(path, payload, expected) {
  const response = await fetch(env.PW_ADMIN_API_BASE_URL + "/auth/" + path, {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(15_000),
    headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload)
  });
  if (response.status !== expected) {
    stage += " HTTP " + response.status + " expected " + expected;
    requireCheck(false);
  }
  const body = await response.json();
  if (expected === 201) {
    stage += " response fields";
    requireCheck(body.username === username && body.roles.includes("admin"));
    requireCheck(body.accessToken && body.refreshToken);
  } else {
    requireCheck(!("accessToken" in body) && !("refreshToken" in body));
    requireCheck(!JSON.stringify(body).includes(payload.refreshToken));
  }
  return body;
}

async function checkStaffRenewal() { // TC-SES-002-B TC-REL-004-A
  checkFixture();
  stage = "generated staff identity";
  const users = JSON.parse(kc("get", "users", "-q", "username=" + username, "-q", "exact=true"));
  requireCheck(users.length === 1);
  const [user] = users;
  requireCheck(uuid.test(user.id) && user.username === username && user.enabled &&
    user.email === username + "@illamhelp-e2e.local" && user.firstName === "E2E" && user.lastName === "Admin");
  const clients = JSON.parse(kc("get", "clients", "-q", "clientId=" + client, "--fields", "id,clientId"));
  requireCheck(clients.length === 1 && clients[0].clientId === client && uuid.test(clients[0].id));
  const clientId = clients[0].id;
  const roles = () => JSON.parse(kc("get", `users/${user.id}/role-mappings/clients/${clientId}`));
  const sessions = () => JSON.parse(kc("get", `users/${user.id}/sessions`, "--fields", "id"));
  requireCheck(sessions().length === 0);

  stage = "staff MFA login";
  const left = 30_000 - Date.now() % 30_000;
  if (left < 3000) await sleep(left + 100);
  const login = await auth("login", { username, password: env.E2E_ADMIN_PASSWORD, otp: staffCode() }, 201);
  requireCheck(login.userId === user.id);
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
  stage = "disposable staff role removal";
  kc("remove-roles", "--uid", user.id, "--cid", clientId, "--rolename", "admin");
  requireCheck(roles().length === 0);
  stage = "denied staff renewal";
  await renew(active.refreshToken, 403);
  stage = "retirement of the rejected replacement";
  requireCheck(sessions().length === 0);
  stage = "denied replay";
  await renew(active.refreshToken, 401);
  console.log("Staff MFA and renewal passed. Role removal denied renewal, ended the issuer session and denied replay.");
}

checkStaffRenewal().catch(() => {
  // Exceptions may contain credentials, response bodies or process arguments.
  console.error("Staff renewal fixture failed during " + stage + ".");
  process.exitCode = 1;
});
