// Only run through staff_renewal.py. Never log browser URLs, form data or cookies.
import { chromium, webkit, expect } from "@playwright/test";
import assert from "node:assert/strict";
import { checkVerification } from "./member_verification.mjs";
import { checkRecovery } from "./member_recovery.mjs";

const {
  ILLAMHELP_RETURN_ORIGIN: origin, ILLAMHELP_RETURN_ISSUER: issuer,
  ILLAMHELP_RETURN_USER: username, ILLAMHELP_RETURN_PASSWORD: initialPassword,
  ILLAMHELP_RETURN_MAILBOX: mailbox, ILLAMHELP_VERIFICATION_API: verificationApi,
} = process.env;
let password = initialPassword;
let memberId;
let stage = "fixture validation";

async function signIn(page, destination, colorScheme) {
  stage = "member login";
  const entry = { setup: "/auth/oidc/callback", jobs: "/auth/login", previous: "/auth/login",
    deletion: "/auth/login?next=%2Fdelete-account" }[destination];
  await page.goto(origin + entry);
  if (destination === "setup") {
    stage = "interrupted login";
    await page.waitForURL(origin + "/auth/login?signin=retry");
    await expect(page.getByRole("alert").filter({
      hasText: "Sign-in didn’t finish. Choose a sign-in option to try again."
    })).toBeVisible();
  }
  stage = "login theme";
  await expect(page.locator("html")).toHaveAttribute("data-theme", colorScheme);
  stage = "decline analytics";
  const decline = page.getByRole("button", { name: "Decline analytics", exact: true });
  await decline.click();
  await expect(decline).toBeHidden();
  stage = "password link";
  await page.getByRole("link", { name: "Sign in with password", exact: true }).click();
  stage = "issuer redirect";
  await page.waitForURL(url => url.origin + url.pathname === issuer + "/protocol/openid-connect/auth");
  const params = new URL(page.url()).searchParams;
  assert.equal(params.get("client_id"), "illamhelp-member-web");
  assert.equal(params.get("redirect_uri"), origin + "/auth/oidc/callback");
  assert.equal(params.get("code_challenge_method"), "S256");
  stage = "issuer form";
  await page.getByLabel("Username or email", { exact: true }).fill(username);
  await page.getByLabel("Password", { exact: true }).fill(password);
  if (destination === "previous") {
    stage = "previous password";
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(page.getByText("Check your username or email and password.", { exact: true })).toBeVisible();
    return;
  }
  const callback = page.waitForResponse(response => {
    const url = new URL(response.url());
    return url.origin === origin && url.pathname === "/auth/oidc/callback";
  });
  stage = "authorization callback";
  const [response] = await Promise.all([callback, page.getByRole("button", { name: "Sign in", exact: true }).click()]);
  assert.equal(response.status(), 303);
  assert.equal(response.headers()["cache-control"], "no-store");
  assert.equal(response.headers()["referrer-policy"], "no-referrer");
  const path = { setup: "/auth/onboarding", jobs: "/jobs/discover", deletion: "/delete-account" }[destination];
  stage = "return to " + destination;
  assert.equal(response.headers().location, origin + path);
  await page.waitForURL(origin + path);
  await expect(page.locator("html")).toHaveAttribute("data-theme", colorScheme);
}

async function checkSetup(page, complete) { // TC-LNG-004-A
  stage = "profile setup";
  await expect(page.getByRole("heading", { name: "Set up your member profile" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Create account", exact: true })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Sign in", exact: true })).toHaveCount(0);
  const accept = page.getByRole("checkbox", { name: "I accept the Terms and Privacy Policy.", exact: true });
  const finish = page.getByRole("button", { name: "Finish profile", exact: true });
  await expect(accept).not.toBeChecked();
  await expect(finish).toBeDisabled();
  for (const [name, href] of [["Read Terms", "/terms"], ["Read Privacy Policy", "/privacy-policy"]]) {
    const link = page.getByRole("link", { name, exact: true });
    await expect(link).toBeVisible();
    await expect(link).toHaveAttribute("href", href);
  }
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  if (!complete) {
    stage = "sign out before setup";
    await page.getByRole("button", { name: "Sign out", exact: true }).click();
    await page.waitForURL(origin + "/auth/login");
    return;
  }
  stage = "profile confirmation";
  await page.getByLabel("First name", { exact: true }).fill("Fixture");
  await page.getByLabel("Public username", { exact: true }).fill(username);
  await accept.check();
  await finish.click();
  await page.waitForURL(origin + "/jobs/discover");
}

async function visit(browser, destination, colorScheme, width, { complete = false, recovery, verify } = {}) {
  const compact = width < 500;
  const context = await browser.newContext({
    viewport: { width, height: 900 }, isMobile: compact, hasTouch: compact, colorScheme, serviceWorkers: "block"
  });
  let blocked = false;
  try {
    // No remote accounts, external services or deletion submissions belong to this fixture.
    const allowed = new Set([origin, new URL(issuer).origin]);
    await context.route("**/*", route => {
      const request = route.request();
      const url = new URL(request.url());
      const path = url.origin + url.pathname;
      const write = request.method() === "POST" && (path === issuer + "/login-actions/authenticate" ||
        (recovery && [issuer + "/login-actions/reset-credentials", issuer + "/login-actions/required-action"].includes(path)) ||
        (destination === "setup" && path === origin + (complete ? "/api/member/auth/member-onboarding" : "/api/member/logout")));
      if (!allowed.has(url.origin) || (!["GET", "HEAD"].includes(request.method()) && !write)) {
        blocked = true;
        return route.abort();
      }
      return route.continue();
    });
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    let authenticated;
    page.on("response", response => {
      if (response.url() === origin + "/api/member/auth/me" && response.status() === 200) authenticated = response;
    });
    if (recovery) await recovery(page);
    else await signIn(page, destination, colorScheme);
    if (destination === "setup") await checkSetup(page, complete);
    if (destination === "jobs" || destination === "changed" || complete) {
      stage = "authenticated Discover";
      await page.waitForURL(origin + "/jobs/discover");
      await expect(page.getByRole("heading", { name: "Discover jobs", exact: true })).toBeVisible();
      await expect(page.getByRole("navigation", { name: "Job workspace sections" })).toBeVisible();
      assert.ok(authenticated);
      const { userId } = await authenticated.json();
      assert.ok(typeof userId === "string" && userId.length > 0);
      if (complete) memberId = userId;
      assert.ok(userId === memberId);
      if (verify) await verify(page, memberId);
    }
    if (["reset", "previous", "consumed"].includes(destination)) assert.ok(!authenticated);
    if (destination === "deletion") {
      await expect(page.getByRole("button", { name: "Permanently delete account" })).toBeDisabled();
    }
  } finally {
    await context.close();
  }
  stage = "loopback isolation";
  assert.ok(!blocked);
}

async function run() {
  assert.match(origin, /^http:\/\/localhost:[1-9]\d{0,4}$/);
  assert.match(issuer, /^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}\/realms\/illamhelp$/);
  assert.match(username, /^member_[a-f0-9]{16}$/);
  assert.match(password, /^Aa9![a-f0-9]{48}$/);
  if (mailbox !== undefined) assert.match(mailbox, /^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/);
  const browsers = [];
  try {
    for (const engine of [chromium, webkit]) {
      stage = "launch " + engine.name();
      const browser = await engine.launch({ headless: true });
      browsers.push(browser);
      await visit(browser, "setup", "light", 1440);
      await visit(browser, "setup", "dark", 1440);
      await visit(browser, "setup", "light", 320);
      // Only the final setup completes the single disposable account.
      await visit(browser, "setup", "dark", 320, { complete: engine === webkit });
    }
    for (const browser of browsers) {
      await visit(browser, "jobs", "light", 390);
      await visit(browser, "deletion", "dark", 1440);
    }
    if (mailbox) {
      for (const [index, browser] of browsers.entries()) {
        const replacement = await checkRecovery({
          origin, issuer, username, mailbox, index, step: name => { stage = name; },
          open: (destination, theme, width, recovery) => visit(browser, destination, theme, width, { recovery })
        });
        await visit(browser, "previous", "dark", 390);
        password = replacement;
        await visit(browser, "jobs", "light", 390);
      }
    }
    // The recovery assertions need an empty initial mailbox.
    if (verificationApi) {
      assert.ok(mailbox);
      for (const [index, browser] of browsers.entries()) {
        await visit(browser, "jobs", index ? "dark" : "light", index ? 390 : 1440, {
          verify: (page, otherId) => checkVerification({
            page, otherId, origin, issuer, mailbox, api: verificationApi, step: name => { stage = name; }
          })
        });
        console.log("Verification passed on " + browser.browserType().name() + ".");
      }
    }
  } finally {
    await Promise.all(browsers.map(browser => browser.close()));
  }
  console.log("Hosted member return passed.");
}

run().catch(() => {
  console.error("Member return failed during " + stage + ".");
  process.exitCode = 1;
});
