// Run only on a disposable issuer, API, Envoy and storage fixture. Keep
// credentials and signed URLs in this process, including on assertion failure.
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { verifyFixtureEmail } from "../fixtures/verify-email.mjs";
import { CURRENT_LEGAL_VERSIONS } from "../../packages/shared-types/src/legal.ts";
import { createMediaClient, GrpcWebError } from "../../packages/media-client/src/index.ts";

function loopback(name) {
  const address = process.env[name] ?? "";
  assert.match(address, /^http:\/\/127\.0\.0\.1:[1-9][0-9]{0,4}$/, "Expected a loopback fixture for " + name);
  return address;
}

async function register(api) {
  const username = "quota_" + randomBytes(6).toString("hex");
  const email = username + "@example.test";
  const password = randomBytes(24).toString("hex") + "A1z";
  const send = (action, fields) => fetch(api + "/api/auth/" + action, {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(30_000),
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(fields)
  });
  const response = await send("register", {
    username, email, password,
    firstName: "Local", lastName: "Member", acceptedLegalAt: new Date().toISOString(),
    acceptedTermsVersion: CURRENT_LEGAL_VERSIONS.terms,
    acceptedPrivacyPolicyVersion: CURRENT_LEGAL_VERSIONS.privacyPolicy, acceptanceSource: "web"
  });
  assert.equal(response.status, 202, "Registration failed");
  await verifyFixtureEmail(email, await response.json());
  const login = await send("login", { username, password });
  assert.equal(login.status, 201, "Verified login failed");
  const { accessToken } = await login.json();
  assert.ok(accessToken);
  return accessToken;
}

async function expectStatus(operation, token, status) {
  try {
    await operation(token);
  } catch (error) {
    assert.ok(error instanceof GrpcWebError, "Expected a gRPC-Web response");
    assert.equal(error.statusCode, status);
    if (status === 429) {
      assert.equal(error.grpcStatus, 8);
      assert.equal(error.message, "Too many requests. Wait a moment and try again.");
    }
    return;
  }
  assert.fail("The operation unexpectedly succeeded");
}

async function checkHttp(replicas, first, other) {
  // Exercise real HTTP admission without creating a job, connection or grant.
  // Invalid bodies must stop at validation. They use no account credentials
  // for login and cannot trigger password checks or send recovery emails.
  let index = 0;
  async function request(path, token, expected) {
    const read = path === "/jobs/discover";
    const headers = {};
    if (token) headers.Authorization = "Bearer " + token;
    if (!read) headers["Content-Type"] = "application/json";
    if (token && !read) headers["Idempotency-Key"] = Math.floor(Date.now() / 1000) + "." + randomUUID();
    const response = await fetch(replicas[index++ % replicas.length] + "/api" + path, {
      method: read ? "GET" : "POST", headers, body: read ? undefined : "{}",
      signal: AbortSignal.timeout(6000), redirect: "error"
    });
    assert.equal(response.status, expected, path);
    if (expected === 429) {
      assert.equal(response.headers.get("Retry-After"), "60");
      assert.equal((await response.json()).code, "RATE_LIMITED");
    } else {
      await response.body?.cancel();
    }
  }
  const groups = [
    ["/auth/login", 8], ["/auth/register", 8], // two registrations and two verified logins already consumed
    ["/jobs", 30], ["/connections/request", 30], ["/consent/request-access", 30],
    ["/jobs/discover", 120]
  ];
  for (const [path, available] of groups) {
    const member = !path.startsWith("/auth/");
    const admitted = path === "/jobs/discover" ? 200 : 400;
    for (let i = 0; i < available; i++) await request(path, member ? first : null, admitted);
    await request(path, member ? first : null, 429);
    await request(path, member ? first : null, 429);
    if (member) await request(path, other, admitted);
    console.log("Both API replicas enforced " + path);
  }
  return async () => {
    for (const [path] of groups) {
      await request(path, path.startsWith("/auth/") ? null : first, path === "/jobs/discover" ? 200 : 400);
    }
  };
}

async function verify() {
  assert.equal(process.env.PW_DISPOSABLE_SIGNUP, "true", "Disposable sign-up required");
  const api = loopback("PW_API_BASE_ORIGIN");
  const second = loopback("QUOTA_SECOND_API");
  assert.notEqual(api, second);
  loopback("P12_KC");
  loopback("P12_MAILPIT");
  const storage = loopback("P12_S3");
  const edges = [loopback("NEXT_PUBLIC_MEDIA_GRPC_WEB_URL"), loopback("QUOTA_SECOND_GRPC_WEB")];
  assert.notEqual(edges[0], edges[1]);
  const clients = edges.map(baseUrl => createMediaClient({
    baseUrl,
    fetchImpl: (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(6000), redirect: "error" })
  }));
  const first = await register(api);
  const other = await register(second);
  const checkReset = await checkHttp([api, second], first, other);
  console.log("Checking the shared gRPC-Web client through Envoy");
  const bytes = readFileSync(new URL("../../mobile/assets/icon.png", import.meta.url));
  const photo = {
    kind: "image", purpose: "profile", contentType: "image/png", originalFileName: "sample.png",
    fileSizeBytes: bytes.length, checksumSha256: createHash("sha256").update(bytes).digest("hex")
  };
  const ticket = await clients[0].createUploadTicket(photo, first);
  assert.ok(new URL(ticket.uploadUrl).origin === storage, "Unexpected object store");
  const upload = await fetch(ticket.uploadUrl, {
    method: "PUT", headers: ticket.requiredHeaders, body: bytes, redirect: "error", signal: AbortSignal.timeout(6000)
  });
  assert.ok(upload.ok, "Fixture upload failed");
  const missing = randomUUID();
  const groups = [
    [client => token => client.createUploadTicket({ ...photo, fileSizeBytes: 0 }, token), 400],
    [client => token => client.completeMediaUpload(missing, { etag: "missing" }, token), 404],
    [client => token => client.requestMediaReview(missing, token), 404]
  ];
  async function checkGroup([attempt, expected], used, start) {
    for (let n = used; n < 20; n++) {
      await expectStatus(attempt(clients[(n + start) % 2]), first, expected);
    }
    for (const client of clients) {
      await expectStatus(attempt(client), first, 429);
      await expectStatus(attempt(client), other, expected);
    }
  }
  console.log("Uploaded the profile fixture");
  await checkGroup(groups[0], 1, 0);
  // Exhausting the ticket quota must not strand an object already uploaded.
  const asset = await clients[1].completeMediaUpload(ticket.mediaId, { etag: upload.headers.get("etag") }, first);
  assert.ok(asset.id === ticket.mediaId, "Wrong confirmation");
  console.log("Completed an upload after reaching the ticket limit");
  await checkGroup(groups[1], 1, 1);
  await checkGroup(groups[2], 0, 0);
  for (const client of clients) {
    const ownerList = await client.listMyMediaPage(first);
    assert.equal(ownerList.items.length, 1);
    assert.ok(ownerList.items[0].id === asset.id, "Uploaded item not found");
    assert.equal((await client.listMyMediaPage(other)).items.length, 0);
  }
  console.log("TC-REL-011-B passed on both Envoy routes. All groups throttled requests 21 and 22. Completion and owner reads stayed available.");
  await sleep(61_000);
  await checkReset();
  for (const [attempt, expected] of groups) {
    for (const client of clients) await expectStatus(attempt(client), first, expected);
  }
  console.log("TC-REL-011-A passed. HTTP and media requests admitted after the 60-second windows expired.");
}

verify().catch(error => {
  const safe = error instanceof GrpcWebError ? "gRPC status " + error.grpcStatus
    : error instanceof assert.AssertionError && typeof error.actual === "number"
      ? "unexpected status or count " + error.actual : "fixture or assertion error";
  console.error("Quota check failed with " + safe);
  process.exitCode = 1;
});
