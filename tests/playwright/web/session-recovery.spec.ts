import { expect, test, webkit, type Page } from "@playwright/test";
import { registerAuditMember } from "../utils/flow-helpers";

test.use({ trace: "off", screenshot: "off", video: "off", viewport: { width: 1440, height: 900 } });

test.beforeEach(({ baseURL }) => {
  test.skip(process.env.PW_DISPOSABLE_SIGNUP !== "true" ||
    ![baseURL, process.env.PW_API_BASE_URL].every(url => url && new URL(url).hostname === "127.0.0.1"),
    "Requires disposable accounts on loopback.");
  test.setTimeout(60_000);
});

// Only the expiry signal is simulated. The first refresh is sent to the real
// issuer once. Never print or persist the response or either credential.
async function pauseRenewal(tab: Page, origin: string) {
  let release!: (deliver: boolean) => void;
  const gate = new Promise<boolean>(resolve => { release = resolve; });
  let status = 0;
  let attempts = 0;
  let expired = true;
  await tab.route("**/api/auth/me", route => {
    if (!expired || attempts || route.request().method() !== "GET") return route.continue();
    return route.fulfill({ status: 401, json: {}, headers: { "access-control-allow-origin": origin } });
  });
  await tab.route("**/api/auth/refresh", async route => {
    if (route.request().method() !== "POST") return route.continue();
    if (++attempts !== 1) return route.abort();
    const response = await route.fetch({ maxRetries: 0, maxRedirects: 0 });
    status = response.status();
    try {
      if (await gate) await route.fulfill({ response });
      else await route.abort("failed");
    } finally {
      await response.dispose();
    }
  });
  return {
    release: (deliver: boolean) => { expired = false; release(deliver); },
    attempts: () => attempts, status: () => status
  };
}

for (const compact of [false, true]) {
  test(`TC-SES-006-A two tabs renew once on ${compact ? "compact WebKit" : "desktop Chromium"}`,
    async ({ browser, baseURL }) => {
      const safari = compact ? await webkit.launch({ headless: true }) : null;
      const context = await (safari ?? browser).newContext({
        baseURL, isMobile: compact, hasTouch: compact,
        viewport: compact ? { width: 360, height: 780 } : { width: 1440, height: 900 }
      });
      try {
        const first = await context.newPage();
        const user = await registerAuditMember(first, baseURL!);
        const second = await context.newPage();
        const origin = new URL(baseURL!).origin;
        const a = await pauseRenewal(first, origin);
        const b = await pauseRenewal(second, origin);
        try {
          await first.goto("/");
          await expect.poll(a.status).toBe(201);
          await second.goto("/");
          // Wait until the sibling is actually queued, not just navigating.
          await expect.poll(() => second.evaluate(async () => {
            const locks = await navigator.locks.query();
            return locks.pending?.some(lock => lock.name === "illamhelp-member-renew");
          })).toBe(true);
          b.release(false);
          a.release(true);
          for (const tab of [first, second]) {
            await expect(tab.getByRole("heading", { name: "Your jobs and updates" })).toBeVisible();
            await tab.goto("/profile");
            await expect(tab.getByTestId("profile-user-id")).toContainText(user.username);
          }
          expect(a.attempts() + b.attempts()).toBe(1);
        } finally {
          a.release(false);
          b.release(false);
        }
      } finally {
        await context.close();
        await safari?.close();
      }
    });
}

test("TC-SES-007-A a delayed rotation cannot replace the same member’s fresh login", async ({ page, context, baseURL }) => {
  const user = await registerAuditMember(page, baseURL!);
  await page.goto("/");
  const signOut = page.getByRole("button", { name: "Sign out", exact: true });
  await expect(signOut).toBeVisible();
  const tab = await context.newPage();
  const pending = await pauseRenewal(tab, new URL(baseURL!).origin);
  try {
    await tab.goto("/");
    await expect.poll(pending.status).toBe(201);
    const [loggedOut] = await Promise.all([
      page.waitForResponse(r => r.url().endsWith("/auth/logout") && r.request().method() === "POST"),
      signOut.click()
    ]);
    expect(loggedOut.status()).toBe(201);
    await page.goto("/auth/login");
    await page.getByLabel("Username or email").fill(user.username);
    await page.getByLabel("Password", { exact: true }).fill(user.password);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(page).toHaveURL(/\/jobs\/discover$/);
    const activeGrant = async () => (await context.cookies(baseURL))
      .find(cookie => cookie.name === "illamhelp_refresh_token")?.value;
    const replacement = await activeGrant();
    expect(Boolean(replacement)).toBe(true);
    const cleanup = tab.waitForResponse(r => r.url().endsWith("/auth/logout") && r.request().method() === "POST");
    pending.release(true);
    expect((await cleanup).status()).toBe(201);
    expect(await activeGrant() === replacement).toBe(true);
    for (const current of [tab, page]) {
      await current.goto("/profile");
      await expect(current.getByTestId("profile-user-id")).toContainText(user.username);
    }
    expect(pending.attempts()).toBe(1);
  } finally {
    pending.release(false);
    await tab.close();
  }
});

test("TC-SES-007-A a lost renewal reply retires the grant across reload and tabs", async ({ page, context, baseURL }) => {
  await registerAuditMember(page, baseURL!);
  const tab = await context.newPage();
  const pending = await pauseRenewal(tab, new URL(baseURL!).origin);
  try {
    await tab.goto("/");
    await expect.poll(pending.status).toBe(201);
    pending.release(false);
    const signedOut = (target: Page) => target.getByRole("main").getByRole("link", { name: "Sign in", exact: true });
    await expect(signedOut(tab)).toBeVisible();
    await tab.reload();
    await expect(signedOut(tab)).toBeVisible();
    await page.goto("/");
    await expect(signedOut(page)).toBeVisible();
    expect(pending.attempts()).toBe(1);
  } finally {
    pending.release(false);
    await tab.close();
  }
});

test("TC-SES-007-A measure the lifetime of an issued bearer after confirmed logout", async ({ page, context, baseURL }) => {
  test.skip(process.env.PW_MEASURE_LOGOUT_WINDOW !== "true", "Opt in on a disposable issuer with a short token lifetime.");
  test.setTimeout(480_000);
  const api = process.env.PW_API_BASE_URL!;
  await registerAuditMember(page, baseURL!);
  await page.goto("/");
  const cookies = await context.cookies(baseURL);
  const read = (name: string) => decodeURIComponent(cookies.find(cookie => cookie.name === name)?.value ?? "");
  const access = read("illamhelp_access_token");
  const refreshToken = read("illamhelp_refresh_token");
  expect(Boolean(access && refreshToken)).toBe(true);
  // Use an isolated HTTP request outside the page's renewal and redirect handling.
  // Never put either credential in assertions, traces or test output.
  const probe = async () => {
    const reply = await fetch(api + "/auth/me", {
      headers: { Authorization: "Bearer " + access }, redirect: "error", signal: AbortSignal.timeout(5_000)
    });
    await reply.body?.cancel();
    return reply.status;
  };
  expect(await probe()).toBe(200);
  const [receipt] = await Promise.all([
    page.waitForResponse(r => r.url() === api + "/auth/logout" && r.request().method() === "POST"),
    page.getByRole("button", { name: "Sign out", exact: true }).click()
  ]);
  const start = performance.now();
  expect(receipt.status()).toBe(201);
  const denied = await fetch(api + "/auth/refresh", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ refreshToken }),
    redirect: "error", signal: AbortSignal.timeout(5_000)
  });
  await denied.body?.cancel();
  expect(denied.status).toBe(401);
  let lastAcceptedMs: number | null = null;
  await expect.poll(async () => {
    const status = await probe();
    if (status === 200) lastAcceptedMs = Math.round(performance.now() - start);
    else if (status !== 401) throw new Error("An outage cannot confirm expiry. Received HTTP " + status);
    return status;
  }, { intervals: [5_000], timeout: 420_000 }).toBe(401);
  const firstDeniedMs = Math.round(performance.now() - start);
  expect(await probe()).toBe(401);
  console.info("Logout window (ms)", { lastAcceptedMs, firstDeniedMs });
});
