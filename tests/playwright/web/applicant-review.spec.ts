import { expect, test, webkit } from "@playwright/test";
import { loginByUi } from "../utils/flow-helpers";
import { localOrigin, requireLocalPage, requireLocalServices } from "../utils/email-verification";
import { approveBookingWorker, checkPausedWorker } from "../utils/worker-verification";

test("TC-APP-008-A a paused worker can start the same booking after a fresh Government ID approval", async ({ page, browser }) => {
  const username = process.env.PW_APPLICANT_USER;
  const password = process.env.PW_APPLICANT_PASSWORD;
  test.skip(!username || !password || !process.env.PW_APPLICANT_JOB || !process.env.E2E_ADMIN_USERNAME,
    "Requires the isolated web applicant and staff fixtures.");
  test.setTimeout(90_000);
  const worker = { username: username!, password: password! };
  await loginByUi(page, worker);
  await page.goto("/jobs/assigned");
  await page.getByRole("link", { name: "Paused booking web" }).click();
  await checkPausedWorker(page);
  await approveBookingWorker(browser, worker, true);
  await page.reload();
  await page.getByRole("button", { name: "Start job" }).click();
  await expect(page.getByText("Job started.", { exact: true })).toBeVisible();
  await expect(page.getByText(/This booking is paused/)).toHaveCount(0);
});

// The disposable web job from tests/fixtures/applicant_review.py starts with 101
// tied applications. Only the final visit confirms the irreversible assignment.
test("TC-APP-003-A review and assign the oldest of 101 applicants", async ({ browser, baseURL }) => {
  const user = process.env.PW_APPLICANT_USER;
  const password = process.env.PW_APPLICANT_PASSWORD;
  const job = process.env.PW_APPLICANT_JOB;
  const oldest = process.env.PW_APPLICANT_OLDEST;
  test.skip(!user || !password || !job || !oldest, "Requires the isolated applicant review fixture.");
  requireLocalServices();
  const origin = localOrigin(baseURL ?? process.env.PW_WEB_BASE_URL!);
  test.setTimeout(180_000);
  const mobileBrowser = await webkit.launch({ headless: true });
  try {
    for (const mobile of [false, true]) {
      for (const theme of ["light", "dark"] as const) {
        await test.step(`${mobile ? "Mobile WebKit" : "Desktop Chromium"} in ${theme}`, async () => {
          const context = await (mobile ? mobileBrowser : browser).newContext({
            baseURL: origin,
            viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 },
            isMobile: mobile, hasTouch: mobile, colorScheme: theme
          });
          try {
            const page = await context.newPage();
            await page.goto("/auth/login");
            // The first-visit prompt mounts after hydration in a fresh browser context.
            const decline = page.getByRole("button", { name: "Decline analytics" });
            await decline.click();
            await expect(decline).toBeHidden();
            requireLocalPage(page, origin);
            await page.getByLabel("Username or email").fill(user!);
            await page.getByLabel("Password", { exact: true }).fill(password!);
            await page.getByRole("button", { name: "Sign in", exact: true }).click();
            await expect(page.getByRole("heading", { name: "Discover jobs", exact: true })).toBeVisible();
            const profiles: string[] = [];
            page.on("request", request => {
              const path = new URL(request.url()).pathname;
              if (path.includes("/profiles/appworker")) profiles.push(path);
            });
            await page.goto(`/jobs/${job}#job-applicants`);
            await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
            const applicants = page.locator("#job-applicants");
            const rows = applicants.getByRole("article");
            const more = applicants.getByRole("button", { name: "Load more applicants", exact: true });
            await expect(rows).toHaveCount(20);
            await expect(applicants.getByText("Showing 20 of 101 applicants")).toBeVisible();
            await context.setOffline(true);
            try {
              await more.click();
              await expect(applicants.getByRole("alert")).toContainText("Try again");
              await expect(rows).toHaveCount(20);
            } finally {
              await context.setOffline(false);
            }
            await applicants.getByRole("button", { name: "Retry loading more applicants" }).click();
            for (const loaded of [40, 60, 80, 100, 101]) {
              await expect(rows).toHaveCount(loaded);
              await expect(applicants.getByText(`Showing ${loaded} of 101 applicants`)).toBeVisible();
              if (loaded < 101) await more.click();
            }
            await expect(more).toHaveCount(0);
            const identities = await rows.getByRole("heading").allTextContents();
            expect(identities).toEqual(Array.from({ length: 101 }, (_, index) =>
              "appworker" + String(101 - index).padStart(3, "0")));
            expect(profiles).toHaveLength(0);
            const last = rows.last();
            await expect(last).toHaveAccessibleName(oldest!);
            const preview = last.getByRole("button", { name: "View profile" });
            await preview.scrollIntoViewIfNeeded();
            const before = (await preview.boundingBox())!.y;
            await preview.click();
            const dialog = page.getByRole("dialog", { name: "Applicant profile" });
            await expect(dialog.getByText(`Member ID: ${oldest}`)).toBeVisible();
            expect(profiles).toHaveLength(1);
            await dialog.getByRole("button", { name: "Back to applicants" }).click();
            await expect(preview).toBeFocused();
            await expect(rows).toHaveCount(101);
            await expect.poll(async () => Math.abs((await preview.boundingBox())!.y - before)).toBeLessThan(55);
            expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
            await last.getByRole("button", { name: "Review assignment" }).click();
            await expect(last).toContainText(`Assign this job to \u2068${oldest}\u2069?`);
            if (mobile && theme === "dark") {
              await last.getByRole("button", { name: "Assign job", exact: true }).click();
              await expect(page.getByText("Job assigned.", { exact: true })).toBeVisible();
              await page.reload();
              await expect(applicants.getByText(/^Assigned to /)).toBeVisible();
              await expect(page.getByText(`Member ID: ${oldest}`)).toBeVisible();
            } else {
              await last.getByRole("button", { name: "Keep reviewing" }).click();
              await expect(last.getByRole("button", { name: "Review assignment" })).toBeVisible();
            }
          } finally {
            await context.close();
          }
        });
      }
    }
  } finally {
    await mobileBrowser.close();
  }
});
