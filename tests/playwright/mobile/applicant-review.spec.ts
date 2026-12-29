import { devices, expect, test, webkit, type Page } from "@playwright/test";
import { approveBookingWorker, checkPausedWorker } from "../utils/worker-verification";
import { localOrigin, requireLocalPage, requireLocalServices } from "../utils/email-verification";

// The mobile owner in tests/fixtures/applicant_review.py has a dedicated job.
const username = process.env.PW_APPLICANT_USER;
const password = process.env.PW_APPLICANT_PASSWORD;
const job = process.env.PW_APPLICANT_JOB;
const oldest = process.env.PW_APPLICANT_OLDEST;

async function signIn(page: Page) {
  requireLocalServices();
  const origin = localOrigin(process.env.PW_MOBILE_BASE_URL!);
  await page.goto(origin);
  await page.getByRole("button", { name: "Decline analytics" }).click();
  requireLocalPage(page, origin);
  await page.getByTestId("auth-login-username").fill(username!);
  await page.getByTestId("auth-login-password").fill(password!);
  await page.getByTestId("auth-login-submit").click();
  await expect(page.getByTestId("home-post-job")).toBeVisible();
}

test("TC-APP-008-A an Expo worker can resume a paused booking after fresh approval", async ({ page, browser }) => {
  test.skip(!username || !password || !job || !process.env.E2E_ADMIN_USERNAME,
    "Requires the isolated mobile applicant and staff fixtures.");
  test.setTimeout(90_000);
  await signIn(page);
  await page.getByRole("button", { name: "Open navigation menu" }).click();
  const assigned = page.getByTestId("drawer-nav-jobs-assigned");
  if (!(await assigned.isVisible())) await page.getByTestId("drawer-nav-jobs-toggle").click();
  await assigned.click();
  const booking = page.getByTestId(/^jobs-inventory-/).filter({ hasText: "Paused booking mobile" });
  await booking.getByRole("button", { name: "View job details" }).click();
  await checkPausedWorker(page);
  await approveBookingWorker(browser, { username: username!, password: password! }, true);
  await page.getByRole("button", { name: "Refresh job details" }).click();
  await page.getByRole("button", { name: "Start job" }).click();
  await expect(page.getByText("Job started.", { exact: true })).toBeVisible();
  await expect(page.getByText(/This booking is paused/)).toHaveCount(0);
});

test("TC-APP-003-A Expo owner can retry, inspect and select the oldest of 101 applicants", async ({ browser, baseURL }) => {
  test.skip(!username || !password || !job || !oldest, "Requires a fresh mobile applicant-review fixture.");
  test.setTimeout(180_000);
  const safari = await webkit.launch({ headless: true });
  try {
    for (const engine of [browser, safari]) {
      const device = engine === safari ? "iPhone 14" : "Pixel 7";
      for (const colorScheme of ["light", "dark"] as const) {
        await test.step(`${device} Expo web in ${colorScheme}`, async () => {
          const context = await engine.newContext({ ...devices[device], baseURL, colorScheme });
          try {
            const lastVisit = engine === safari && colorScheme === "dark";
            await reviewApplicants(await context.newPage(), lastVisit);
          } finally {
            await context.close();
          }
        });
      }
    }
  } finally {
    await safari.close();
  }
});

async function reviewApplicants(page: Page, assign: boolean) {
  page.setDefaultTimeout(10_000);
  const context = page.context();
  await signIn(page);
  await page.getByTestId("home-post-job").click();
  await expect(page.getByText("Applicant review mobile", { exact: true })).toBeVisible();
  let profiles = 0;
  let pages = 0;
  page.on("request", req => {
    const path = new URL(req.url()).pathname;
    if (path.includes("/profiles/")) profiles++;
    if (path.endsWith(`/jobs/${job}/applications`)) pages++;
  });
  await page.getByTestId(`jobs-manage-${job}`).click();
  const count = page.getByTestId("jobs-applicants-count");
  const more = page.getByTestId("jobs-applicants-more");
  await expect(count).toHaveText("Showing 20 of 101 applicants");
  expect(pages).toBe(1);
  // FlatList deliberately unmounts distant cards. Walk the visible order instead
  // of assuming all 101 cards will be in the accessibility tree at once.
  const cards = page.getByTestId(/^jobs-applicant-card-/);
  let seen = 0;
  async function inspectThrough(loaded: number) {
    while (seen < loaded) {
      const suffix = String(101 - seen).padStart(3, "0");
      const card = cards.filter({ hasText: `Member \u2068appworker${suffix}\u2069` });
      await card.scrollIntoViewIfNeeded();
      await expect(card).toContainText(`Application ${suffix}`);
      seen++;
    }
  }
  await inspectThrough(20);
  await context.setOffline(true);
  try {
    await more.click();
    await expect(page.getByTestId("jobs-applicants-error")).toContainText("Couldn’t load more applicants");
    await expect(count).toHaveText("Showing 20 of 101 applicants");
    await expect(more).toHaveAccessibleName("Retry loading more applicants");
  } finally {
    await context.setOffline(false);
  }
  for (const loaded of [40, 60, 80, 100, 101]) {
    await more.click();
    await expect(count).toHaveText(`Showing ${loaded} of 101 applicants`);
    await inspectThrough(loaded);
  }
  await expect(more).toHaveCount(0);
  const row = cards.filter({ hasText: `Member \u2068${oldest}\u2069` });
  await expect(row).toContainText("Application 001");
  expect(profiles).toBe(0);
  const pageCount = pages;
  await row.getByRole("button", { name: "View profile" }).click();
  await expect(page.getByText(`Member ID: \u2068${oldest}\u2069`, { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Back to applicants" }).click();
  await expect(row).toBeInViewport();
  await expect(count).toHaveText("Showing 101 of 101 applicants");
  expect(profiles).toBe(1);
  expect(pages).toBe(pageCount);
  await row.getByRole("button", { name: "Review assignment" }).click();
  await expect(row).toContainText(`Assign this job to \u2068Member ${oldest}\u2069?`);
  if (assign) {
    await row.getByRole("button", { name: "Assign job" }).click();
    await expect(page.getByTestId("jobs-action-success-banner")).toHaveText("Job assigned.");
    await expect(page.getByTestId("jobs-assigned-provider")).toContainText("Worker 001");
  } else {
    await row.getByRole("button", { name: "Keep reviewing" }).click();
  }
  await page.getByTestId("jobs-manage-back").click();
  await expect(page.getByTestId(`jobs-manage-${job}`)).toBeVisible();
}
