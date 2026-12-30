import { freshStaffCode } from "../utils/staff-code";
import {
  assignVerificationByUi, confirmVerificationPhoto, openSupervisorPortal, openVerificationQueue, submitGovernmentId
} from "../utils/worker-verification";
import { expect, Locator, Page, test } from "@playwright/test";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { readFile } from "node:fs/promises";

import { checkAuditScope } from "./staff-audit";
import { checkVerificationScope } from "./staff-verification";
import { loginByUi, registerByUi, makeUser, parseMemberId } from "../utils/flow-helpers";
import { requireLocalPage } from "../utils/email-verification";

const adminBaseUrl = process.env.PW_ADMIN_BASE_URL ?? "http://localhost:3103";
const webBaseUrl = process.env.PW_WEB_BASE_URL ?? "http://localhost:3000";

type AdminPortalUser = {
  username: string;
  password: string;
};

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function readAdminPortalUser(): AdminPortalUser {
  const username = process.env.E2E_ADMIN_USERNAME?.trim();
  const password = process.env.E2E_ADMIN_PASSWORD?.trim();

  if (!username || !password) {
    throw new Error("Set E2E_ADMIN_USERNAME and E2E_ADMIN_PASSWORD for admin Playwright flows.");
  }

  return { username, password };
}

async function gotoAdminHome(page: Page): Promise<void> {
  await page.goto(adminBaseUrl, { waitUntil: "domcontentloaded" });
}

async function signOutIfVisible(page: Page): Promise<void> {
  const signOut = page.getByRole("button", { name: "Sign out" }).first();
  if (await signOut.isVisible()) {
    await expect(signOut).toBeEnabled();
    // The development overlay can intercept pointer events in the member sidebar.
    await signOut.press("Enter");
    await expect(page.getByRole("link", { name: "Sign in", exact: true }).first()).toBeVisible();
  }
}

async function clickWebNav(page: Page, label: string): Promise<void> {
  await page
    .getByRole("link", { name: new RegExp(`\\b${escapeRegex(label)}\\b`, "i") })
    .first()
    .click();
}

async function clickAdminNav(page: Page, label: string): Promise<void> {
  await page
    .getByRole("link", { name: new RegExp(`\\b${escapeRegex(label)}\\b`, "i") })
    .first()
    .click();
}

async function loginAdminPortalByUi(page: Page, user: AdminPortalUser): Promise<void> {
  await gotoAdminHome(page);

  const userInput = page.getByLabel("Username or email");
  if (!(await userInput.isVisible().catch(() => false))) {
    await page.getByRole("link", { name: /sign in/i }).first().click();
  }

  await expect(userInput).toBeVisible({ timeout: 10_000 });
  requireLocalPage(page, adminBaseUrl);
  await userInput.fill(user.username);
  await page.getByLabel("Password").fill(user.password);
  await page.getByLabel("Authenticator code").fill(await freshStaffCode());
  await page.getByRole("main").getByRole("button", { name: "Sign in" }).click();

  await waitForAnyVisible(
    [
      page.getByRole("heading", { name: /Review work/i }).first(),
      page.getByRole("heading", { name: /Review photos and videos/i }).first(),
      page.getByRole("heading", { name: /Review verification requests/i }).first(),
      page.getByRole("button", { name: /Run automated checks/i }).first(),
      page.getByRole("button", { name: /sign out/i }).first()
    ],
    10_000
  );
}

async function waitForAnyVisible(locators: Locator[], timeoutMs = 10_000): Promise<Locator> {
  try {
    return await Promise.any(
      locators.map(async (locator) => {
        await locator.waitFor({ state: "visible", timeout: timeoutMs });
        return locator;
      })
    );
  } catch {
    throw new Error("None of the expected UI states became visible.");
  }
}

// Disposable sign-in tests exchange real MFA codes. Keep credentials out of artifacts.
if (process.env.PW_DISPOSABLE_SIGNUP === "true") {
  test.use({ trace: "off", screenshot: "off", video: "off" });
}

test("TC-SES-007-A staff can retry or sign out locally when the issuer is unavailable", async ({ page }) => {
  test.skip(process.env.PW_DISPOSABLE_SIGNUP !== "true" ||
    ![adminBaseUrl, process.env.PW_ADMIN_API_BASE_URL].every(url => url && new URL(url).hostname === "127.0.0.1"),
    "Use the disposable staff MFA fixture on loopback.");
  test.setTimeout(75_000);
  await loginAdminPortalByUi(page, readAdminPortalUser());
  await page.goto(`${adminBaseUrl}/moderation`);
  const queue = page.getByRole("heading", { name: "Media queue" });
  await expect(queue).toBeVisible();
  let unavailable = true;
  await page.route("**/api/auth/me", route => {
    if (!unavailable || route.request().method() !== "GET") return route.continue();
    return route.fulfill({ status: 503, json: { code: "SERVICE_BUSY" },
      headers: { "access-control-allow-origin": new URL(adminBaseUrl).origin } });
  });
  const retry = page.getByRole("button", { name: "Retry access check" });
  const signOut = page.getByRole("button", { name: "Sign out", exact: true });
  await page.reload();
  await expect(page.getByRole("heading", { name: "Staff access unavailable" })).toBeVisible();
  await expect(queue).toHaveCount(0);
  for (const width of [1440, 390, 320]) {
    await page.setViewportSize({ width, height: 800 });
    await expect(retry).toBeVisible();
    await expect(signOut).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  }
  unavailable = false;
  await retry.click();
  await expect(queue).toBeVisible();

  unavailable = true;
  await page.reload();
  await expect(retry).toBeVisible();
  await page.route("**/api/auth/logout", route => route.abort());
  await signOut.click();
  const signedOut = page.getByRole("heading", { name: "Sign in required" });
  await expect(signedOut).toBeVisible();
  expect(await page.evaluate(() => !sessionStorage.getItem("illamhelp.staff.session"))).toBe(true);
  unavailable = false;
  await page.reload();
  await expect(signedOut).toBeVisible();
  await expect(queue).toHaveCount(0);
});

test("admin portal auth guard blocks protected pages when signed out", async ({ page }) => {
  await gotoAdminHome(page);

  for (const route of ["/moderation", "/verifications", "/audit", "/safety"]) {
    await page.goto(`${adminBaseUrl}${route}`);
    await expect(page.getByRole("heading", { name: "Sign in required" })).toBeVisible();
    await expect(page.getByRole("link", { name: /sign in/i }).first()).toBeVisible();
  }
});

test("TC-LNG-004-E staff sign-in explains invalid authenticator codes before submission", async ({ page }) => {
  await page.goto(`${adminBaseUrl}/auth/login`);
  const form = page.getByRole("main");
  const submit = form.getByRole("button", { name: "Sign in" });
  const username = form.getByLabel("Username or email");
  const password = form.getByLabel("Password");
  const code = form.getByLabel("Authenticator code");
  await submit.click();
  await expect(username).toBeFocused();
  await expect(form.getByText("Enter your username or email.", { exact: true })).toBeVisible();
  await username.fill("staff.example");
  await submit.click();
  await expect(password).toBeFocused();
  await password.fill("example-only");
  for (const input of ["12345", "1234567", "१२३४५६"]) {
    await code.fill(input);
    await submit.click();
    await expect(code).toHaveValue(input);
    await expect(code).toBeFocused();
    await expect(form.getByText("Enter the six digits from your authenticator app. Use 0–9.")).toBeVisible();
    await expect(page).toHaveURL(/\/auth\/login$/);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("admin portal login shows error for invalid credentials", async ({ page }) => {
  await page.goto(`${adminBaseUrl}/auth/login`);
  await page.getByLabel("Username or email").fill(`invalid_admin_${Date.now().toString(36)}`);
  await page.getByLabel("Password").fill("wrong-password");
  await page.getByLabel("Authenticator code").fill("000000");
  await page.getByRole("main").getByRole("button", { name: "Sign in" }).click();

  const errorBanner = page.getByRole("main").getByRole("alert").filter({
    hasText: /check your username or email, password and authenticator code/i
  });
  await expect(errorBanner).toBeVisible({ timeout: 10_000 });
  await expect(page.getByLabel("Password")).toHaveValue("");
  await expect(page.getByLabel("Authenticator code")).toHaveValue("");
});

test("admin portal login, navigation, and sign out flow works", async ({ page }) => {
  const adminUser = readAdminPortalUser();
  await loginAdminPortalByUi(page, adminUser);

  await expect(page.getByRole("heading", { name: /Review work/i })).toBeVisible();
  await expect(page.getByRole("link", { name: /safety reports/i })).toHaveCount(0);
  await page.goto(adminBaseUrl + "/safety");
  await expect(page.getByRole("heading", { name: "Contact your administrator to check your staff access." })).toBeVisible();
  await expect(page.getByRole("button", { name: "Refresh reports" })).toHaveCount(0);
  await clickAdminNav(page, "Moderation");
  await expect(page.getByRole("heading", { name: /Review photos and videos/i })).toBeVisible();

  await clickAdminNav(page, "Verifications");
  await expect(page.getByRole("heading", { name: /Review verification requests/i })).toBeVisible();

  await clickAdminNav(page, "Audit contact sharing");
  await expect(page.getByRole("heading", { name: /Contact sharing and account activity/i })).toBeVisible();

  await page.getByRole("button", { name: "Sign out" }).first().click();
  await expect(page.getByRole("link", { name: /sign in/i }).first()).toBeVisible();

  await page.goto(`${adminBaseUrl}/moderation`);
  await expect(page.getByRole("heading", { name: "Sign in required" })).toBeVisible();
});

test("admin moderation page renders queue controls and stable states", async ({ page }) => {
  const adminUser = readAdminPortalUser();
  await page.setViewportSize({ width: 820, height: 900 });
  await loginAdminPortalByUi(page, adminUser);
  await clickAdminNav(page, "Moderation");

  await expect(page.getByRole("heading", { name: /Review photos and videos/i })).toBeVisible();
  await expect(page.getByTestId("moderation-status-filter")).toBeVisible();
  const processPendingButton = page.getByRole("button", { name: "Run automated checks" });
  await expect(processPendingButton).toBeVisible();
  await expect(processPendingButton).toBeEnabled();
  await expect(page.getByTestId("moderation-details-panel")).toBeHidden();

  await page.getByTestId("moderation-status-filter").selectOption("pending");
  await waitForAnyVisible(
    [
      page.getByRole("region", { name: /Moderation queue/i }).first(),
      page.getByText("No items found").first(),
      page.getByText("Loading queue...").first()
    ],
    10_000
  );
});

test("admin moderation status filter cycles through queue states safely", async ({ page }) => {
  const adminUser = readAdminPortalUser();
  await loginAdminPortalByUi(page, adminUser);
  await clickAdminNav(page, "Moderation");

  await expect(page.getByRole("heading", { name: /Review photos and videos/i })).toBeVisible();
  const statusFilter = page.getByTestId("moderation-status-filter");
  await expect(statusFilter).toBeVisible();

  for (const state of ["pending", "running", "approved", "rejected", "error"] as const) {
    await statusFilter.selectOption(state);
    await waitForAnyVisible(
      [
        page.getByRole("region", { name: /Moderation queue/i }).first(),
        page.getByText("No items found").first(),
        page.getByText("Loading queue...").first()
      ],
      10_000
    );
  }
});

test("TC-ADM-003-A supervisor cannot open moderation or read private verification evidence", async ({ page }) => {
  test.setTimeout(45_000);
  const unexpected: string[] = [];
  page.on("request", request => {
    const path = new URL(request.url()).pathname;
    if (/\/(ListModerationQueue|GetModerationDetails|oversight\/verifications)$/.test(path)) unexpected.push(path);
    if (/\/oversight\/safety(\/|$)/.test(path)) unexpected.push("safety");
  });
  await openSupervisorPortal(page);
  await expect(page.getByTestId("verification-queue-search")).toHaveCount(0);
  await expect(page.getByText("Private documents", { exact: true })).toHaveCount(0);
  await page.goto(adminBaseUrl + "/moderation");
  await expect(page.getByRole("heading", { name: "Contact your administrator to check your staff access." })).toBeVisible();
  await expect(page.getByTestId("moderation-details-panel")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Run automated checks" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Safety reports" })).toHaveCount(0);
  await page.goto(adminBaseUrl + "/safety");
  await expect(page.getByRole("heading", { name: "Contact your administrator to check your staff access." })).toBeVisible();
  await expect(page.getByRole("button", { name: "Refresh reports" })).toHaveCount(0);
  expect(unexpected).toEqual([]);
});

test("admin verifications page supports filter and refresh interactions", async ({ page }) => {
  const adminUser = readAdminPortalUser();
  await loginAdminPortalByUi(page, adminUser);
  await clickAdminNav(page, "Verifications");

  await expect(page.getByRole("heading", { name: /Review verification requests/i })).toBeVisible();

  const status = page.getByRole("group", { name: "Verification status", exact: true });
  const filters = ["Pending", "Under review", "Approved", "Rejected", "All statuses"];
  for (const filter of filters) {
    const button = status.getByRole("button", { name: filter, exact: true });
    await button.click();
    await expect(button).toHaveAttribute("aria-pressed", "true");
  }

  await waitForAnyVisible(
    [
      page.getByRole("heading", { name: "Verification queue" }),
      page.getByRole("region", { name: "Verification requests", exact: true }),
      page.getByText("No verification requests").first(),
      page.getByText("Loading verification requests...", { exact: true })
    ],
    10_000
  );
});

test("admin audit page shows empty state and handles lookup attempts", async ({ page }) => {
  const adminUser = readAdminPortalUser();
  await loginAdminPortalByUi(page, adminUser);
  await clickAdminNav(page, "Audit contact sharing");

  await expect(page.getByRole("heading", { name: /Contact sharing and account activity/i })).toBeVisible();
  await expect(page.getByText("Search member activity").first()).toBeVisible();

  await page.getByTestId("timeline-member-id").fill(`missing_member_${Date.now().toString(36)}`);
  await page.getByTestId("timeline-search").click();

  await waitForAnyVisible(
    [
      page.getByTestId("timeline-member-summary"),
      page.getByRole("main").getByRole("alert").first(),
      page.getByText("Search member activity").first()
    ],
    10_000
  );
});

test("signed-in member cannot access operations pages", async ({ browser }) => {
  const member = makeUser("seeker");
  const memberPage = await browser.newPage();
  const adminPage = await browser.newPage();

  try {
    await registerByUi(memberPage, member, webBaseUrl);
    await adminPage.goto(`${adminBaseUrl}/auth/login`);
    await adminPage.getByLabel("Username or email").fill(member.username);
    await adminPage.getByLabel("Password").fill(member.password);
    await adminPage.getByLabel("Authenticator code").fill("000000");
    await adminPage.getByRole("main").getByRole("button", { name: "Sign in" }).click();
    await expect(adminPage.getByRole("main").getByRole("alert")).toBeVisible();

    for (const route of ["/moderation", "/verifications", "/audit", "/safety"]) {
      await adminPage.goto(`${adminBaseUrl}${route}`);
      await expect(adminPage.getByRole("heading", { name: "Sign in required" })).toBeVisible();
    }
  } finally {
    await memberPage.close();
    await adminPage.close();
  }
});

const verificationOutcomes = [
  {
    decision: "approved",
    action: "Approve verification",
    notification: "Your profile is verified",
    memberStatus: "Approved"
  },
  {
    decision: "rejected",
    action: "Reject verification",
    notification: "Verification not approved",
    memberStatus: "Needs changes"
  }
] as const;

for (const outcome of verificationOutcomes) {
  test(`admin portal E2E verification lifecycle: ${outcome.decision} decision reaches the member TC-REL-004-A TC-VER-007-A`, async ({ browser }, testInfo) => {
    test.setTimeout(60_000);
    const member = makeUser("both");
    const adminUser = readAdminPortalUser();
    const shortId = Date.now().toString(36).slice(-4);
    const submissionNote = `Government ID submitted for admin portal E2E verification ${shortId}.`;
    const reviewNote = `Decision ${outcome.decision} by admin portal E2E ${shortId}`;

    const memberPage = await browser.newPage();
    const narrow = outcome.decision === "rejected";
    const adminPage = await browser.newPage(narrow ? { viewport: { width: 390, height: 844 } } : {});

    try {
      const memberSession = await registerByUi(memberPage, member, webBaseUrl);
      const memberUserId = memberSession.userId;

      await clickWebNav(memberPage, "Verify");
      await memberPage
        .getByLabel("Choose private verification document")
        .setInputFiles("tests/playwright/fixtures/verification-document.png");
      await memberPage.getByRole("button", { name: "Upload private document" }).click();
      await expect(memberPage.getByRole("checkbox", { name: /Latest upload/ })).toBeVisible();
      await memberPage.getByLabel("Notes for the reviewer (optional)").fill(submissionNote);
      await confirmVerificationPhoto(memberPage);
      const requestId = await submitGovernmentId(memberPage, memberUserId);
      await expect(
        memberPage.getByRole("status").filter({ hasText: "Request sent. Check this page for the review result." })
      ).toBeVisible();
      await expect(memberPage.getByText("Pending review").first()).toBeVisible();
      await memberPage.screenshot({ path: testInfo.outputPath("verification-submitted.png") });

      await assignVerificationByUi(browser, requestId);
      await loginAdminPortalByUi(adminPage, adminUser);
      await clickAdminNav(adminPage, "Verifications");
      await adminPage.getByRole("button", { name: /^All statuses$/i }).first().click();

      await adminPage.getByTestId("verification-queue-search").fill(memberUserId);
      await adminPage.getByTestId("verification-sort-order").selectOption("newest");
      const verificationRequest = adminPage.getByRole("region", { name: "Verification requests" })
        .getByRole("button").filter({ hasText: memberUserId });
      await expect(verificationRequest).toHaveCount(1);
      await verificationRequest.click();
      if (narrow) {
        const back = adminPage.getByRole("button", { name: "Back to queue", exact: true });
        await expect(verificationRequest).toBeHidden();
        await back.click();
        await expect(verificationRequest).toBeFocused();
        await verificationRequest.click();
      }
      const reviewPanel = adminPage.getByTestId("verification-review-panel");
      await expect(reviewPanel.getByText(memberUserId, { exact: true })).toBeVisible();
      await reviewPanel.getByRole("button", { name: "Preview document", exact: true }).click();
      await expect(reviewPanel.getByRole("img", { name: "Private verification document preview" }))
        .toHaveJSProperty("naturalWidth", 1);
      const refreshedPreview = adminPage.waitForResponse(response =>
        response.url().endsWith("/GetModerationDetails") && response.ok()
      );
      await reviewPanel.getByRole("button", { name: "Refresh preview", exact: true }).click();
      await refreshedPreview;
      await expect(reviewPanel.getByRole("img", { name: "Private verification document preview" }))
        .toHaveJSProperty("naturalWidth", 1);
      const decision = reviewPanel.getByRole("button", { name: outcome.action, exact: true });
      const feedback = reviewPanel.getByLabel("Decision notes");
      if (outcome.decision === "rejected") {
        await expect(decision).toBeDisabled();
        await feedback.fill("\u00a01234567\uFEFF ");
        await expect(decision).toBeDisabled();
        await feedback.fill(" Retry ID ");
        await expect(decision).toBeEnabled();
        await feedback.fill("x".repeat(1001));
        await expect(feedback).toHaveValue("x".repeat(1000));
        await expect(decision).toBeEnabled();
      }
      await feedback.fill(reviewNote);
      await decision.click();
      const dialog = adminPage.getByRole("dialog");
      await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
      await expect(dialog).toBeHidden();
      await expect(reviewPanel.getByLabel("Decision notes")).toHaveValue(reviewNote);
      await decision.click();
      const confirm = dialog.getByRole("button", { name: outcome.decision === "approved" ? "Confirm approval" : "Confirm rejection" });
      await adminPage.context().setOffline(true);
      try {
        await confirm.click();
        await expect(adminPage.getByText(/We couldn’t confirm your decision/)).toBeVisible();
        await expect(dialog).toHaveCount(0);
        await expect(reviewPanel.getByRole("img")).toHaveCount(0);
        await expect(verificationRequest).toHaveCount(0);
      } finally {
        await adminPage.context().setOffline(false);
      }
      await adminPage.getByRole("button", { name: "Refresh queue", exact: true }).click();
      await verificationRequest.click();
      await expect(reviewPanel.getByLabel("Decision notes")).toHaveValue("");
      await expect(decision).toBeDisabled();
      await reviewPanel.getByRole("button", { name: "Preview document", exact: true }).click();
      await expect(reviewPanel.getByRole("img", { name: "Private verification document preview" }))
        .toHaveJSProperty("naturalWidth", 1);
      await reviewPanel.getByLabel("Decision notes").fill(reviewNote);
      await decision.click();
      await confirm.click();
      await expect(adminPage.getByText(`Verification ${outcome.decision} successfully.`)).toBeVisible();
      await expect(reviewPanel.getByRole("heading", { name: "Recorded decision" })).toBeVisible();
      await adminPage.getByRole("button", { name: "Return to queue", exact: true }).click();
      await expect(adminPage.getByTestId("verification-queue-search")).toHaveValue(memberUserId);
      await expect(adminPage.getByTestId("verification-sort-order")).toHaveValue("newest");

      await signOutIfVisible(memberPage);
      await loginByUi(memberPage, member, webBaseUrl);

      await clickWebNav(memberPage, "Alerts");
      await expect(memberPage.getByText(outcome.notification, { exact: true })).toBeVisible({ timeout: 10_000 });

      await clickWebNav(memberPage, "Verify");
      await expect(memberPage.getByRole("heading", { name: `Current status ${outcome.memberStatus}` })).toBeVisible();
      await expect(memberPage.getByText(reviewNote).first()).toBeVisible();
      if (outcome.decision === "rejected") {
        const reuse = memberPage.getByRole("checkbox", { name: /^Photo 1 · .*Last request/ });
        const submit = memberPage.getByRole("button", { name: "Submit verification request" });
        await expect(reuse).not.toBeChecked();
        await expect(submit).toBeDisabled();
        await reuse.check();
        await expect(submit).toBeDisabled();
        await memberPage.getByRole("checkbox", { name: /I’ve reviewed these documents/ }).check();
        await expect(submit).toBeEnabled();
        await memberPage.getByRole("button", { name: "Refresh verification" }).click();
        await expect(reuse).not.toBeChecked();
        await expect(submit).toBeDisabled();
      }
    } finally {
      await memberPage.close();
      await adminPage.close();
    }
  });
}

async function openApprovedProfileMedia(page: Page, memberId: string): Promise<void> {
  const ownerInput = page.getByTestId("profile-public-owner-input");
  if (!(await ownerInput.isVisible())) {
    await page.getByText("Preview a member’s approved media", { exact: true }).click();
  }
  // Profile loading supplies the default member ID. Wait before replacing it.
  await expect(ownerInput).not.toHaveValue("");
  await ownerInput.fill(memberId);
  const galleryLoaded = page.waitForResponse(response =>
    response.url().endsWith("/ListProfileMedia") && response.ok()
  );
  const viewApproved = page.getByRole("button", { name: "View approved media", exact: true });
  await viewApproved.click();
  await galleryLoaded;
  await expect(viewApproved).toBeEnabled();
  await expect(ownerInput).toHaveValue(memberId);
}

// Private evidence always uses a silent synthetic clip. The disposable harness
// can supply the same MP4 when the encoders run inside an isolated container.
function silentReviewVideo() {
  if (process.env.ILLAMHELP_E2E_VIDEO_FIXTURE) return path.resolve(process.env.ILLAMHELP_E2E_VIDEO_FIXTURE);
  const buffer = execFileSync("ffmpeg", [
    "-nostdin", "-v", "error", "-f", "lavfi", "-i", "color=c=teal:s=160x96:r=15:d=2",
    "-an", "-threads", "1", "-c:v", "libx264", "-movflags", "frag_keyframe+empty_moov", "-f", "mp4", "pipe:1"
  ], { env: { PATH: process.env.PATH }, timeout: 10_000 });
  return { name: "synthetic-review.mp4", mimeType: "video/mp4", buffer };
}

async function confirmDecodedPlayback(page: Page, preview: Locator, decision: Locator) {
  const acknowledgement = page.getByRole("checkbox", { name: "I’ve reviewed this video.", exact: true });
  await expect(preview).toBeVisible();
  await expect.poll(() => preview.evaluate((video: HTMLVideoElement) => video.videoWidth)).toBeGreaterThan(0);
  await expect(acknowledgement).toBeDisabled();
  await expect(decision).toBeDisabled();
  await preview.evaluate(async (video: HTMLVideoElement) => {
    video.muted = true;
    await video.play();
  });
  await expect.poll(() => preview.evaluate((video: HTMLVideoElement) =>
    !video.error && !video.seeking && video.readyState >= video.HAVE_CURRENT_DATA && video.currentTime > 0
  )).toBe(true);
  await expect(acknowledgement).toBeEnabled();
  await expect(decision).toBeDisabled();
  await acknowledgement.check();
  await expect(decision).toBeEnabled();
  await acknowledgement.uncheck();
  await expect(decision).toBeDisabled();
  await acknowledgement.check();
  await expect(decision).toBeEnabled();
}

test("TC-VER-007-B assigned staff must play and confirm a private video before deciding", async ({ browser }) => {
  test.setTimeout(100_000);
  const member = await browser.newPage();
  const staff = await browser.newPage();
  try {
    const { userId } = await registerByUi(member, makeUser("both"), webBaseUrl);
    await clickWebNav(member, "Verify");
    await member.getByLabel("Choose private verification document").setInputFiles(silentReviewVideo());
    await member.getByRole("button", { name: "Upload private document" }).click();
    await member.getByRole("checkbox", { name: /^Video 1 · .*Latest upload/ }).check();
    await member.getByRole("checkbox", { name: /I’ve reviewed these documents/ }).check();
    const request = await submitGovernmentId(member, userId);

    await openVerificationQueue(staff);
    const search = staff.getByTestId("verification-queue-search");
    const row = staff.getByTestId(`verification-review-${request}`);
    const [unassigned] = await Promise.all([
      staff.waitForResponse(r => r.request().method() === "GET" && new URL(r.url()).searchParams.get("query") === request),
      search.fill(request)
    ]);
    expect(unassigned.status()).toBe(200);
    expect(await unassigned.json()).toMatchObject({ items: [], total: 0 });
    await expect(row).toHaveCount(0);
    await assignVerificationByUi(browser, request);
    await staff.getByRole("button", { name: "Refresh queue", exact: true }).click();
    await row.click();
    const review = staff.getByTestId("verification-review-panel");
    const video = review.locator("video");
    const open = review.getByRole("button", { name: "Preview document", exact: true });
    await open.click();
    await expect(async () => {
      if (await review.getByText(/no safe preview/i).isVisible()) await open.click();
      await expect(video).toBeVisible({ timeout: 1_500 });
    }).toPass({ timeout: 45_000, intervals: [500, 1_000, 2_000] });
    const approve = review.getByRole("button", { name: "Approve verification", exact: true });
    await confirmDecodedPlayback(staff, video, approve);
    await review.getByRole("button", { name: "Refresh preview", exact: true }).click();
    await confirmDecodedPlayback(staff, video, approve);
    await approve.click();
    await staff.getByRole("dialog").getByRole("button", { name: "Confirm approval" }).click();
    await expect(staff.getByText("Verification approved successfully.", { exact: true })).toBeVisible();
    await expect(review.locator("video")).toHaveCount(0);
    await member.getByRole("button", { name: "Refresh verification" }).click();
    await expect(member.getByText("Approved", { exact: true })).toBeVisible();
  } finally {
    await Promise.all([member.close(), staff.close()]);
  }
});

for (const [media, decision] of [["profile", "approved"], ["job", "approved"], ["profile", "rejected"], ["job", "rejected"]] as const) {
  const approved = decision === "approved";
  const scenario = approved ? `admin approves a ${media} video and a member can play it`
    : `TC-MOD-011-A admin rejects a ${media} video and keeps it out of the approved gallery`;
  test(scenario, async ({ browser }) => {
    const speechFixture = !approved && media === "profile" ? process.env.PW_VIDEO_SPEECH_FIXTURE : undefined;
    const verifyVisual = !approved && media === "profile" && process.env.PW_MEDIA_VISUAL === "true";
    test.setTimeout(speechFixture || verifyVisual ? 120_000 : 90_000);
    const member = makeUser(media === "profile" ? "provider" : "both");
    const adminUser = readAdminPortalUser();
    const memberPage = await browser.newPage();
    const adminPage = await browser.newPage();
    const viewerPage = speechFixture ? await browser.newPage() : undefined;

    try {
      await registerByUi(memberPage, member, webBaseUrl);
      await clickWebNav(memberPage, "Profile");
      const memberIdText = await memberPage.getByTestId("profile-user-id").innerText();
      const memberId = parseMemberId(memberIdText, `${media} video owner`);

      if (media === "job") {
        const jobTitle = `Video review for ${member.firstName} ${member.lastName}`;
        await clickWebNav(memberPage, "Discover");
        await memberPage.getByRole("link", { name: "Posted by me", exact: true }).click();
        await memberPage.getByLabel("Category").fill("plumber");
        await memberPage.getByLabel("Location").fill("Kakkanad, Kochi");
        await memberPage.getByLabel("Title").fill(jobTitle);
        await memberPage.getByLabel("Description").fill("Replace the kitchen sink tap.");
        await memberPage.getByRole("button", { name: "Post job", exact: true }).click();
        const job = memberPage.locator("article").filter({ hasText: jobTitle });
        await job.getByRole("button", { name: "Manage job" }).click();
      }

      // The multi-audio profile fixture cannot produce a review copy with full audio coverage.
      await memberPage.getByLabel(media === "job" ? "Choose job photos or videos" : "Choose photos or videos").setInputFiles(
        speechFixture ?? (media === "profile" && approved
          ? silentReviewVideo() : path.resolve("tests/playwright/fixtures", "sample-video-640x360.mp4"))
      );
      await memberPage.getByRole("button", { name: "Upload for review", exact: true }).click();
      if (media === "profile") {
        await expect(memberPage.getByTestId("profile-media-upload-pending")).toContainText("Video");
        await expect(memberPage.getByText(/uploaded for review/i).first()).toBeVisible();
      } else {
        await expect(memberPage.getByRole("status").filter({ hasText: "1 job file uploaded for review." })).toBeVisible();
        const pending = memberPage.getByTestId("job-media-upload-pending");
        await expect(pending).toContainText("Video");
        await memberPage.reload();
        await expect(pending).toContainText("Video");
      }

      await loginAdminPortalByUi(adminPage, adminUser);
      await clickAdminNav(adminPage, "Moderation");
      await adminPage.getByTestId("moderation-queue-search").fill(member.username);
      await adminPage.getByRole("button", { name: "Run automated checks" }).click();

      const queue = adminPage.getByRole("region", { name: "Moderation queue" });
      const reviewItem = queue.getByRole("button").filter({
        hasText: new RegExp(`${member.firstName} ${member.lastName}.*human review pending`, "i")
      });
      // The scheduled worker can finish a claimed upload after the manual check returns.
      await expect(async () => {
        if (!(await reviewItem.isVisible())) {
          await adminPage.getByRole("button", { name: "Refresh queue", exact: true }).click({ timeout: 3000 });
        }
        await expect(reviewItem).toBeVisible({ timeout: 1500 });
      }).toPass({ timeout: verifyVisual ? 75_000 : 12_000, intervals: [500, 1000] });
      await reviewItem.click();
      await expect(adminPage.getByRole("heading", { name: "Screening results" })).toBeVisible();
      if (verifyVisual) {
        const evidence = adminPage.getByRole("region", { name: "Screening results" });
        await expect(evidence.getByText("Video visual check", { exact: true })).toBeVisible();
        await expect(evidence.getByText(/^Visual detector \u2068Falconsai · [a-f0-9]{7}\u2069$/)).toBeVisible();
        await expect(evidence.getByText(/^Frames checked for explicit imagery [1-4]$/)).toBeVisible();
      }
      if (speechFixture) {
        const evidence = adminPage.getByRole("region", { name: "Screening results" });
        await expect(evidence.getByText("No malware detected", { exact: true })).toBeVisible();
        await expect(evidence.getByText("Possible spoken contact details", { exact: true })).toBeVisible();
        await expect(evidence.getByText(/^Listen near \u2068\d{1,2}\.\d{2}\u2069s$/)).toBeVisible();
        await expect(evidence.getByText("Speech detector \u2068whisper.cpp\u2069", { exact: true })).toBeVisible();
        await expect(evidence).not.toContainText(/call me at|987[\s.-]*654[\s.-]*3210/i);
      }
      if (viewerPage) {
        await registerByUi(viewerPage, makeUser("both"), webBaseUrl);
        await clickWebNav(viewerPage, "Profile");
        await openApprovedProfileMedia(viewerPage, memberId);
        await expect(viewerPage.getByText("Connect with this member to see their approved photos and videos.")).toBeVisible();
      }
      const preview = adminPage.getByTestId("moderation-preview-video");
      await expect(preview).toHaveCount(0);
      await adminPage.getByRole("button", { name: "Preview upload", exact: true }).click();
      const reject = adminPage.getByRole("button", { name: "Reject upload", exact: true });
      await expect(reject).toBeDisabled();
      if (!approved) await adminPage.getByLabel("Rejection reason").selectOption("policy_unrelated_media");
      await confirmDecodedPlayback(adminPage, preview, approved ? adminPage.getByTestId("moderation-approve") : reject);
      if (!approved) {
        await adminPage.getByLabel("Moderator notes").fill("The video does not show the service.");
        await reject.click();
        await adminPage.getByRole("dialog").getByRole("button", { name: "Cancel", exact: true }).click();
        await expect(adminPage.getByLabel("Moderator notes")).toHaveValue("The video does not show the service.");
      }
      await adminPage.getByRole("button", { name: approved ? "Approve upload" : "Reject upload", exact: true }).click();
      await adminPage.getByRole("dialog").getByRole("button", { name: approved ? "Confirm approval" : "Confirm rejection", exact: true }).click();
      await expect(adminPage.getByText(`Media ${decision}.`, { exact: true })).toBeVisible();
      await adminPage.getByRole("button", { name: "Return to queue", exact: true }).click();
      await expect(adminPage.getByTestId("moderation-queue-search")).toHaveValue(member.username);
      await expect(adminPage.getByTestId("moderation-status-filter")).toHaveValue("pending");
      await expect(reviewItem).toHaveCount(0);

      await clickAdminNav(adminPage, "Audit");
      await adminPage.getByLabel("Member ID").fill(memberId);
      await adminPage.getByRole("button", { name: "Search", exact: true }).click();
      await expect(adminPage.getByRole("table", { name: "Recorded account actions" })
        .getByRole("cell", { name: "media_human_review_decided" })).toBeVisible();

      if (media === "profile") {
        await openApprovedProfileMedia(memberPage, memberId);
      } else {
        await memberPage.getByRole("button", { name: "Refresh job media" }).click();
        await expect(memberPage.getByTestId("job-media-upload-pending")).toHaveCount(0);
      }
      if (!approved) {
        const emptyGallery = media === "profile" ? "profile-public-media-grid-empty" : "job-detail-media-grid-empty";
        await expect(memberPage.getByTestId(emptyGallery)).toBeVisible();
        if (viewerPage) {
          await openApprovedProfileMedia(viewerPage, memberId);
          await expect(viewerPage.getByText("Connect with this member to see their approved photos and videos.")).toBeVisible();
        }
        await memberPage.reload();
        const rejected = memberPage.getByTestId(`${media}-media-upload-rejected`);
        const advice = "This video is unrelated to the work. Choose a video that shows the work.";
        const privateNote = "The video does not show the service.";
        const originalViewport = memberPage.viewportSize();
        for (const width of [1440, 1024, 768, 390, 320]) {
          await memberPage.setViewportSize({ width, height: 900 });
          await expect(rejected).toContainText("Video was not approved");
          await expect(rejected.getByText(advice, { exact: true })).toBeVisible();
          await expect(rejected).not.toContainText(privateNote);
          await expect(rejected.getByRole("button", { name: "Request review" })).toHaveCount(0);
          expect(await rejected.evaluate((element) => element.scrollWidth)).toBeLessThanOrEqual(
            await rejected.evaluate((element) => element.clientWidth) + 1
          );
        }
        if (originalViewport) await memberPage.setViewportSize(originalViewport);
        const mobileNavigation = memberPage.getByRole("button", { name: "Open navigation" });
        if (await mobileNavigation.isVisible()) await mobileNavigation.click();
        await clickWebNav(memberPage, "Alerts");
        const notice = memberPage.getByRole("article").filter({
          has: memberPage.getByRole("heading", { name: "Media rejected", exact: true })
        });
        await expect(notice).toHaveCount(1);
        await expect(notice.getByText(advice, { exact: true })).toBeVisible();
        await expect(notice).not.toContainText(privateNote);
        return;
      }
      const gallery = memberPage.getByTestId(media === "profile" ? "profile-public-media-grid" : "job-detail-media-grid");
      await gallery.getByRole("button", { name: `Open full size: ${media} video` }).click();
      const video = memberPage.getByRole("dialog", { name: "Video viewer" }).getByLabel(`Approved ${media} video`);
      await expect.poll(() => video.evaluate((element: HTMLVideoElement) => element.currentTime)).toBeGreaterThan(0);
    } finally {
      await memberPage.close();
      await adminPage.close();
      await viewerPage?.close();
    }
  });
}


test("member requests review of an automatically rejected photo", async ({ browser }) => {
  test.skip(process.env.PW_MEDIA_APPEAL !== "true", "Requires a locally configured ClamAV scanner");
  test.setTimeout(60_000);
  const member = makeUser("provider");
  const memberPage = await browser.newPage();
  const adminPage = await browser.newPage();
  try {
    await registerByUi(memberPage, member, webBaseUrl);
    await clickWebNav(memberPage, "Profile");
    await memberPage.getByLabel("Choose photos or videos").setInputFiles({
      name: "format-check.jpg",
      mimeType: "image/jpeg",
      buffer: await readFile(path.resolve("tests/playwright/fixtures/service-proof-sink.png"))
    });
    await memberPage.getByRole("button", { name: "Upload for review", exact: true }).click();
    await expect(memberPage.getByText(/uploaded for review/i).first()).toBeVisible();

    const rejected = memberPage.getByTestId("profile-media-upload-rejected");
    await expect(async () => {
      await memberPage.reload();
      await expect(rejected.getByRole("button", { name: "Request review" })).toBeVisible({ timeout: 1500 });
    }).toPass({ timeout: 25_000, intervals: [1000, 2000] });
    await memberPage.setViewportSize({ width: 390, height: 844 });
    await rejected.getByRole("button", { name: "Request review" }).click();
    await expect(memberPage.getByText("Review requested. Your upload stays hidden while we review it.")).toBeVisible();
    await expect(memberPage.getByTestId("profile-media-upload-pending")).toContainText("Review requested");

    await loginAdminPortalByUi(adminPage, readAdminPortalUser());
    await clickAdminNav(adminPage, "Moderation");
    await adminPage.getByTestId("moderation-queue-search").fill(member.username);
    await adminPage.getByRole("region", { name: "Moderation queue" }).getByRole("button")
      .filter({ hasText: "Appeal pending" }).click();
    await expect(adminPage.getByRole("heading", { name: "Decide owner appeal" })).toBeVisible();
    await expect(adminPage.getByRole("heading", { name: "Screening results" })).toBeVisible();
    await expect(adminPage.getByText("File format mismatch", { exact: true }).first()).toBeVisible();
  } finally {
    await memberPage.close();
    await adminPage.close();
  }
});

// Optional read-only exercise of the disposable staff backlog. The test never
// seeds data, posts decisions, or replaces a network response.
if (process.env.PW_STAFF_REVIEW_FIXTURE === "true") {
  const fixtureId = (group: number, index: number) =>
    `f0000${group}-0000-4000-8000-${String(index).padStart(12, "0")}`;

  test.describe("staff review fixture", () => {
    // A TOTP is single-use. Keep the real staff session across read-only
    // viewport checks so another login cannot replay the same code.
    let page: Page;
    test.beforeAll(async ({ browser }) => {
      page = await browser.newPage();
      await loginAdminPortalByUi(page, readAdminPortalUser());
    });
    test.afterAll(async () => { await page?.close(); });

    for (const width of [1366, 390]) {
      for (const colorScheme of ["light", "dark"] as const) {
        const variant = " staff backlog at " + width + "px in " + colorScheme + " mode";
        const capture = async (name: string) => {
          if (process.env.PW_CAPTURE_DISPLAY === "true") {
            await page.screenshot({ path: test.info().outputPath(name + ".png"), fullPage: false });
          }
        };
        const fits = async () => expect(await page.evaluate(() =>
          document.documentElement.scrollWidth - document.documentElement.clientWidth
        )).toBeLessThanOrEqual(1);

        const start = async () => {
          test.setTimeout(90_000);
          await page.setViewportSize({ width, height: 844 });
          await page.emulateMedia({ colorScheme, reducedMotion: "no-preference" });
          await gotoAdminHome(page);
          await expect(page.locator("html")).toHaveAttribute("data-theme", colorScheme);
        };

        test(`TC-SCR-041-A dashboard recovery TC-UXQ-004-A TC-UXQ-008-A${variant}`, async () => {
          await start();
          const dashboard = page.getByTestId("dashboard-pending-list");
          const main = page.getByRole("main");
          const queueLink = main.locator('a[href="/moderation"]');
          const checkQueueAction = async () => {
            await expect(queueLink).toHaveCount(1);
            await expect(queueLink).toHaveAccessibleName("Open moderation queue");
            await expect(queueLink).toBeVisible();
          };
          const totals = main.getByText(/^\d+(?:Total items|Pending|Approved|Rejected)$/);
          const counts = ["108Total items", "106Pending", "1Approved", "1Rejected"];
          const ids = dashboard.getByText(/^Media ID:/).locator("bdi");
          const filter = dashboard.getByRole("searchbox", { name: "Filter the 5 oldest uploads" });
          const checkSummary = async () => {
            await expect(totals).toHaveText(counts);
            await checkQueueAction();
            await expect(main.getByRole("alert")).toHaveCount(0);
            await expect(main.getByRole("button", { name: "Retry dashboard" })).toHaveCount(0);
            await expect(main.getByText(/^Media ID:/)).toHaveCount(5);
            await expect(filter).toHaveValue("");
            await expect(page.getByText("106 items need a human decision.", { exact: true })).toBeVisible();
            await expect(dashboard.getByRole("listitem").first()).toContainText("\u2068Photo\u2069 · \u2068profile\u2069");
            await expect(dashboard.getByText(/^Media ID:/)).toHaveText(
              [1, 2, 3, 4, 5].map(index => `Media ID: ${fixtureId(200, index)}`)
            );
          };
          const checkCountLayout = async () => {
            const numbers = totals.getByText(/^\d+$/);
            await expect(numbers).toHaveCount(4);
            await page.evaluate(() => document.fonts.ready.then(() => undefined));
            expect(await numbers.evaluateAll(nodes => nodes.filter(node =>
              node.scrollHeight > node.clientHeight + 1 || node.scrollWidth > node.clientWidth + 1
            ).map(node => node.textContent))).toEqual([]);
          };
          await checkSummary();
          await fits();
          await checkCountLayout();
          await capture("dashboard");
          if (width === 390) {
            await page.setViewportSize({ width: 320, height: 844 });
            await checkQueueAction();
            await checkCountLayout();
            await fits();
            await page.setViewportSize({ width, height: 844 });
          }

          if (width >= 1024) {
            const pending = page.getByRole("heading", { name: "Pending review queue" });
            const lookup = page.getByRole("heading", { name: "Search contact sharing and account activity" });
            for (const boundary of [719, 720, 1440]) {
              await page.setViewportSize({ width: boundary, height: 844 });
              await fits();
              const left = await pending.evaluate(el => el.getBoundingClientRect().left);
              const right = await lookup.evaluate(el => el.getBoundingClientRect().left);
              if (boundary < 720) expect(left).toBeCloseTo(right, 0);
              else expect(left).toBeLessThan(right);
            }
            const sidebar = page.getByRole("navigation", { name: "Admin navigation" });
            const sidebarWidth = await sidebar.evaluate(el => el.getBoundingClientRect().width);
            expect(sidebarWidth).toBeGreaterThanOrEqual(240);
            expect(sidebarWidth).toBeLessThanOrEqual(260);
            await page.setViewportSize({ width, height: 844 });
          }

          await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
          await filter.fill("JOB");
          await expect(dashboard.getByText("2 of 5 shown")).toBeVisible();
          await expect(dashboard.getByText(/^Media ID:/)).toHaveText(
            [2, 4].map(index => `Media ID: ${fixtureId(200, index)}`)
          );
          const firstMatch = dashboard.getByRole("listitem").first();
          await firstMatch.hover();
          await expect(firstMatch).toHaveCSS("transform", "none");
          await capture("pending-filter");
          // The sixth item exists in the full queue but is outside the five-row preview.
          await filter.fill(fixtureId(200, 6));
          await expect(dashboard.getByText("0 of 5 shown")).toBeVisible();
          await expect(dashboard.getByText(/No matches/)).toBeVisible();
          await expect(dashboard.getByRole("listitem")).toHaveCount(0);
          await expect(totals).toHaveText(counts);
          await fits();
          await dashboard.getByRole("button", { name: "Clear filter" }).press("Enter");
          await expect(filter).toBeFocused();
          await checkSummary();

          // Return to the cached page offline. The queue must not look empty.
          await queueLink.click();
          const uploads = page.getByRole("region", { name: "Moderation queue" });
          await expect(uploads).toBeVisible();
          await page.context().setOffline(true);
          try {
            await page.goBack();
            await expect(page.getByRole("button", { name: "Retry dashboard" })).toBeVisible();
            await expect(main.getByRole("alert")).toHaveText("Couldn’t load upload counts or pending reviews. Retry the dashboard.");
            await expect(totals).toHaveCount(0);
            await expect(main.getByTestId("dashboard-pending-count")).toHaveCount(0);
            await expect(dashboard).toHaveCount(0);
            await expect(main.getByText(/^Media ID:/)).toHaveCount(0);
            await expect(filter).toHaveCount(0);
            await expect(main.getByText("No pending media reviews")).toHaveCount(0);
            await checkQueueAction();
            await fits();
          } finally {
            await page.context().setOffline(false);
          }
          await page.getByRole("button", { name: "Retry dashboard" }).click();
          await checkSummary();
          await page.reload();
          await checkSummary();

          for (const [label, destination] of [
            ["Open moderation queue", "/moderation"], ["Review verification requests", "/verifications"],
            ["Search member activity", "/audit"]
          ]) {
            await page.getByRole("link", { name: label, exact: true }).click();
            await expect(page).toHaveURL(adminBaseUrl + destination);
            await gotoAdminHome(page);
            await checkSummary();
          }
          await expect(ids).toHaveText([1, 2, 3, 4, 5].map(index => fixtureId(200, index)));
          const firstIds = await ids.allTextContents();
          await queueLink.click();
          for (const [index, id] of firstIds.entries()) {
            await expect(uploads.getByRole("button").nth(index)).toHaveAttribute("data-testid",
              `moderation-review-${id}`);
          }
        });

        test(`TC-SCR-042-A protected media${variant}`, async () => {
          await start();
          await page.getByRole("main").getByRole("link", { name: "Open moderation queue" }).click();
          await expect(page).toHaveURL(adminBaseUrl + "/moderation");
          const uploads = page.getByRole("region", { name: "Moderation queue" });
          const closeCompact = async () => {
            if (width < 1024) await page.getByRole("button", { name: "Back to queue", exact: true }).click();
          };
          const search = page.getByTestId("moderation-queue-search");
          const count = page.getByTestId("moderation-queue-count");
          const row = (index: number) => page.getByTestId(`moderation-review-${fixtureId(200, index)}`);
          await search.fill("staffqa001");
          await search.fill("staffqa002");
          await search.fill("staffqa");
          await expect(count).toHaveText("Showing 100 of 106 uploads");
          await expect(row(1)).toBeVisible();
          await expect(row(1)).toContainText("Media ID: \u2068f0000200...0001\u2069");
          await expect(row(1)).toContainText("\u2068Profile media\u2069 · \u2068Photo\u2069");
          await expect(row(1)).toContainText("Human review pending");
          await expect(row(106)).toHaveCount(0);
          await page.getByRole("button", { name: "Load more uploads" }).click();
          await expect(count).toHaveText("Showing 106 of 106 uploads");
          await expect(uploads.getByRole("button")).toHaveCount(106);
          await expect(row(106)).toBeVisible();
          await page.getByTestId("moderation-purpose-filter").selectOption("profile");
          await expect(count).toHaveText("Showing 53 of 53 uploads");
          await expect(row(106)).toHaveCount(0);
          await page.getByTestId("moderation-purpose-filter").selectOption("");
          await page.getByTestId("moderation-sort-order").selectOption("newest");
          await expect(uploads.getByRole("button").first()).toHaveText(/Staff QA 106/);
          await fits();
          await capture("uploads");

          await row(105).click();
          await expect(page.getByTestId("moderation-media-preview")).toContainText("No safe preview");
          await expect(page.getByTestId("moderation-approve")).toBeDisabled();
          await expect(page.getByTestId("moderation-reject")).toBeDisabled();
          await expect(page.getByTestId("moderation-media-preview").locator("img,video")).toHaveCount(0);
          await closeCompact();
          await row(106).click();
          await expect(page.getByTestId("moderation-approve")).toBeDisabled();
          await page.getByRole("button", { name: "Preview upload", exact: true }).click();
          await expect(page.getByTestId("moderation-approve")).toBeEnabled();
          await expect(page.getByTestId("moderation-reject")).toBeDisabled();
          await capture("review");
          await page.getByTestId("moderation-reason-code").selectOption("policy_private_information");
          await page.getByTestId("moderation-reject").click();
          const dialog = page.getByRole("dialog");
          await expect(dialog).toContainText("Private information");
          await dialog.getByRole("button", { name: "Cancel" }).click();
          await fits();
          await closeCompact();
          await search.fill("staffqa001");
          await expect(count).toHaveText("Showing 1 of 1 upload");
          await expect(page.getByTestId("moderation-media-preview")).toHaveCount(0);
          for (const state of ["running", "approved", "rejected", "error", "pending"]) {
            await page.getByTestId("moderation-status-filter").selectOption(state);
            await expect(count).toHaveText(state === "pending" ? "Showing 1 of 1 upload" : "Showing 0 of 0 uploads");
          }
        });

        test(`TC-SCR-044-A verification search and previews${variant}`, async () => {
          await start();
          await checkVerificationScope(page, width, capture);
        });

        test(`TC-SCR-047-A audit history and member isolation TC-UXQ-004-A${variant}`, async () => {
          await start();
          await checkAuditScope(page, width, capture);
          await fits();
        });
      }
    }
  });
}
