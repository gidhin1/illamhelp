import assert from "node:assert/strict";
import test from "node:test";
import { verifyFixtureEmail } from "./verify-email.mjs";

const email = "qa1234567890@example.test";
const receipt = { code: "EMAIL_VERIFICATION_REQUIRED" };
const issuer = "http://127.0.0.1:8080";
const mailbox = "http://127.0.0.1:8025";
const realm = issuer + "/realms/illamhelp";
const actions = realm + "/login-actions/";
const recipient = { Address: email };

function action(overrides) {
  const claims = { typ: "verify-email", eml: email, iss: realm, ...overrides };
  const payload = Buffer.from(JSON.stringify(claims)).toString("base64url");
  return actions + "action-token?key=private." + payload + ".marker";
}

async function scenario(options = {}) {
  const calls = [];
  const saved = { fetch, P12_KC: process.env.P12_KC, P12_MAILPIT: process.env.P12_MAILPIT };
  process.env.P12_KC = options.issuer ?? issuer;
  process.env.P12_MAILPIT = options.mailbox ?? mailbox;
  globalThis.fetch = async (url, init) => {
    calls.push([String(url), init.redirect, init.headers?.Cookie]);
    switch (calls.length) {
      case 1: return Response.json({ messages: [{ ID: "abc", To: [recipient] }] });
      case 2: return Response.json({ To: [recipient], Text: action(), ...options.mail });
      case 3: return new Response('<a href="' + (options.confirm ?? action()) + '&amp;tab_id=test">Confirm</a>', {
        headers: { "Set-Cookie": "AUTH_SESSION_ID=fixture; HttpOnly" }
      });
      case 4: return Response.redirect(options.location ?? actions + "required-action?tab_id=test", 302);
      case 5: return new Response("Account updated");
      default: throw new Error("Unexpected request");
    }
  };
  try {
    const result = verifyFixtureEmail(options.email ?? email, options.receipt ?? receipt);
    if (options.failure) {
      await assert.rejects(result, error => error.message.includes(options.failure) && !error.message.includes("private"));
    } else {
      await result;
    }
    return calls;
  } finally {
    globalThis.fetch = saved.fetch;
    for (const key of ["P12_MAILPIT", "P12_KC"]) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  }
}

test("confirm only the delivered action and preserve issuer cookies through the final redirect", async () => {
  const calls = await scenario();
  assert.deepEqual(calls, [
    [mailbox + "/api/v1/search?query=" + encodeURIComponent("to:" + email), "error", undefined],
    [mailbox + "/api/v1/message/abc", "error", undefined],
    [action(), "manual", undefined],
    [action() + "&tab_id=test", "manual", "AUTH_SESSION_ID=fixture"],
    [actions + "required-action?tab_id=test", "manual", "AUTH_SESSION_ID=fixture"]
  ]);
});

test("reject sessions, real addresses and nonlocal services before reading mail", async () => {
  for (const fields of [{ receipt: { ...receipt, accessToken: "private" } }, { email: "other@example.com" },
    { issuer: "http://user@localhost:8080" }, { mailbox: "https://example.com" }]) {
    const failure = fields.receipt ? "without a session" : "fixture validation";
    assert.equal((await scenario({ ...fields, failure })).length, 0);
  }
});

test("reject other recipients, additional links, wrong action types and cross-origin navigation", async () => {
  for (const mail of [{ To: [{ Address: "other@example.test" }] }, { Cc: [recipient] },
    { Bcc: [recipient] }, { Text: action() + " " + action() }]) {
    assert.equal((await scenario({ mail, failure: "Mailpit delivery" })).length, 2);
  }
  for (const Text of [action({ typ: "reset-credentials" }), action({ eml: "other@example.test" }),
    action().replace(issuer, "https://example.com"), action() + "&key=private"]) {
    assert.equal((await scenario({ mail: { Text }, failure: "verification link" })).length, 2);
  }
  const confirm = action().replace(issuer, "https://example.com");
  assert.equal((await scenario({ confirm, failure: "Keycloak confirmation" })).length, 3);
  const location = "https://example.com/?private";
  assert.equal((await scenario({ location, failure: "Keycloak confirmation" })).length, 4);
});
