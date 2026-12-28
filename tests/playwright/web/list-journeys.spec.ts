import { webkit, expect, test, type Locator } from "@playwright/test";

// Run with the populated local member fixture described in the P10 verification notes.
const username = process.env.PW_LIST_QA_USER;
const password = process.env.PW_LIST_QA_PASSWORD;
const other = process.env.PW_LIST_QA_PEER;

// Next can prefetch the page at /jobs/discover while a filter is running.
// Only the direct or session-proxied API can supply the search results.
function isDiscoverApi(path: string) {
  return path === "/api/jobs/discover" || path === "/api/member/jobs/discover";
}

// Browser actionability can scroll a button again immediately before its click.
// Measure the visible row when the member actually opens the detail.
async function openingPosition(row: Locator, control: Locator) {
  await control.scrollIntoViewIfNeeded();
  const [position] = await Promise.all([
    row.evaluate(element => new Promise<number>(resolve => {
      element.addEventListener("click", () => resolve(element.getBoundingClientRect().top), { once: true, capture: true });
    })),
    control.click()
  ]);
  return position;
}

const partialRun = process.env.PW_LIST_QA_PARTIAL === "true";
for (const mobile of [false, true]) {
  test.describe(mobile ? "mobile member web" : "desktop member web", () => {
    for (const theme of ["light", "dark"] as const) {
      test(`${partialRun ? "partial job search" : "member list paging, Back and retry"} in ${theme}`, async ({ browser, baseURL }) => {
        test.skip(!username || !password || !other, "Requires the populated list QA member.");
        test.setTimeout(120_000);
        const mobileBrowser = mobile ? await webkit.launch() : null;
        const context = await (mobileBrowser ?? browser).newContext({
          baseURL,
          viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 },
          isMobile: mobile,
          hasTouch: mobile
        });
        const page = await context.newPage();
        try {
          await page.emulateMedia({ colorScheme: theme });
          await page.goto("/auth/login");
          const decline = page.getByRole("button", { name: "Decline analytics" });
          if (await decline.isVisible()) await decline.click();
          await page.getByLabel("Username or email").fill(username!);
          await page.getByLabel("Password", { exact: true }).fill(password!);
          await page.getByRole("button", { name: "Sign in", exact: true }).click();
          await expect(page.getByRole("heading", { name: "Discover jobs", exact: true })).toBeVisible();
          if (await decline.isVisible()) await decline.click();
          await expect(page.locator("html")).toHaveAttribute("data-theme", theme);

          const paths: string[] = [];
          page.on("request", req => {
            const path = new URL(req.url()).pathname;
            if (isDiscoverApi(path) && req.method() === "OPTIONS") return;
            if (req.resourceType() === "fetch" || req.resourceType() === "xhr") paths.push(path);
          });
          const search = page.getByRole("button", { name: "Find jobs" });
          const city = page.getByLabel("City or district", { exact: true });
          const trade = page.getByLabel("Trade", { exact: true });
          const cards = page.locator("article.job-record");
          // The Applications tab is also prefetched. Count its API, never its route.
          const extras = () => paths.filter(path =>
            path.includes("media.MediaService") ||
            (path.startsWith("/api/") && /\/profiles\/|\/applicants|\/applications(?:\/|$)/.test(path))
          );
          async function filter(area: string, category: string, count: number) {
            await city.fill(area);
            await trade.fill(category);
            async function submit() {
              paths.length = 0;
              const [reply] = await Promise.all([
                page.waitForResponse(response => response.request().method() === "GET" &&
                  isDiscoverApi(new URL(response.url()).pathname)),
                search.click()
              ]);
              return reply.status();
            }
            let status = await submit();
            if (status === 503) {
              await expect(page.getByRole("main").getByRole("alert")).toContainText("Try again");
              status = await submit();
            }
            expect(status).toBe(200);
            await expect(cards).toHaveCount(count);
            expect(paths.filter(isDiscoverApi)).toHaveLength(1);
            expect(extras()).toEqual([]);
          }
          await page.getByLabel("Keywords").fill("P10 pipe");
          if (partialRun) {
            await city.fill("Pune");
            await search.click();
            await expect(page.getByText("Some jobs couldn’t load. Select Find jobs to try again.")).toBeVisible();
            await expect(cards.first()).toBeVisible();
            return;
          }
          await filter("No such city", "", 0);
          await expect(page.getByRole("heading", { name: "No matching jobs" })).toBeVisible();
          await filter("Mumbai", "", 1);
          await filter("", "Appliance repair", 10);
          await filter("", "", 20);
          const more = page.getByRole("button", { name: "Load more jobs" });
          await context.setOffline(true);
          try {
            await more.click();
            await expect(page.getByRole("main").getByRole("alert")).toContainText(/try again|couldn’t|failed/i);
            await expect(cards).toHaveCount(20);
          } finally { await context.setOffline(false); }
          await page.getByRole("button", { name: "Retry loading more jobs" }).click();
          await expect(cards).toHaveCount(25);
          await expect(more).toHaveCount(0);
          expect(extras()).toEqual([]);
          const row = cards.filter({ has: page.getByRole("heading", { name: "P10 pipe 02", exact: true }) });
          const details = row.getByRole("link", { name: "View details" });
          const before = await openingPosition(row, details);
          await expect(page.getByRole("link", { name: "Back to jobs" })).toBeVisible();
          if (mobile) await page.goBack();
          else await page.getByRole("link", { name: "Back to jobs" }).click();
          await expect(cards).toHaveCount(25);
          await expect(page.getByLabel("Keywords")).toHaveValue("P10 pipe");
          await expect.poll(async () => Math.abs((await row.boundingBox())!.y - before)).toBeLessThan(55);

          for (const section of ["posted", "applications", "assigned"]) {
            await page.goto("/jobs/" + section);
            await expect(cards).toHaveCount(25);
            await context.setOffline(true);
            try {
              await more.click();
              await expect(page.getByRole("button", { name: "Retry loading more jobs" })).toBeVisible();
              await expect(cards).toHaveCount(25);
            } finally {
              await context.setOffline(false);
            }
            await page.getByRole("button", { name: "Retry loading more jobs" }).click();
            await expect(cards).toHaveCount(26);
            await expect(more).toHaveCount(0);
            const oldest = cards.last().getByRole("heading");
            await expect(oldest).toHaveText(section === "posted" ? /^P10 posted history/ : /^P10 assigned history/);
            const title = await oldest.innerText();
            const card = cards.filter({ has: page.getByRole("heading", { name: title, exact: true }) });
            const action = section === "posted" ? card.getByRole("button", { name: "Manage job" })
              : card.getByRole("link", { name: "View details" });
            const position = await openingPosition(card, action);
            await page.getByRole("link", { name: "Back to jobs" }).click();
            await expect(page).toHaveURL(new RegExp("/jobs/" + section + "$"));
            await expect(cards).toHaveCount(26);
            await expect.poll(async () => Math.abs((await card.boundingBox())!.y - position)).toBeLessThan(55);
          }

          paths.length = 0;
          await page.goto("/connections");
          await expect(page.getByRole("button", { name: "View profile media", exact: true })).toHaveCount(20);
          await page.getByRole("button", { name: "Show more connected people" }).click();
          await expect(page.getByRole("button", { name: "View profile media", exact: true })).toHaveCount(25);
          expect(extras()).toEqual([]);
          await page.getByLabel("Find a person", { exact: true }).fill(other!);
          await page.getByRole("button", { name: "Search people" }).click();
          const results = page.getByRole("region", { name: "Search results" });
          await expect(results.locator("article")).toHaveCount(1);
          await results.getByRole("button", { name: "View profile" }).click();
          await page.getByRole("link", { name: "Back to People" }).click();
          await expect(results.locator("article")).toHaveCount(1);
          await expect(page.getByLabel("Find a person", { exact: true })).toHaveValue(other!);
          await page.getByRole("button", { name: "Worker directory" }).click();
          await page.getByLabel("Service offered").fill("plumber");
          await page.getByRole("button", { name: "Find workers" }).click();
          await expect(results.locator("article")).toHaveCount(20);
          const showWorkers = page.getByRole("button", { name: "Show more matches" });
          await context.setOffline(true);
          try {
            await showWorkers.click();
            await expect(page.getByRole("main").getByRole("alert")).toBeVisible();
            await expect(results.locator("article")).toHaveCount(20);
          } finally {
            await context.setOffline(false);
          }
          await showWorkers.click();
          await expect(results.locator("article")).toHaveCount(26);
          const worker = results.locator("article").last();
          const profile = worker.getByRole("button", { name: "View profile" });
          const y = await openingPosition(worker, profile);
          await expect(page.getByRole("link", { name: "Back to People" })).toBeVisible();
          await page.goBack();
          await expect(results.locator("article")).toHaveCount(26);
          await expect.poll(async () => Math.abs((await worker.boundingBox())!.y - y)).toBeLessThan(55);
        } finally {
          await context.close();
          await mobileBrowser?.close();
        }
      });
    }
  });
}

test("ranked cursor expires while the member keeps the results open", async ({ page }) => {
  test.skip(process.env.PW_LIST_QA_EXPIRY !== "true" || !username || !password, "Ten-minute live expiry check.");
  test.setTimeout(680_000);
  await page.goto("/auth/login");
  const decline = page.getByRole("button", { name: "Decline analytics" });
  if (await decline.isVisible()) await decline.click();
  await page.getByLabel("Username or email").fill(username!);
  await page.getByLabel("Password", { exact: true }).fill(password!);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Discover jobs", exact: true })).toBeVisible();
  if (await decline.isVisible()) await decline.click();
  await page.getByLabel("Sort jobs").selectOption("recommended");
  await page.getByLabel("Keywords").fill("P10 pipe");
  await Promise.all([
    page.waitForResponse(reply => {
      const url = new URL(reply.url());
      return reply.request().method() === "GET" && isDiscoverApi(url.pathname) &&
        url.searchParams.get("q") === "P10 pipe" && reply.ok();
    }),
    page.getByRole("button", { name: "Find jobs" }).click()
  ]);
  const cards = page.locator("article.job-record");
  await expect(cards).toHaveCount(20);
  // The API owns the TTL. Keep the real tab open past its original deadline.
  await new Promise(resolve => setTimeout(resolve, 601_000));
  if (await decline.isVisible()) await decline.click();
  await page.getByRole("button", { name: "Load more jobs" }).click();
  await expect(page.getByRole("main").getByRole("alert")).toContainText("Refresh to start again");
  await expect(cards).toHaveCount(0);
  await page.getByRole("button", { name: "Refresh jobs" }).click();
  await expect(cards).toHaveCount(20);
});
