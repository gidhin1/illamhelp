// Disposable rehearsal. Stage labels are the only diagnostic returned to the caller.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { expect } from "@playwright/test";
import { CURRENT_LEGAL_VERSIONS } from "../../packages/shared-types/src/legal.ts";
import { verificationAction, verificationRedirect } from "../fixtures/verify-email.mjs";

async function guardIssuer(page, issuer) {
  const host = new URL(issuer).origin;
  // The issuer rotates action cookies across the two confirmation pages.
  // Keep them only for this page's action requests, never for assets or another tab.
  const actionCookies = new Map();
  let blocked = false;
  await page.route("**/*", async route => {
    const request = route.request();
    try {
      assert.ok(new URL(request.url()).origin === host && request.method() === "GET");
      // Browser routing may skip a redirect's next hop. Allow just the issuer's
      // confirmation transition and check its destination before sending it.
      const action = request.url().startsWith(issuer + "/login-actions/action-token?");
      const cookieHeader = () => ({ cookie: [...actionCookies.values()].join("; ") });
      let response = await route.fetch({
        maxRedirects: 0, timeout: 8000,
        headers: action && actionCookies.size ? cookieHeader() : undefined
      });
      if (action) {
        for (const { name, value } of response.headersArray()) {
          if (name.toLowerCase() !== "set-cookie") continue;
          const [pair] = value.split(";");
          actionCookies.set(pair.split("=")[0], pair);
        }
      }
      if (response.status() === 302) {
        const target = verificationRedirect(host, request.url(), response.headers().location);
        response = await page.request.get(target, {
          headers: cookieHeader(), maxRedirects: 0, timeout: 8000
        });
        assert.equal(response.status(), 200);
      }
      assert.ok(response.status() < 300 || response.status() >= 400);
      await route.fulfill({ response });
    } catch {
      blocked = true;
      await route.abort().catch(() => {});
    }
  });
  return () => assert.ok(!blocked && page.url().startsWith(issuer + "/login-actions/"));
}

async function issuerSession(context, issuer) {
  const cookies = await context.cookies();
  const host = new URL(issuer).hostname;
  return cookies.filter(cookie => cookie.domain === host && /^(?:KEYCLOAK_IDENTITY|KEYCLOAK_SESSION)$/.test(cookie.name))
    .map(cookie => cookie.name + "=" + cookie.value).sort();
}

async function confirmInFreshContext(browser, issuer, action, purpose) {
  const context = await browser.newContext({ serviceWorkers: "block" });
  try {
    const page = await context.newPage();
    const checkRoute = await guardIssuer(page, issuer);
    page.setDefaultTimeout(8000);
    const response = await page.goto(action.href);
    const proceed = page.getByRole("link", { name: /^(?:»\s*)?Click here to proceed$/ });
    if (purpose === "confirm") {
      assert.equal(response.status(), 200);
      assert.ok((await proceed.getAttribute("href")).startsWith(issuer + "/login-actions/action-token?"));
      await proceed.click();
      await expect(page.getByText(/Your (account has been updated|email address has been verified)\./)).toBeVisible();
    } else if (purpose === "replayed") {
      assert.ok(action.expires > Date.now());
      // The pinned issuer acknowledges a previously verified mailbox without
      // issuing another session or offering the confirmation action again.
      assert.equal(response.status(), 200);
      await expect(page.getByText("Your email address has been verified already.", { exact: true })).toBeVisible();
      await expect(proceed).toHaveCount(0);
    } else {
      assert.equal(response.status(), 400);
      await expect(page.getByText("This link is no longer valid. Return to the app to request a new one.")).toBeVisible();
      await expect(proceed).toHaveCount(0);
    }
    if (purpose !== "confirm") assert.equal((await issuerSession(context, issuer)).length, 0);
    checkRoute();
  } finally {
    await context.close();
  }
}

async function requireSameSession(page, origin, otherId) {
  const [current] = await Promise.all([
    page.waitForResponse(r => r.url() === origin + "/api/member/auth/me"),
    page.reload()
  ]);
  assert.equal(current.status(), 200);
  assert.ok((await current.json()).userId === otherId);
  await expect(page.getByRole("navigation", { name: "Job workspace sections" })).toBeVisible();
}

export async function checkVerification({ page, otherId, origin, issuer, mailbox, api, step }) { // TC-IDN-007-B
  step("pending registration");
  assert.match(api, /^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}\/api$/);
  const username = "verify_" + randomBytes(8).toString("hex");
  const email = username + "@example.test";
  const credentials = { username, password: "Aa9!" + randomBytes(24).toString("hex") };
  const send = (action, body) => fetch(api + "/auth/" + action, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body), redirect: "error", signal: AbortSignal.timeout(10000)
  });
  const registration = await send("register", {
    ...credentials, email, firstName: "Disposable", lastName: "Member",
    acceptedLegalAt: new Date().toISOString(), acceptanceSource: "web",
    acceptedTermsVersion: CURRENT_LEGAL_VERSIONS.terms, acceptedPrivacyPolicyVersion: CURRENT_LEGAL_VERSIONS.privacyPolicy
  });
  assert.equal(registration.status, 202);
  assert.ok(!registration.headers.has("set-cookie"));
  assert.deepEqual(await registration.json(), { code: "EMAIL_VERIFICATION_REQUIRED" });
  const read = count => verificationAction(mailbox, new URL(issuer).origin, email, count);
  const browser = page.context().browser();
  step("short verification link");
  const first = await read(1);
  const remaining = first.expires - Date.now();
  assert.ok(first.subject !== otherId && remaining > 0 && remaining < 20000);
  // Wait for this issuer's exact expiry, allowing for its second-granularity clock.
  await sleep(remaining + 1100);
  step("expired verification");
  await confirmInFreshContext(browser, issuer, first, "expired");
  step("verification resend");
  const denied = await send("login", credentials);
  assert.equal(denied.status, 403);
  assert.ok(!denied.headers.has("set-cookie"));
  const error = await denied.json();
  assert.ok(error.code === "EMAIL_VERIFICATION_REQUIRED" && !("accessToken" in error) && !("refreshToken" in error));
  const next = await read(2);
  assert.ok(next.subject === first.subject && next.href !== first.href && next.expires > Date.now());
  step("other signed-in member");
  const before = await issuerSession(page.context(), issuer);
  assert.equal(before.length, 2);
  const tab = await page.context().newPage();
  try {
    const checkRoute = await guardIssuer(tab, issuer);
    const result = await tab.goto(next.href, { timeout: 8000 });
    assert.equal(result.status(), 400);
    await expect(tab.getByText(/already logged in as a different user|already authenticated as different user/i)).toBeVisible();
    checkRoute();
  } finally {
    await tab.close();
  }
  const after = await issuerSession(page.context(), issuer);
  assert.ok(after.length === before.length && after.every((cookie, i) => cookie === before[i]));
  await requireSameSession(page, origin, otherId);
  step("verification confirmation");
  await confirmInFreshContext(browser, issuer, next, "confirm");
  step("verification replay");
  await confirmInFreshContext(browser, issuer, next, "replayed");
  assert.ok(next.expires > Date.now());
  await requireSameSession(page, origin, otherId);
  step("verified sign-in");
  const login = await send("login", credentials);
  assert.equal(login.status, 201);
  const account = await login.json();
  assert.ok(account.userId === first.subject && account.publicUserId === username && account.accessToken);
  const me = await fetch(api + "/auth/me", {
    headers: { Authorization: "Bearer " + account.accessToken }, redirect: "error", signal: AbortSignal.timeout(8000)
  });
  assert.equal(me.status, 200);
  assert.ok((await me.json()).userId === first.subject);
  assert.ok((await read(2)).href === next.href);
}
