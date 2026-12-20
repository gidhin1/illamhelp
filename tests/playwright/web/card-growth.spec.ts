import { expect, test, type Page, type Request } from "@playwright/test";
import { declineMemberAnalytics } from "../utils/flow-helpers";

// Run once per inventory prepared outside Playwright by tests/fixtures/card_growth.py.
// The second search reuses the page. This does not flush or infer database cache state.
const inventory = process.env.PW_CARD_INVENTORY ?? "";
const username = process.env.PW_LIST_QA_USER;
const password = process.env.PW_LIST_QA_PASSWORD;
const markets = [
  { trade: "Plumbing", first: 1, count: 1 },
  { trade: "Painting", first: 2, count: 10 },
  { trade: "Electrical", first: 12, count: 25 }
];

async function measure(page: Page, market: typeof markets[number], list: "discover" | "workers") {
  const jobs = list === "discover";
  const path = jobs ? "/jobs/discover" : "/people/workers";
  const scope = jobs ? page.getByRole("main") : page.getByRole("region", { name: "Search results" });
  const cards = scope.getByRole("article");
  const more = page.getByRole("button", { name: jobs ? "Load more jobs" : "Show more matches" });
  const calls: Request[] = [];
  const capture = (request: Request) => {
    if (request.method() === "OPTIONS") return; // Browser CORS preflight, not a second application read.
    const pathname = new URL(request.url()).pathname;
    if (pathname.includes("/api/") || pathname.includes("/media.MediaService/")) calls.push(request);
  };
  page.on("request", capture);
  try {
    const spans = [];
    for (const continuation of market.count > 20 ? [false, true] : [false]) {
      const action = continuation ? more : page.getByRole("button", { name: jobs ? "Find jobs" : "Find workers" });
      const start = performance.now();
      const [reply] = await Promise.all([
        page.waitForResponse(response => {
          const url = new URL(response.url());
          return response.request().method() === "GET" && url.pathname.endsWith(path) && url.searchParams.get("area") === "Pune"
            && url.searchParams.get(jobs ? "category" : "q") === market.trade
            && url.searchParams.has("cursor") === continuation;
        }),
        action.click()
      ]);
      expect(reply.status()).toBe(200);
      await reply.finished();
      const received = performance.now();
      const visible = continuation ? market.count : Math.min(20, market.count);
      await expect(cards).toHaveCount(visible);
      await expect(cards.last()).toBeVisible();
      // Include React effects that run after the result list commits.
      await page.evaluate(() => new Promise<void>(resolve =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
      const rendered = performance.now();
      const networkMs = reply.request().timing().responseEnd;
      const decodedBytes = (await reply.body()).byteLength;
      expect(networkMs).toBeGreaterThanOrEqual(0);
      expect(decodedBytes).toBeGreaterThan(0);
      spans.push({ visible, decodedBytes, networkMs, observedMs: rendered - start, afterResponseMs: rendered - received });
    }
    await expect(more).toHaveCount(0);
    const names = await cards.getByText(jobs ? /^Repair \d{4}$/ : /^Worker \d{4}$/).allTextContents();
    expect(names.sort()).toEqual(Array.from({ length: market.count }, (_, i) =>
      (jobs ? "Repair " : "Worker ") + String(market.first + i).padStart(4, "0")));
    await expect(cards.filter({ hasText: "Pune" })).toHaveCount(market.count);
    // Only the page request and, for 25 cards, its continuation are allowed.
    // Keep paths with member IDs and cursor values out of the recorded evidence.
    expect(calls.map(req => req.method() === "GET" && new URL(req.url()).pathname.endsWith(path)
      ? list : "unexpected call")).toEqual(spans.map(() => list));
    return { list, calls: calls.length, spans };
  } finally {
    page.off("request", capture);
  }
}

for (const width of [1440, 390]) {
  for (const market of markets) {
    test(`TC-NFR-007-A · ${width}px · Pune · ${market.trade} · ${market.count} of ${inventory || "local"} rows`, async ({ page, baseURL }, info) => {
      test.skip(!inventory, "Requires the isolated card growth cohort.");
      test.setTimeout(60_000);
      if (!baseURL || !["localhost", "127.0.0.1"].includes(new URL(baseURL).hostname)
          || !username || !password || !["100", "1000"].includes(inventory)) {
        throw new Error("Use local member web, the private fixture login and PW_CARD_INVENTORY=100 or 1000.");
      }
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
      await page.goto("/auth/login");
      await declineMemberAnalytics(page);
      await page.getByLabel("Username or email").fill(username);
      await page.getByLabel("Password", { exact: true }).fill(password);
      await page.getByRole("button", { name: "Sign in", exact: true }).click();
      // Prove this is the requested seed before narrowing the unfiltered list.
      await expect(page.getByRole("heading", { name: "Repair " + inventory.padStart(4, "0") })).toBeVisible();
      await page.getByLabel("City or district", { exact: true }).fill("Pune");
      await page.getByLabel("Trade", { exact: true }).fill(market.trade);
      const searches = [];
      for (const pass of ["first", "repeat"]) {
        searches.push({ pass, ...await measure(page, market, "discover") });
      }
      await page.goto("/connections");
      await page.getByRole("button", { name: "Worker directory" }).click();
      await expect(page.getByText("No connections yet.", { exact: true })).toBeVisible();
      await page.getByLabel("City or area (optional)", { exact: true }).fill("Pune");
      await page.getByLabel("Service offered").fill(market.trade);
      for (const pass of ["first", "repeat"]) {
        searches.push({ pass, ...await measure(page, market, "workers") });
      }
      await info.attach("card-growth", {
        contentType: "application/json", body: JSON.stringify({ inventory: Number(inventory), width, market, searches })
      });
    });
  }
}
