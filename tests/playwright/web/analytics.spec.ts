import { expect, test, type Page } from "@playwright/test";

test.use({ trace: "off", screenshot: "off", video: "off" });

async function currentCollector(page: Page) {
  await expect(page.frameLocator('iframe[title="Usage measurement"]').locator("title")).toBeAttached();
  const collector = page.frame({ url: "about:srcdoc" });
  if (!collector) throw new Error("No local measurement frame was attached.");
  return collector;
}

function isGa4CollectUrl(url: string): boolean {
  return (
    /https:\/\/(?:www\.|region1\.)?google-analytics\.com\/g\/collect/.test(url) ||
    /https:\/\/analytics\.google\.com\/g\/collect/.test(url)
  );
}

function ga4EventNamesFromRequestUrls(urls: string[]): string[] {
  return urls.flatMap((url) => {
    try {
      const parsed = new URL(url);
      return parsed.searchParams.getAll("en").filter(Boolean);
    } catch {
      return [];
    }
  });
}

async function waitForGa4Event(urls: string[], eventName: string): Promise<void> {
  await expect.poll(() => ga4EventNamesFromRequestUrls(urls)).toContain(eventName);
}

test("rejecting analytics consent keeps customer content-view events out of GA4", async ({ page }) => {
  const ga4CollectUrls: string[] = [];
  page.on("request", (request) => {
    const url = request.url();
    if (isGa4CollectUrl(url)) {
      ga4CollectUrls.push(url);
    }
  });

  await page.goto("/?utm_source=qa&utm_medium=e2e&utm_campaign=analytics_reject");
  await expect(page.getByLabel("Analytics privacy choice")).toBeVisible();
  await page.getByRole("button", { name: "Decline analytics" }).click();
  await expect(page.getByLabel("Analytics privacy choice")).not.toBeVisible();

  await page.getByRole("link", { name: "FAQ" }).click();
  await expect(page.getByRole("heading", { name: "Frequently asked questions" })).toBeVisible();

  await expect.poll(() => ga4EventNamesFromRequestUrls(ga4CollectUrls), { timeout: 2_000 }).not.toContain("faq_viewed");
});

test("accepting analytics consent sends page and content-view events to GA4 with UTM context", async ({ page }) => {
  test.skip(
    !process.env.NEXT_PUBLIC_GA4_MEASUREMENT_ID || process.env.NEXT_PUBLIC_GA4_MEASUREMENT_ID === "G-PLAYWRIGHT" ||
    !process.env.NEXT_PUBLIC_ANALYTICS_CAMPAIGNS?.split(",").includes("qa/e2e/analytics_accept"),
    "Use an approved test property and explicitly allow qa/e2e/analytics_accept."
  );

  const ga4CollectUrls: string[] = [];
  page.on("request", (request) => {
    const url = request.url();
    if (isGa4CollectUrl(url)) {
      ga4CollectUrls.push(url);
    }
  });

  await page.goto("/?utm_source=qa&utm_medium=e2e&utm_campaign=analytics_accept");
  await expect(page.getByLabel("Analytics privacy choice")).toBeVisible();
  await page.getByRole("button", { name: "Allow analytics" }).click();
  await expect(page.getByLabel("Analytics privacy choice")).not.toBeVisible();
  await waitForGa4Event(ga4CollectUrls, "legal_consent_updated");

  await page.getByRole("link", { name: "FAQ" }).click();
  await expect(page.getByRole("heading", { name: "Frequently asked questions" })).toBeVisible();
  await waitForGa4Event(ga4CollectUrls, "page_viewed");
  await waitForGa4Event(ga4CollectUrls, "faq_viewed");

  const joinedUrls = ga4CollectUrls.join("\n");
  expect(joinedUrls).toContain("utm_source=qa");
  expect(joinedUrls).toContain("utm_medium=e2e");
  expect(joinedUrls).toContain("utm_campaign=analytics_accept");
  expect(joinedUrls).not.toMatch(/email|phone|address|documentMediaIds|mediaUrl|downloadUrl/i);
});

test("the first-visit consent prompt leaves the landing actions usable on a narrow screen", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto("/");

  const choice = page.getByRole("complementary", { name: "Analytics privacy choice" });
  const main = page.getByRole("main");
  await expect(choice).toBeInViewport();
  await main.getByRole("link", { name: "Create account" }).click({ trial: true });
  await main.getByRole("link", { name: "Sign in" }).click({ trial: true });

  await choice.getByRole("button", { name: "View analytics settings" }).click();
  await expect(choice.getByText("Ad storage stays off.", { exact: false })).toBeVisible();
  await choice.getByRole("button", { name: "Decline analytics" }).click();
  await expect(choice).toBeHidden();

  const privacy = main.getByText("How profile privacy works", { exact: true });
  await privacy.click();
  await expect(main.getByText("Verification documents stay out of profiles and jobs.", { exact: false })).toBeVisible();

  await main.getByRole("link", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/auth\/login$/);
  await expect(choice).toBeHidden();
});

test("TC-DAT-005-A a blocked decline stays visible until the retry persists", async ({ page, baseURL }) => {
  test.skip(process.env.PW_ANALYTICS_SANDBOX !== "true" || !baseURL || new URL(baseURL).hostname !== "127.0.0.1",
    "Use the disposable loopback G-PLAYWRIGHT sink.");
  await page.goto("/");
  const choice = page.getByLabel("Analytics privacy choice");
  await expect(choice).toBeVisible();
  const key = "illamhelp.analyticsConsent";
  await page.evaluate(name => {
    localStorage.setItem(name, JSON.stringify({ analytics: "granted", ads: "denied", updatedAt: new Date().toISOString() }));
    const { setItem, removeItem } = Storage.prototype;
    Storage.prototype.setItem = function (target, value) {
      if (target !== name) return setItem.call(this, target, value);
      throw new Error("Write blocked");
    };
    Storage.prototype.removeItem = function (target) {
      if (target !== name) return removeItem.call(this, target);
      Object.assign(Storage.prototype, { setItem, removeItem });
      throw new Error("Removal blocked");
    };
  }, key);
  await choice.getByRole("button", { name: "Decline analytics" }).click();
  await expect(choice.getByRole("alert")).toContainText("may reset");
  await expect(choice.getByRole("button", { name: "Allow analytics" })).toHaveCount(0);
  await expect(page.locator('iframe[title="Usage measurement"]')).toHaveCount(0);
  await choice.getByRole("button", { name: "Retry saving" }).click();
  await expect(choice).toBeHidden();
  await page.reload();
  await expect(page.getByRole("main")).toBeVisible();
  expect(await page.evaluate(name => JSON.parse(localStorage.getItem(name)!).analytics, key)).toBe("denied");
  await expect(choice).toBeHidden();
  await expect(page.locator('iframe[title="Usage measurement"]')).toHaveCount(0);
});

test("TC-DAT-005-A damaged permission stays off and withdrawal reaches another tab", async ({ page, context, baseURL }) => {
  test.skip(process.env.PW_ANALYTICS_SANDBOX !== "true" || !baseURL || new URL(baseURL).hostname !== "127.0.0.1",
    "Use the disposable loopback G-PLAYWRIGHT sink.");
  test.setTimeout(45_000);
  let external = 0;
  await context.route(/https?:\/\/[^/]*(?:google-analytics|googletagmanager|analytics\.google)\.com\//, route => {
    external++;
    return route.abort();
  });
  const key = "illamhelp.analyticsConsent";
  await page.goto("/");
  await page.evaluate(name => localStorage.setItem(name, JSON.stringify({ analytics: "granted" })), key);
  await page.reload();
  const collector = page.locator('iframe[title="Usage measurement"]');
  await expect(page.getByRole("button", { name: "Allow analytics" })).toBeVisible();
  await expect(collector).toHaveCount(0);
  await page.getByRole("button", { name: "Allow analytics" }).click();
  await currentCollector(page);
  const other = await context.newPage();
  try {
    await other.goto("/auth/login");
    await currentCollector(other);
    // The authenticated settings journey is covered separately. Send the
    // same storage update here to test the signed-out cross-tab boundary.
    await other.evaluate(name => localStorage.setItem(name,
      JSON.stringify({ analytics: "denied", ads: "denied", updatedAt: new Date().toISOString() })), key);
    await expect(collector).toHaveCount(0);
    await page.reload();
    await expect(page.getByRole("main")).toBeVisible();
    await expect(collector).toHaveCount(0);
    expect(external).toBe(0);
  } finally {
    await other.close();
  }
});

test("TC-ANA-003-A private URL and form markers never enter the consented browser sink", async ({ page }) => {
  test.skip(process.env.PW_ANALYTICS_SANDBOX !== "true", "Use the local G-PLAYWRIGHT sink.");
  const collectors: string[] = [];
  page.on("request", request => {
    if (/google-analytics\.com|googletagmanager\.com/.test(request.url())) collectors.push(request.url());
  });
  const sandbox = page.locator('iframe[title="Usage measurement"]');
  const visit = await page.goto("/?utm_source=private_name&utm_medium=e2e&utm_campaign=private_token&lat=12.34567");
  expect(visit?.headers()["referrer-policy"]).toBe("no-referrer");
  await expect(page.getByLabel("Analytics privacy choice")).toBeVisible();
  await expect(sandbox).toHaveCount(0);
  expect(await page.evaluate(() => Object.keys(localStorage).filter(key => /utm|campaign/i.test(key)))).toEqual([]);
  await page.getByRole("button", { name: "Allow analytics" }).click();
  await expect(sandbox).toHaveAttribute("sandbox", "allow-scripts");
  await expect(sandbox).toHaveAttribute("referrerpolicy", "no-referrer");
  const events = async () => {
    const frame = page.frames().find(current => current.url() === "about:srcdoc");
    if (!frame) return "";
    return frame.evaluate(() => JSON.stringify({
      referrer: document.referrer,
      layer: (window as Window & { dataLayer?: unknown[] }).dataLayer
    }));
  };
  await expect.poll(events).toContain("legal_consent_updated");
  expect(await events()).not.toMatch(/private_|12\.34567|utm_|analytics_user_id/);
  await page.getByRole("main").getByRole("link", { name: "Sign in" }).click();
  await page.getByLabel("Username or email").fill("private_form");
  await expect.poll(events).toContain("/auth/login");
  expect(await events()).not.toMatch(/private_|12\.34567|utm_|analytics_user_id/);
  expect(collectors).toEqual([]);
});

function canRegister(baseURL?: string): boolean {
  return process.env.PW_DISPOSABLE_SIGNUP === "true" &&
    [baseURL, process.env.PW_API_BASE_URL].every(url => url && new URL(url).hostname === "127.0.0.1");
}

async function registerWithConsent(page: Page, firstVisit: boolean) {
  const name = "qa" + crypto.randomUUID().slice(0, 8);
  await page.goto("/auth/register");
  if (firstVisit) await page.getByRole("button", { name: "Allow analytics" }).click();
  await page.getByLabel("First name").fill("Disposable");
  await page.getByLabel("Last name").fill("Test");
  await page.getByLabel("Email").fill(name + "@example.com");
  await page.getByLabel("Member ID").fill(name);
  await page.getByLabel("Password").fill("Test-" + crypto.randomUUID());
  await page.getByLabel(/I agree to the current Terms and Conditions and Privacy Policy/i).check();
  await page.locator("form button[type='submit']").first().click();
  await expect(page).toHaveURL(/\/jobs\/discover$/);
}

test("TC-ANA-005-A sign-out and cross-tab withdrawal retire the previous collector", async ({ page, baseURL }) => {
  // Use the full desktop sidebar. At the headless 800px default the dev
  // indicator covers the compact sign-out icon.
  await page.setViewportSize({ width: 1440, height: 900 });
  const disposable = canRegister(baseURL);
  const first = process.env.PW_APPLICANT_USER;
  const second = process.env.PW_SECOND_USER;
  test.skip(process.env.PW_ANALYTICS_SANDBOX !== "true" || (!disposable && (!first || !second ||
    !process.env.PW_APPLICANT_PASSWORD || !process.env.PW_SECOND_PASSWORD)), "Use the disposable owner fixture and G-PLAYWRIGHT.");
  test.setTimeout(60_000);
  const login = async (firstVisit: boolean, name?: string, password?: string) => {
    if (disposable) return registerWithConsent(page, firstVisit);
    if (!name || !password) throw new Error("Missing test member");
    await page.goto("/auth/login");
    if (firstVisit) await page.getByRole("button", { name: "Allow analytics" }).click();
    await page.getByLabel("Username or email").fill(name);
    await page.getByLabel("Password", { exact: true }).fill(password);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Discover jobs", exact: true })).toBeVisible();
  };
  await login(true, first, process.env.PW_APPLICANT_PASSWORD);
  const original = await currentCollector(page);
  await page.getByRole("button", { name: "Sign out" }).first().click();
  await expect.poll(() => original.isDetached()).toBe(true);
  await login(false, second, process.env.PW_SECOND_PASSWORD);
  const sandbox = page.locator('iframe[title="Usage measurement"]');
  await expect(sandbox).toHaveCount(1);
  const tab = await page.context().newPage();
  try {
    await tab.goto("/settings");
    if (disposable) {
      await tab.evaluate(() => {
        const original = Storage.prototype.setItem;
        Storage.prototype.setItem = function (key, value) {
          if (key !== "illamhelp.analyticsConsent") return original.call(this, key, value);
          Storage.prototype.setItem = original;
          throw new Error("Full");
        };
      });
    }
    await tab.getByRole("button", { name: "Turn off analytics" }).click();
    if (disposable) {
      await expect(tab.getByText(/may reset when you reload/)).toBeVisible();
      await expect(tab.getByRole("button", { name: "Turn on analytics" })).toHaveCount(0);
      await expect(sandbox).toHaveCount(0);
      await tab.getByRole("button", { name: "Retry saving" }).click();
      await tab.reload();
    }
    await expect(tab.getByTestId("settings-analytics-status")).toHaveText("Analytics off");
    await expect(sandbox).toHaveCount(0);
    await expect(tab.locator('iframe[title="Usage measurement"]')).toHaveCount(0);
  } finally {
    await tab.close();
  }
});

test("TC-ANA-005-B accepting deletion retires the collector in both tabs", async ({ page, baseURL }) => {
  test.skip(process.env.PW_ANALYTICS_SANDBOX !== "true" || !canRegister(baseURL), "Use a fresh account on the isolated local fixture only.");
  test.setTimeout(60_000);
  await registerWithConsent(page, true);
  const tab = await page.context().newPage();
  try {
    await tab.goto("/settings");
    await page.goto("/delete-account");
    const frames = await Promise.all([currentCollector(page), currentCollector(tab)]);
    await page.getByLabel("Type DELETE to confirm").fill("DELETE");
    await page.getByRole("button", { name: "Permanently delete account" }).click();
    await expect(page.getByText("Account deletion requested.", { exact: false })).toBeVisible();
    await expect.poll(() => frames.every(frame => frame.isDetached())).toBe(true);
  } finally {
    await tab.close();
  }
});
