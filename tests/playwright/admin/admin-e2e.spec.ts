import { staffCode } from "../../../scripts/e2e-staff-otp.cjs";
import { expect, Locator, Page, test } from "@playwright/test";
import path from "node:path";
import { readFile } from "node:fs/promises";

import { openSignedOutMemberHome, E2eUser, makeUser, parseMemberId } from "../utils/flow-helpers";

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

function isAuthRateLimitedError(error: unknown): boolean {
  const message = error instanceof Error ? error.message.toLowerCase() : String(error).toLowerCase();
  return message.includes("http 429") || message.includes("too many authentication attempts");
}

async function waitForAuthRateLimitBackoff(page: Page, attempt: number): Promise<void> {
  const waitMs = Math.min(20_000, 2_500 * attempt);
  await page.waitForTimeout(waitMs);
}

async function waitForAuthResponse(
  page: Page,
  path: string,
  method: string
): Promise<import("@playwright/test").Response | null> {
  try {
    return await page.waitForResponse(
      (response) =>
        response.url().includes(path) && response.request().method() === method,
      { timeout: 8_000 }
    );
  } catch {
    return null;
  }
}

async function poll<T>(action: () => Promise<T | undefined>, timeoutMs = 10_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = await action();
    if (value !== undefined) {
      return value;
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error("Timed out while polling data.");
}

type AuthSession = {
  userId: string;
  accessToken: string;
};

async function assertAuthResponse(
  responsePromise: Promise<import("@playwright/test").Response | null>,
  action: "register" | "login"
): Promise<AuthSession> {
  const response = await responsePromise;
  if (!response) {
    throw new Error(`Auth ${action} request was not fired from UI.`);
  }
  if (response.ok()) {
    return (await response.json()) as AuthSession;
  }

  let payloadText = "";
  try {
    const payload = (await response.json()) as { message?: string | string[]; error?: string };
    if (Array.isArray(payload.message)) {
      payloadText = payload.message.join(", ");
    } else if (typeof payload.message === "string") {
      payloadText = payload.message;
    } else if (typeof payload.error === "string") {
      payloadText = payload.error;
    }
  } catch {
    payloadText = await response.text();
  }

  throw new Error(
    `Auth ${action} failed with HTTP ${response.status()}: ${payloadText || "unknown error"}`
  );
}

async function gotoWebHome(page: Page): Promise<void> {
  await page.goto(webBaseUrl);
  await expect(page.getByRole("link", { name: /IllamHelp/i }).first()).toBeVisible();
}

async function gotoAdminHome(page: Page): Promise<void> {
  await page.goto(adminBaseUrl, { waitUntil: "domcontentloaded" });
}

async function signOutIfVisible(page: Page): Promise<void> {
  const signOut = page.getByRole("button", { name: "Sign out" }).first();
  if (await signOut.isVisible()) {
    await signOut.click();
  }
}

async function resetWebBrowserSession(page: Page): Promise<void> {
  await openSignedOutMemberHome(page, webBaseUrl);
}
async function openWebAuthEntry(page: Page, mode: "register" | "login"): Promise<void> {
  await gotoWebHome(page);
  const analyticsChoice = page.getByRole("complementary", { name: "Analytics privacy choice" });
  if (await analyticsChoice.isVisible()) {
    await analyticsChoice.getByRole("button", { name: "Decline analytics" }).click();
  }
  if (mode === "register") {
    await page.getByRole("main").getByRole("link", { name: "Create account", exact: true }).first().click();
    await expect(page.getByLabel("First name")).toBeVisible();
    return;
  }

  await page.getByRole("main").getByRole("link", { name: "Sign in", exact: true }).first().click();
  await expect(page.getByLabel("Username or email")).toBeVisible();
}

async function registerWebUser(page: Page, user: E2eUser): Promise<AuthSession> {
  for (let attempt = 1; attempt <= 8; attempt += 1) {
    await resetWebBrowserSession(page);
    await openWebAuthEntry(page, "register");

    await page.getByLabel("First name").fill(user.firstName);
    await page.getByLabel("Last name").fill(user.lastName);
    await page.getByLabel("Email").fill(user.email);
    await page.getByLabel("Member ID").fill(user.username);
    await page.getByLabel("Phone (optional)").fill("+919876543210");
    await page.getByLabel("Password").fill(user.password);
    await page.getByLabel(/I agree to the current Terms and Conditions and Privacy Policy/i).check();

    const responsePromise = waitForAuthResponse(page, "/auth/register", "POST");
    await page.locator("form button[type='submit']").first().click();

    try {
      const session = await assertAuthResponse(responsePromise, "register");
      await expect(page).toHaveURL(/\/jobs\/discover$/);
      return session;
    } catch (error) {
      if (attempt < 8 && isAuthRateLimitedError(error)) {
        await waitForAuthRateLimitBackoff(page, attempt);
        continue;
      }
      throw error;
    }
  }

  throw new Error("Register flow did not complete.");
}

async function loginWebUser(page: Page, user: E2eUser): Promise<AuthSession> {
  for (let attempt = 1; attempt <= 8; attempt += 1) {
    await resetWebBrowserSession(page);
    await openWebAuthEntry(page, "login");

    await page.getByLabel("Username or email").fill(user.username);
    await page.getByLabel("Password").fill(user.password);

    const responsePromise = waitForAuthResponse(page, "/auth/login", "POST");
    await page.locator("form button[type='submit']").first().click();

    try {
      const session = await assertAuthResponse(responsePromise, "login");
      await expect(page).toHaveURL(/\/jobs\/discover$/);
      return session;
    } catch (error) {
      if (attempt < 8 && isAuthRateLimitedError(error)) {
        await waitForAuthRateLimitBackoff(page, attempt);
        continue;
      }
      throw error;
    }
  }

  throw new Error("Login flow did not complete.");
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
  await userInput.fill(user.username);
  await page.getByLabel("Password").fill(user.password);
  await page.getByLabel("Authenticator code").fill(staffCode());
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

test("admin portal auth guard blocks protected pages when signed out", async ({ page }) => {
  await gotoAdminHome(page);

  for (const route of ["/moderation", "/verifications", "/audit"]) {
    await page.goto(`${adminBaseUrl}${route}`);
    await expect(page.getByRole("heading", { name: "Sign in required" })).toBeVisible();
    await expect(page.getByRole("link", { name: /sign in/i }).first()).toBeVisible();
  }
});

test("admin portal login shows error for invalid credentials", async ({ page }) => {
  await page.goto(`${adminBaseUrl}/auth/login`);
  await page.getByLabel("Username or email").fill(`invalid_admin_${Date.now().toString(36)}`);
  await page.getByLabel("Password").fill("wrong-password");
  await page.getByLabel("Authenticator code").fill("000000");
  await page.getByRole("main").getByRole("button", { name: "Sign in" }).click();

  const errorBanner = page.getByRole("main").getByRole("alert").filter({
    hasText: /check your username or email and password/i
  });
  await expect(errorBanner).toBeVisible({ timeout: 10_000 });
  await expect(errorBanner).toContainText(
    /check your username or email and password/i
  );
});

test("admin portal login, navigation, and sign out flow works", async ({ page }) => {
  const adminUser = readAdminPortalUser();
  await loginAdminPortalByUi(page, adminUser);

  await expect(page.getByRole("heading", { name: /Review work/i })).toBeVisible();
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

test("admin verifications page supports filter and refresh interactions", async ({ page }) => {
  const adminUser = readAdminPortalUser();
  await loginAdminPortalByUi(page, adminUser);
  await clickAdminNav(page, "Verifications");

  await expect(page.getByRole("heading", { name: /Review verification requests/i })).toBeVisible();

  const filters = ["Pending", "Under review", "Approved", "Rejected", "All statuses"];
  for (const filter of filters) {
    await page.getByRole("button", { name: new RegExp(filter, "i") }).first().click();
  }

  await waitForAnyVisible(
    [
      page.getByRole("heading", { name: "Verification queue" }),
      page.getByRole("table").first(),
      page.getByText("No verification requests").first(),
      page.getByText("Loading...").first()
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
    await registerWebUser(memberPage, member);
    await adminPage.goto(`${adminBaseUrl}/auth/login`);
    await adminPage.getByLabel("Username or email").fill(member.username);
    await adminPage.getByLabel("Password").fill(member.password);
    await adminPage.getByLabel("Authenticator code").fill("000000");
    await adminPage.getByRole("main").getByRole("button", { name: "Sign in" }).click();
    await expect(adminPage.getByRole("alert")).toBeVisible();

    for (const route of ["/moderation", "/verifications", "/audit"]) {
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
  test(`admin portal E2E verification lifecycle: ${outcome.decision} decision reaches the member`, async ({ browser }, testInfo) => {
    test.setTimeout(30_000);
    const member = makeUser("both");
    const adminUser = readAdminPortalUser();
    const shortId = Date.now().toString(36).slice(-4);
    const submissionNote = `Government ID submitted for admin portal E2E verification ${shortId}.`;
    const reviewNote = `Decision ${outcome.decision} by admin portal E2E ${shortId}`;

    const memberPage = await browser.newPage();
    const narrow = outcome.decision === "rejected";
    const adminPage = await browser.newPage(narrow ? { viewport: { width: 390, height: 844 } } : {});

    try {
      const memberSession = await registerWebUser(memberPage, member);
      const memberUserId = memberSession.userId;

      await clickWebNav(memberPage, "Verify");
      await memberPage
        .getByLabel("Choose private verification document")
        .setInputFiles("tests/playwright/fixtures/verification-document.png");
      await memberPage.getByRole("button", { name: "Upload private document" }).click();
      await expect(memberPage.getByText("1 private document ready to submit.")).toBeVisible();
      await memberPage.getByLabel("Notes for the reviewer (optional)").fill(submissionNote);
      await memberPage.getByRole("button", { name: "Submit verification request" }).click();
      await expect(
        memberPage.getByRole("status").filter({ hasText: "Request sent. Check this page for the review result." })
      ).toBeVisible();
      await expect(memberPage.getByText("Pending review").first()).toBeVisible();
      await memberPage.screenshot({ path: testInfo.outputPath("verification-submitted.png") });

      await loginAdminPortalByUi(adminPage, adminUser);
      await clickAdminNav(adminPage, "Verifications");
      await adminPage.getByRole("button", { name: /^All statuses$/i }).first().click();

      const verificationRequest = await test.step("wait for verification request", async () =>
        poll(async () => {
          const request = adminPage
            .getByRole("region", { name: "Verification requests" })
            .getByRole("button")
            .filter({ hasText: memberUserId })
            .first();
          if (await request.isVisible().catch(() => false)) {
            return request;
          }
          await adminPage.getByRole("button", { name: /^Pending$/i }).first().click().catch(() => undefined);
          await adminPage.getByRole("button", { name: /^All statuses$/i }).first().click().catch(() => undefined);
          return undefined;
        }, 10_000)
      );

      await adminPage.getByTestId("verification-queue-search").fill(memberUserId);
      await adminPage.getByTestId("verification-sort-order").selectOption("newest");
      await verificationRequest.click();
      if (narrow) {
        const back = adminPage.getByRole("button", { name: "Back to queue", exact: true });
        await expect(verificationRequest).toBeHidden();
        await back.click();
        await expect(verificationRequest).toBeFocused();
        await verificationRequest.click();
      }
      const reviewPanel = adminPage.getByTestId("verification-review-panel");
      await expect(reviewPanel.getByText(memberUserId).first()).toBeVisible();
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
      if (outcome.decision === "rejected") {
        await expect(decision).toBeDisabled();
      }
      await reviewPanel.getByLabel("Decision notes").fill(reviewNote);
      await decision.click();
      const dialog = adminPage.getByRole("dialog");
      await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
      await expect(dialog).toBeHidden();
      await expect(reviewPanel.getByLabel("Decision notes")).toHaveValue(reviewNote);
      await decision.click();
      await dialog.getByRole("button", { name: outcome.decision === "approved" ? "Confirm approval" : "Confirm rejection" }).click();
      await expect(adminPage.getByText(`Verification ${outcome.decision} successfully.`)).toBeVisible();
      await expect(reviewPanel.getByRole("heading", { name: "Recorded decision" })).toBeVisible();
      await adminPage.getByRole("button", { name: "Return to queue", exact: true }).click();
      await expect(adminPage.getByTestId("verification-queue-search")).toHaveValue(memberUserId);
      await expect(adminPage.getByTestId("verification-sort-order")).toHaveValue("newest");

      await signOutIfVisible(memberPage);
      await loginWebUser(memberPage, member);

      await clickWebNav(memberPage, "Alerts");
      await expect(memberPage.getByText(outcome.notification, { exact: true })).toBeVisible({ timeout: 10_000 });

      await clickWebNav(memberPage, "Verify");
      await expect(memberPage.getByRole("heading", { name: `Current status ${outcome.memberStatus}` })).toBeVisible();
      await expect(memberPage.getByText(reviewNote).first()).toBeVisible();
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

for (const [media, decision] of [["profile", "approved"], ["job", "approved"], ["profile", "rejected"]] as const) {
  const approved = decision === "approved";
  const scenario = approved ? `admin approves a ${media} video and a member can play it` : "admin rejects a profile video and keeps it out of the approved gallery";
  test(scenario, async ({ browser }) => {
    const speechFixture = !approved ? process.env.PW_VIDEO_SPEECH_FIXTURE : undefined;
    const verifyVisual = !approved && process.env.PW_MEDIA_VISUAL === "true";
    test.setTimeout(speechFixture || verifyVisual ? 120_000 : 30_000);
    const member = makeUser(media === "profile" ? "provider" : "both");
    const adminUser = readAdminPortalUser();
    const memberPage = await browser.newPage();
    const adminPage = await browser.newPage();
    const viewerPage = speechFixture ? await browser.newPage() : undefined;

    try {
      await registerWebUser(memberPage, member);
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

      await memberPage.getByLabel(media === "job" ? "Choose job photos or videos" : "Choose photos or videos").setInputFiles(
        speechFixture ?? path.resolve("tests/playwright/fixtures", media === "profile" ? "service-proof-video.mp4" : "sample-video-640x360.mp4")
      );
      await memberPage.getByRole("button", { name: "Upload for review", exact: true }).click();
      if (media === "profile") {
        await expect(memberPage.getByTestId("profile-media-upload-pending")).toContainText("Video");
        await expect(memberPage.getByText(/uploaded for review/i).first()).toBeVisible();
      } else {
        await expect(memberPage.getByRole("status")).toContainText("1 job file uploaded for review.");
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
        await expect(evidence.getByText(/Visual detector Falconsai · [a-f0-9]{7}/)).toBeVisible();
        await expect(evidence.getByText(/Frames checked for explicit imagery [1-4]/)).toBeVisible();
      }
      if (speechFixture) {
        const evidence = adminPage.getByRole("region", { name: "Screening results" });
        await expect(evidence.getByText("No malware detected", { exact: true })).toBeVisible();
        await expect(evidence.getByText("Possible spoken contact details", { exact: true })).toBeVisible();
        await expect(evidence.getByText(/Listen near \d+\.\d{2}s/)).toBeVisible();
        await expect(evidence.getByText("Speech detector whisper.cpp", { exact: true })).toBeVisible();
        await expect(evidence).not.toContainText(/call me at|987[\s.-]*654[\s.-]*3210/i);
      }
      if (viewerPage) {
        await registerWebUser(viewerPage, makeUser("both"));
        await clickWebNav(viewerPage, "Profile");
        await openApprovedProfileMedia(viewerPage, memberId);
        await expect(viewerPage.getByText("Connect with this member to see their approved photos and videos.")).toBeVisible();
      }
      const preview = adminPage.getByTestId("moderation-preview-video");
      await expect(preview).toHaveCount(0);
      await adminPage.getByRole("button", { name: "Preview upload", exact: true }).click();
      await expect(preview).toBeVisible();
      await expect.poll(() => preview.evaluate((video: HTMLVideoElement) => video.videoWidth)).toBeGreaterThan(0);
      const reject = adminPage.getByRole("button", { name: "Reject upload", exact: true });
      await expect(reject).toBeDisabled();
      if (!approved) {
        await adminPage.getByLabel("Rejection reason").selectOption("policy_unrelated_media");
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
        await expect(memberPage.getByTestId("profile-public-media-grid-empty")).toBeVisible();
        if (viewerPage) {
          await openApprovedProfileMedia(viewerPage, memberId);
          await expect(viewerPage.getByText("Connect with this member to see their approved photos and videos.")).toBeVisible();
        }
        await memberPage.reload();
        const rejected = memberPage.getByTestId("profile-media-upload-rejected");
        const originalViewport = memberPage.viewportSize();
        for (const width of [1440, 1024, 768, 390, 320]) {
          await memberPage.setViewportSize({ width, height: 900 });
          await expect(rejected).toContainText("Video was not approved");
          await expect(rejected).toContainText("This upload stays hidden");
          await expect(rejected.getByRole("button", { name: "Request review" })).toHaveCount(0);
          expect(await rejected.evaluate((element) => element.scrollWidth)).toBeLessThanOrEqual(
            await rejected.evaluate((element) => element.clientWidth) + 1
          );
        }
        if (originalViewport) await memberPage.setViewportSize(originalViewport);
        const mobileNavigation = memberPage.getByRole("button", { name: "Open navigation" });
        if (await mobileNavigation.isVisible()) await mobileNavigation.click();
        await clickWebNav(memberPage, "Alerts");
        await expect(memberPage.getByRole("heading", { name: "Media rejected", exact: true })).toBeVisible();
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
    await registerWebUser(memberPage, member);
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
        test("TC-SCR-042-A staff backlog, protected previews and timeline at " + width + "px in " + colorScheme + " mode", async ({}, testInfo) => {
          test.setTimeout(90_000);
          await page.setViewportSize({ width, height: 844 });
          await page.emulateMedia({ colorScheme });
          await gotoAdminHome(page);
          const capture = async (name: string) => {
            if (process.env.PW_CAPTURE_DISPLAY === "true") {
              await page.screenshot({ path: testInfo.outputPath(name + ".png"), fullPage: false });
            }
          };
          await expect(page.locator("html")).toHaveAttribute("data-theme", colorScheme);
          const fits = async () => expect(await page.evaluate(() =>
            document.documentElement.scrollWidth - document.documentElement.clientWidth
          )).toBeLessThanOrEqual(1);
          const closeCompact = async () => {
            if (width < 1024) await page.getByRole("button", { name: "Back to queue", exact: true }).click();
          };

          await expect(page.getByTestId("dashboard-pending-count")).toHaveText(/^\d+$/);
          expect(Number(await page.getByTestId("dashboard-pending-count").textContent())).toBeGreaterThanOrEqual(106);
          const dashboard = page.getByTestId("dashboard-pending-list");
          await expect(dashboard.getByText(/^Media ID:/)).toHaveCount(5);
          const firstIds = await dashboard.getByText(/^Media ID:/).allTextContents();
          await fits();
          await capture("dashboard");
          await page.getByRole("link", { name: "Review pending media" }).click();
          const uploads = page.getByRole("region", { name: "Moderation queue" });
          for (const [index, id] of firstIds.entries()) {
            await expect(uploads.getByRole("button").nth(index)).toHaveAttribute("data-testid",
              `moderation-review-${id.replace(/^Media ID: /, "")}`);
          }

          const search = page.getByTestId("moderation-queue-search");
          const count = page.getByTestId("moderation-queue-count");
          const row = (index: number) => page.getByTestId(`moderation-review-${fixtureId(200, index)}`);
          await search.fill("staffqa001");
          await search.fill("staffqa002");
          await search.fill("staffqa");
          await expect(count).toHaveText("Showing 100 of 106 uploads");
          await expect(row(1)).toBeVisible();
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

          await clickAdminNav(page, "Verifications");
          const find = page.getByTestId("verification-queue-search");
          const verifications = page.getByTestId("verification-queue-count");
          const first = page.getByTestId(`verification-review-${fixtureId(400, 1)}`);
          await page.getByTestId("verification-sort-order").selectOption("newest");
          await find.fill("staffqa");
          await expect(verifications).toHaveText("Showing 100 of 101 requests");
          await expect(first).toHaveCount(0);
          await find.fill(fixtureId(500, 1));
          await expect(verifications).toHaveText("Showing 1 of 1 request");
          await expect(first).toBeVisible();
          await find.fill("staffqa");
          await page.getByRole("button", { name: "Load more requests" }).click();
          await expect(verifications).toHaveText("Showing 101 of 101 requests");
          const approve = page.getByRole("button", { name: "Approve verification", exact: true });
          const reject = page.getByRole("button", { name: "Reject verification", exact: true });
          const preview = page.getByRole("button", { name: "Preview document" });
          const notes = page.getByLabel("Decision notes");
          await page.getByTestId(`verification-review-${fixtureId(400, 3)}`).click();
          await preview.click();
          await expect(page.getByText(/no safe preview/i)).toBeVisible();
          await notes.fill("Supply another document.");
          await expect(approve).toBeDisabled();
          await expect(reject).toBeDisabled();
          await closeCompact();
          await page.getByTestId(`verification-review-${fixtureId(400, 2)}`).click();
          await preview.click();
          await expect(page.getByText(/document failed screening/i)).toBeVisible();
          await expect(approve).toBeDisabled();
          await notes.fill(" 1234567 ");
          await expect(reject).toBeDisabled();
          await notes.fill("Supply a new copy of your passport.");
          await expect(reject).toBeEnabled();
          await expect(approve).toBeDisabled();
          await closeCompact();
          await first.click();
          await expect(notes).toHaveValue("");
          await expect(approve).toBeDisabled();
          await page.getByRole("button", { name: "Preview document" }).click();
          await expect(approve).toBeEnabled();
          await fits();
          await capture("private-document");
          await closeCompact();
          await page.getByRole("button", { name: "All statuses" }).click();
          await expect(page.getByRole("img", { name: "Private verification document preview", includeHidden: true })).toHaveCount(0);

          await clickAdminNav(page, "Audit contact sharing");
          const member = page.getByTestId("timeline-member-id");
          await member.fill("staffqa000");
          await page.getByTestId("timeline-search").click();
          await expect(page.getByTestId("timeline-member-summary")).toContainText("staffqa000");
          for (const [id, name] of [["access-requests", "requests"], ["consent-grants", "grants"], ["audit-events", "events"]]) {
            const section = page.getByTestId(`timeline-${id}`);
            const older = section.getByRole("button", { name: `Load older ${name}` });
            await expect(section.getByRole("status")).toHaveText("1–10 · 10 per page · 100 per request");
            for (let i = 0; i < 10; i++) await older.click();
            await expect(section.getByRole("status")).toHaveText(/^101–\d+ · 10 per page · 100 per request$/);
            await section.getByRole("button", { name: `Newer ${name}` }).click();
            await expect(section.getByRole("status")).toHaveText("91–100 · 10 per page · 100 per request");
          }
          await fits();
          await capture("timeline");
          await member.fill("staffqa_missing_member");
          await expect(page.getByTestId("timeline-member-summary")).toHaveCount(0);
          await page.getByTestId("timeline-search").click();
          await expect(page.getByRole("alert")).toBeVisible();
          await expect(page.getByTestId("timeline-audit-events")).toHaveCount(0);
        });
      }
    }
  });
}
