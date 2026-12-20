import { freshStaffCode } from "../utils/staff-code";
import { type Browser, expect, Locator, Page, test } from "@playwright/test";

import {
  openSignedOutMemberHome,
  cardByHeading,
  E2eUser,
  makeUser,
  parseMemberId,
  readTextByTestId,
  waitForSuccessMessage
} from "../utils/flow-helpers";

const adminBaseUrl = process.env.PW_ADMIN_BASE_URL ?? "http://localhost:3103";

type AuthSessionResponse = {
  userId: string;
  accessToken: string;
};

type AdminPortalUser = {
  username: string;
  password: string;
};

function readAdminPortalUser(): AdminPortalUser {
  const username = process.env.E2E_ADMIN_USERNAME?.trim();
  const password = process.env.E2E_ADMIN_PASSWORD?.trim();

  if (!username || !password) {
    throw new Error("Set E2E_ADMIN_USERNAME and E2E_ADMIN_PASSWORD for admin Playwright flows.");
  }

  return { username, password };
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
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

async function reviewVerificationByUi(
  page: Page,
  memberUserId: string,
  reviewNote: string,
  decision: "approved" | "rejected",
  timeoutMs = 10_000
): Promise<void> {
  await page.getByTestId("verification-queue-search").fill(memberUserId);
  const queueItem = page.getByRole("region", { name: "Verification requests" })
    .getByRole("button").filter({ hasText: memberUserId });
  await expect(queueItem).toHaveCount(1, { timeout: timeoutMs });
  await queueItem.click();
  const review = page.getByTestId("verification-review-panel");
  await expect(review.getByText(memberUserId).first()).toBeVisible();
  await review.getByRole("button", { name: "Preview document", exact: true }).click();
  await expect(review.getByRole("img", { name: "Private verification document preview" }))
    .toHaveJSProperty("naturalWidth", 1);
  await review.getByLabel("Decision notes").fill(reviewNote);
  await review.getByRole("button", { name: decision === "approved" ? "Approve verification" : "Reject verification" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText(reviewNote, { exact: true })).toBeVisible();
  await dialog.getByRole("button", { name: decision === "approved" ? "Confirm approval" : "Confirm rejection" }).click();
  await expect(
    page
      .getByText(
        decision === "approved"
          ? /Verification approved successfully\./i
          : /Verification rejected successfully\./i
      )
      .first()
  ).toBeVisible();
}

async function gotoHome(page: Page): Promise<void> {
  await page.goto("/");
  await expect(page.getByRole("link", { name: /IllamHelp/i }).first()).toBeVisible();
}

async function gotoAdminHome(page: Page): Promise<void> {
  await page.goto(`${adminBaseUrl}/`, { waitUntil: "domcontentloaded" });
}

async function clickMainNav(page: Page, label: string): Promise<void> {
  const name = label === "Jobs" ? /^(Discover|Jobs)$/i : new RegExp(`^${escapeRegex(label)}$`, "i");
  const link = page.getByRole("link", { name }).filter({ visible: true }).first();
  await expect(link).toBeVisible();
  await link.click();
}

async function openJobsSection(
  page: Page,
  section: "discover" | "posted" | "assigned"
): Promise<void> {
  await clickMainNav(page, "Jobs");
  // Wait for the main navigation to settle before reading the active workspace tab.
  await expect(page).toHaveURL(/\/jobs\/discover(?:[?#].*)?$/);
  await expect(page.getByRole("heading", { name: /Discover jobs|Jobs from people/i }).first()).toBeVisible();

  const labels = {
    discover: "Discover",
    posted: "Posted by me",
    assigned: "Assigned to me"
  } as const;

  const expectedHeadings = {
    discover: /Discover jobs|Jobs from people/i,
    posted: /Jobs posted by me/i,
    assigned: /Jobs assigned to me/i
  } as const;

  const targetLabel = labels[section];
  const targetLink = page.getByRole("link", { name: new RegExp(`^${escapeRegex(targetLabel)}$`, "i") }).first();
  await expect(targetLink).toBeVisible();

  if ((await targetLink.getAttribute("aria-current")) !== "page") {
    await targetLink.click();
  }

  await expect(page).toHaveURL(new RegExp(`/jobs/${section}(?:[?#].*)?$`));
  await expect(page.getByRole("heading", { name: expectedHeadings[section] }).first()).toBeVisible();
}

function jobCard(page: Page, title: string): Locator {
  return page.locator("article").filter({ hasText: title }).first();
}

function personCard(page: Page, memberText: string): Locator {
  return page.locator("article").filter({ hasText: memberText }).first();
}

async function clickAdminNav(page: Page, label: string): Promise<void> {
  await page
    .getByRole("link", { name: new RegExp(`\\b${escapeRegex(label)}\\b`, "i") })
    .first()
    .click();
}

async function signOutIfVisible(page: Page): Promise<void> {
  const signOut = page.getByRole("button", { name: "Sign out" }).first();
  if (await signOut.isVisible()) {
    await signOut.click();
  }
}

async function resetBrowserSession(page: Page): Promise<void> {
  await openSignedOutMemberHome(page, "/");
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

async function assertAuthResponse(
  responsePromise: Promise<import("@playwright/test").Response | null>,
  action: "register" | "login"
): Promise<AuthSessionResponse> {
  const response = await responsePromise;
  if (!response) {
    throw new Error(`Auth ${action} request was not fired from UI.`);
  }
  if (response.ok()) {
    return (await response.json()) as AuthSessionResponse;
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

function isAuthRateLimitedError(error: unknown): boolean {
  const message = error instanceof Error ? error.message.toLowerCase() : String(error).toLowerCase();
  return message.includes("http 429") || message.includes("too many authentication attempts");
}

async function waitForAuthRateLimitBackoff(page: Page, attempt: number): Promise<void> {
  const waitMs = Math.min(20_000, 2_500 * attempt);
  await page.waitForTimeout(waitMs);
}

async function waitForAuthRedirectOrError(page: Page, expectedUrl: RegExp): Promise<void> {
  const timeoutMs = 10_000;
  const started = Date.now();
  const errorBanner = page.getByRole("main").getByRole("alert").first();

  while (Date.now() - started < timeoutMs) {
    if (expectedUrl.test(page.url())) {
      return;
    }

    if (await errorBanner.isVisible().catch(() => false)) {
      const message = await errorBanner.innerText();
      throw new Error(`Auth flow failed: ${message}`);
    }

    await page.waitForTimeout(250);
  }

  throw new Error(`Auth flow timed out. Current URL: ${page.url()}`);
}

async function openAuthEntry(page: Page, mode: "register" | "login"): Promise<void> {
  await gotoHome(page);
  const main = page.getByRole("main");
  if (mode === "register") {
    const registerLink = main
      .getByRole("link", { name: /join now|sign up|create account|register/i })
      .first();
    await registerLink.click();
    await expect(page.getByLabel("First name")).toBeVisible();
    return;
  }

  const signInLink = main
    .getByRole("link", { name: /sign in/i })
    .first();
  await signInLink.click();
  await expect(page.getByLabel("Username or email")).toBeVisible();
}

async function registerByUi(page: Page, user: E2eUser): Promise<AuthSessionResponse> {
  for (let attempt = 1; attempt <= 8; attempt += 1) {
    await resetBrowserSession(page);
    await openAuthEntry(page, "register");
    await page.getByLabel("First name").fill(user.firstName);
    await page.getByLabel("Last name").fill(user.lastName);
    await page.getByLabel("Email").fill(user.email);
    await page.getByLabel("Member ID").fill(user.username);
    await page.getByLabel("Phone (optional)").fill("+919876543210");
    await page.getByLabel("Password").fill(user.password);
    await page.getByLabel(/I agree to the current Terms and Conditions and Privacy Policy/i).check();

    const submitButton = page.locator("form button[type='submit']").first();
    const responsePromise = waitForAuthResponse(page, "/auth/register", "POST");
    await submitButton.click();
    try {
      const session = await assertAuthResponse(responsePromise, "register");
      await waitForAuthRedirectOrError(page, /\/jobs\/discover$/);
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

async function loginByUi(page: Page, user: E2eUser): Promise<AuthSessionResponse> {
  for (let attempt = 1; attempt <= 8; attempt += 1) {
    await resetBrowserSession(page);
    await openAuthEntry(page, "login");
    await page.getByLabel("Username or email").fill(user.username);
    await page.getByLabel("Password").fill(user.password);

    const submitButton = page.locator("form button[type='submit']").first();
    const responsePromise = waitForAuthResponse(page, "/auth/login", "POST");
    await submitButton.click();
    try {
      const session = await assertAuthResponse(responsePromise, "login");
      await waitForAuthRedirectOrError(page, /\/jobs\/discover$/);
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

async function readCurrentUserId(page: Page): Promise<string> {
  await clickMainNav(page, "Profile");
  return parseMemberId(await readTextByTestId(page, "profile-user-id"), "current profile user id");
}

async function createJobByUi(
  page: Page,
  payload: {
    category: string;
    locationText: string;
    locationLabel?: string;
    title: string;
    description: string;
    visibility?: "public" | "connections_only";
  }
): Promise<void> {
  if (new URL(page.url()).pathname !== "/jobs/posted") {
    await openJobsSection(page, "posted");
  }
  await page.getByLabel("Category").fill(payload.category);
  await page.getByLabel("Location", { exact: true }).fill(payload.locationText);
  if (payload.locationLabel) await page.getByLabel("Public city or district (optional)").fill(payload.locationLabel);
  await page.getByLabel("Title").fill(payload.title);
  await page.getByLabel("Description").fill(payload.description);

  if (payload.visibility) {
    const visibilitySelect = page.getByRole("combobox", { name: /Visibility/i }).first();
    await visibilitySelect.selectOption(payload.visibility);
  }

  await page.getByRole("button", { name: "Post job" }).click();
  await waitForSuccessMessage(page, "Job posted successfully.");
}

async function sendConnectionRequestByUi(page: Page, targetUserId: string): Promise<void> {
  await clickMainNav(page, "People");
  await page.getByLabel("Find a person").fill(targetUserId);
  await page.getByRole("button", { name: /Search people|Search/i }).click();

  const matchCard = page.getByRole("article").filter({ hasText: targetUserId }).first();

  await expect(matchCard).toBeVisible();
  await matchCard.getByRole("button", { name: "Send request", exact: true }).click();

  await waitForSuccessMessage(page, "Connection request sent.");
}

async function findConnectionRow(page: Page, otherUserId: string): Promise<Locator> {
  await clickMainNav(page, "People");
  const card = personCard(page, otherUserId);
  await expect(card).toBeVisible();
  return card;
}

async function selectOptionContaining(
  select: Locator,
  textFragment: string,
  timeoutMs = 10_000
): Promise<void> {
  const value = await poll(async () => {
    const options = await select.locator("option").evaluateAll((rows) =>
      rows.map((option) => {
        const cast = option as HTMLOptionElement;
        return {
          value: cast.value,
          text: cast.textContent?.trim() ?? ""
        };
      })
    );
    const normalized = textFragment.toLowerCase();
    const match = options.find(
      (item) => item.value && item.text.toLowerCase().includes(normalized)
    );
    if (!match) {
      const selectableOptions = options.filter((item) => item.value);
      if (selectableOptions.length === 1) {
        return selectableOptions[0].value;
      }
    }
    return match?.value;
  }, timeoutMs);

  await select.selectOption(value);
}

async function requestConsentAccessByUi(
  page: Page,
  ownerUserId: string,
  purpose: string,
  alternatePhone = false
): Promise<void> {
  await clickMainNav(page, "Privacy");
  await page.getByRole("navigation", { name: "Contact sharing tasks" })
    .getByRole("button", { name: /^Request details\b/ }).click();
  const requestPanel = await cardByHeading(page, "Request contact details");
  const select = requestPanel.getByLabel("Who");
  await selectOptionContaining(select, ownerUserId);
  await requestPanel.getByLabel("Why").fill(purpose);
  if (alternatePhone) await requestPanel.getByRole("checkbox", { name: "Alternate phone" }).check();
  await requestPanel.getByRole("button", { name: "Request contact details" }).click();
  await waitForSuccessMessage(page, "Contact request sent.");
}

async function grantConsentByUi(
  page: Page,
  requesterUserId: string,
  purpose: string
): Promise<void> {
  await clickMainNav(page, "Privacy");
  await page.getByRole("button", { name: /Requests/i }).click();
  const grantPanel = await cardByHeading(page, "Requests to see your details");
  await grantPanel.getByRole("article").filter({ hasText: requesterUserId })
    .getByRole("button", { name: "Review details" }).click();
  await grantPanel.getByLabel("Why are you sharing?").fill(purpose);
  const endsTomorrow = await page.evaluate(() => {
    const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000);
    return new Date(tomorrow.getTime() - tomorrow.getTimezoneOffset() * 60 * 1000).toISOString().slice(0, 16);
  });
  await grantPanel.getByLabel("Access end date and time (optional)").fill(endsTomorrow);
  await grantPanel.getByRole("button", { name: "Share selected details" }).click();
  await waitForSuccessMessage(page, "Contact details shared.");
}

async function revokeConsentByUi(
  page: Page,
  granteeUserId: string,
  reason: string
): Promise<void> {
  await clickMainNav(page, "Profile");
  await page.getByRole("link", { name: "Manage contact sharing" }).click();
  const target = page.getByRole("article").filter({ hasText: granteeUserId });
  await expect(target.getByText(/^Can see: .*Phone number/)).toBeVisible();
  await target.getByRole("button", { name: "Review and stop sharing" }).click();
  await target.getByRole("button", { name: "Keep sharing" }).click();
  await expect(target.getByLabel("Reason for stopping")).toHaveCount(0);
  await target.getByRole("button", { name: "Review and stop sharing" }).click();
  await target.getByRole("button", { name: "Stop sharing", exact: true }).click();
  await expect(target.getByText("Enter a reason with at least 3 characters.")).toBeVisible();
  await target.getByLabel("Reason for stopping").fill(reason);
  await target.getByRole("button", { name: "Stop sharing", exact: true }).click();
  await waitForSuccessMessage(page, "Contact sharing stopped.");
  await expect(target).toHaveCount(0);
}

async function assertConsentVisibility(
  page: Page,
  ownerUserId: string,
  expected: "allowed" | "denied"
): Promise<void> {
  await clickMainNav(page, "Privacy");
  await page.getByRole("button", { name: /History/i }).click();
  const checkPanel = await cardByHeading(page, "Check if a detail is shared");
  const select = checkPanel.getByLabel("Connected person");
  await selectOptionContaining(select, ownerUserId);
  await checkPanel.getByLabel("Contact detail").selectOption("phone");
  await checkPanel.getByRole("button", { name: "Check access" }).click();
  await waitForSuccessMessage(page, "Sharing check completed.");
  await expect(checkPanel.getByText(/^Checked /)).toBeVisible();

  if (expected === "allowed") {
    await expect(page.getByText("This person has shared this detail with you.").first()).toBeVisible();
    return;
  }

  await expect(page.getByText("This detail isn’t shared with you.").first()).toBeVisible();
}

async function openPostedJobDetail(page: Page, title: string): Promise<void> {
  await openJobsSection(page, "posted");
  await page.getByRole("link", { name: title }).first().click();
  await expect(page.getByRole("heading", { name: title }).first()).toBeVisible();
}

async function openAssignedJobDetail(page: Page, title: string): Promise<void> {
  await openJobsSection(page, "assigned");
  await page.getByRole("link", { name: title }).first().click();
  await expect(page.getByRole("heading", { name: title }).first()).toBeVisible();
}

async function loginToAdminPortalByUi(page: Page, user: AdminPortalUser): Promise<void> {
  await gotoAdminHome(page);
  const signOut = page.getByRole("button", { name: "Sign out" }).first();
  if (await signOut.isVisible().catch(() => false)) {
    await signOut.click();
  }

  const userInput = page.getByLabel("Username or email");
  if (!(await userInput.isVisible().catch(() => false))) {
    await page.getByRole("link", { name: /sign in/i }).first().click();
  }

  await expect(userInput).toBeVisible({ timeout: 10_000 });
  await userInput.fill(user.username);
  await page.getByLabel("Password").fill(user.password);
  await page.getByLabel("Authenticator code").fill(await freshStaffCode());
  await page.getByRole("main").getByRole("button", { name: /^Sign in$/i }).click();

  await poll(async () => {
    if (page.url().includes("/auth/login")) {
      return undefined;
    }

    const readyLocators = [
      page.getByRole("heading", { name: /Review work/i }).first(),
      page.getByRole("heading", { name: /Review photos and videos/i }).first(),
      page.getByRole("heading", { name: /Review verification requests/i }).first(),
      page.getByRole("button", { name: /Run automated checks/i }).first(),
      page.getByRole("button", { name: /sign out/i }).first()
    ];

    for (const locator of readyLocators) {
      if (await locator.isVisible().catch(() => false)) {
        return true;
      }
    }

    return undefined;
  }, 10_000);
}

async function checkReloadRequired(page: Page, message: string) {
  const notice = page.getByRole("alert").filter({ hasText: message });
  await expect(notice).toBeVisible();
  await page.getByRole("button", { name: "Hide profile editor" }).click();
  await expect(notice).toHaveCount(0);
  await page.getByRole("button", { name: "Edit profile", exact: true }).click();
  await expect(notice).toBeVisible();
  await expect(page.getByRole("button", { name: "Save profile" })).toHaveCount(0);
  await expect(page.getByTestId("profile-alt-phone-input")).toHaveCount(0);
}

test("TC-PRF-009-A TC-PRF-009-B profile edits preserve other details, clear one field and reject a stale tab", async ({ page }) => {
  // This journey signs up, saves three times and checks the result in two tabs.
  test.slow();
  const member = makeUser("both");
  await registerByUi(page, member);
  await clickMainNav(page, "Profile");
  await page.getByRole("button", { name: "Edit profile", exact: true }).click();
  const alternate = page.getByTestId("profile-alt-phone-input");
  const email = page.getByLabel("Contact email", { exact: true });
  const save = page.getByRole("button", { name: "Save profile" });
  await expect(page.getByText("Your sign-in and recovery email stays the same.")).toBeVisible();
  await email.fill("work@example.test");
  await alternate.fill("+919000012345");
  await save.click();
  await waitForSuccessMessage(page, "Profile updated.");

  const older = await page.context().newPage();
  try {
    await older.goto("/profile");
    await older.getByRole("button", { name: "Edit profile", exact: true }).click();
    await expect(older.getByTestId("profile-alt-phone-input")).toHaveValue("+919000012345");
    await older.getByLabel("City", { exact: true }).fill("Kochi");

    await page.getByRole("button", { name: "Clear alternate phone" }).click();
    await save.click();
    const confirmation = page.getByRole("dialog", { name: "Review contact changes" });
    await expect(confirmation).toContainText("alternate phone");
    await confirmation.getByRole("button", { name: "Save changes" }).click();
    await waitForSuccessMessage(page, "Profile updated.");
    await older.getByRole("button", { name: "Save profile" }).click();
    await checkReloadRequired(older, "discard this draft");
    await older.getByRole("button", { name: "Reload profile" }).click();
    await expect(older.getByTestId("profile-alt-phone-input")).toHaveValue("");
    await expect(older.getByLabel("City", { exact: true })).toHaveValue("");
    await older.getByLabel("City", { exact: true }).fill("Pune");
    await older.getByRole("button", { name: "Save profile" }).click();
    await waitForSuccessMessage(older, "Profile updated.");
  } finally {
    await older.close();
  }
  await page.reload();
  await page.getByRole("button", { name: "Edit profile", exact: true }).click();
  await expect(page.getByLabel("City", { exact: true })).toHaveValue("Pune");
  await expect(email).toHaveValue("work@example.test");
  await expect(page.getByTestId("profile-phone-input")).toHaveValue("+919876543210");
  await expect(alternate).toHaveValue("");
});

test("TC-PRF-009-B a lost profile save requires a fresh read even after reopening", async ({ page }) => {
  await registerByUi(page, makeUser("both"));
  await clickMainNav(page, "Profile");
  await page.getByRole("button", { name: "Edit profile", exact: true }).click();
  const save = page.getByRole("button", { name: "Save profile" });
  const savedCity = await page.getByLabel("City", { exact: true }).inputValue();
  await page.getByLabel("City", { exact: true }).fill("Mumbai");
  await page.context().setOffline(true);
  try {
    await save.click();
    await checkReloadRequired(page, "couldn’t confirm the save");
  } finally {
    await page.context().setOffline(false);
  }
  await page.getByRole("button", { name: "Reload profile" }).click();
  await expect(page.getByLabel("City", { exact: true })).toHaveValue(savedCity);
  await expect(save).toBeEnabled();
});

// Each actor gets independent Playwright teardown, even on a timed-out UI step.
const desktop = { width: 1440, height: 900 };
async function memberPage({ browser, baseURL }: { browser: Browser; baseURL: string | undefined }, use: (page: Page) => Promise<void>) {
  const context = await browser.newContext({ baseURL, viewport: desktop });
  try {
    await use(await context.newPage());
  } finally {
    await context.close();
  }
}

const pairTest = test.extend<{ seekerPage: Page; providerPage: Page }>({
  seekerPage: memberPage,
  providerPage: memberPage
});

pairTest("web UI full flow: auth -> jobs -> connections -> consent TC-CON-006-A TC-PRF-006-A TC-CON-009-A", async ({ seekerPage, providerPage }) => {
  test.setTimeout(75_000);
  const seeker = makeUser("seeker");
  seeker.username = seeker.username.padEnd(40, "x");
  const provider = makeUser("provider");

  const shortId = Date.now().toString(36).slice(-4);
  const jobTitle = `E2E job ${shortId}`;
  const requestPurpose = `E2E req ${shortId}`;
  const grantPurpose = `E2E grant ${shortId}`;

  const { seekerUserId, providerUserId } = await test.step("Assign a job and verify recent jobs", async () => {
    await registerByUi(seekerPage, seeker);
    const seekerUserId = await readCurrentUserId(seekerPage);
    await seekerPage.getByRole("button", { name: "Edit profile", exact: true }).click();
    await seekerPage.getByLabel("City", { exact: true }).fill("Kochi");
    await seekerPage.getByTestId("profile-alt-phone-input").fill("+919000012345");
    await seekerPage.getByRole("button", { name: "Save profile" }).click();
    await waitForSuccessMessage(seekerPage, "Profile updated.");

    await createJobByUi(seekerPage, {
      category: "plumber",
      locationText: "Kakkanad, Kochi",
      title: jobTitle,
      description: "Need urgent support for kitchen sink leakage in apartment."
    });
    await expect(seekerPage.getByText(jobTitle).first()).toBeVisible();

    await registerByUi(providerPage, provider);
    const providerUserId = await readCurrentUserId(providerPage);

    await openJobsSection(providerPage, "discover");
    const providerJobCard = jobCard(providerPage, jobTitle);
    await expect(providerJobCard).toBeVisible();
    await providerJobCard.getByRole("button", { name: "Apply for job" }).click();
    await providerPage.getByLabel("Message to the job poster").fill("I can help with this repair and arrive at the agreed time.");
    await providerPage.getByRole("button", { name: "Submit application" }).click();
    await waitForSuccessMessage(providerPage, "Application submitted.");

    await sendConnectionRequestByUi(providerPage, seekerUserId);

    const seekerConnectionRow = await findConnectionRow(seekerPage, providerUserId);
    await seekerConnectionRow.getByRole("button", { name: "Accept" }).click();
    await waitForSuccessMessage(seekerPage, "Connection accepted.");

    await openPostedJobDetail(seekerPage, jobTitle);
    await expect(seekerPage.getByRole("main").getByText(providerUserId, { exact: false }).first()).toBeVisible();
    await seekerPage.getByRole("button", { name: "Review assignment", exact: true }).click();
    await seekerPage.getByRole("button", { name: "Keep reviewing", exact: true }).click();
    await expect(seekerPage.getByRole("button", { name: "Assign job", exact: true })).toHaveCount(0);
    await seekerPage.getByRole("button", { name: "Review assignment", exact: true }).click();
    await seekerPage.getByRole("button", { name: "Assign job", exact: true }).click();
    await waitForSuccessMessage(seekerPage, "Job assigned.");

    await seekerPage.goto("/");
    const recent = seekerPage.getByRole("region", { name: "Recent jobs" });
    await seekerPage.setViewportSize({ width: 390, height: 844 });
    await seekerPage.emulateMedia({ colorScheme: "dark" });
    for (const name of ["Active", "City match"]) {
      const filter = recent.getByRole("button", { name, exact: true });
      await filter.click();
      await expect(filter).toHaveAttribute("aria-pressed", "true");
      await expect(recent.getByRole("heading", { name: jobTitle })).toBeVisible();
    }
    await expect.poll(() => seekerPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await seekerPage.setViewportSize(desktop);
    await seekerPage.emulateMedia({ colorScheme: "light" });

    return { seekerUserId, providerUserId };
  });

  await test.step("Review recipients, change a shared phone and stop sharing", async () => {
    await requestConsentAccessByUi(providerPage, seekerUserId, requestPurpose, true);
    await grantConsentByUi(seekerPage, providerUserId, grantPurpose);
    await providerPage.getByRole("button", { name: "Refresh", exact: true }).click();
    await assertConsentVisibility(providerPage, seekerUserId, "allowed");
    await providerPage.getByRole("button", { name: /^Request details/ }).click();
    const shared = providerPage.getByRole("article").filter({ hasText: grantPurpose });
    await expect(shared).toContainText("Alternate phone");
    await expect(shared).toContainText("Ends ");
    await shared.getByRole("link", { name: "View shared details" }).click();
    await providerPage.setViewportSize({ width: 390, height: 844 });
    await expect(providerPage.getByText("Alternate phone: +919000012345", { exact: true })).toBeVisible();
    await expect(providerPage.getByText("Rating: No rating yet", { exact: true })).toBeVisible();
    await expect.poll(() => providerPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await providerPage.setViewportSize(desktop);
    await clickMainNav(seekerPage, "Profile");
    await seekerPage.getByRole("button", { name: "Edit profile", exact: true }).click();
    await seekerPage.setViewportSize({ width: 390, height: 844 });
    await seekerPage.emulateMedia({ colorScheme: "dark" });
    const replacement = "+919000054321";
    await seekerPage.getByTestId("profile-alt-phone-input").fill(replacement);
    const save = seekerPage.getByRole("button", { name: "Save profile" });
    await save.click();
    const review = seekerPage.getByRole("dialog", { name: "Review contact changes" });
    await expect(review).toContainText(`@${providerUserId}`);
    await expect(review).toContainText("Alternate phone");
    await expect(review).not.toContainText(replacement);
    await expect.poll(() => review.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
    await review.getByRole("button", { name: "Keep editing" }).click();
    await expect(seekerPage.getByTestId("profile-alt-phone-input")).toHaveValue(replacement);
    await providerPage.reload();
    await expect(providerPage.getByText("Alternate phone: +919000012345", { exact: true })).toBeVisible();
    await save.click();
    await review.getByRole("button", { name: "Save changes" }).click();
    await waitForSuccessMessage(seekerPage, "Profile updated.");
    await providerPage.reload();
    await expect(providerPage.getByText(`Alternate phone: ${replacement}`, { exact: true })).toBeVisible();
    await seekerPage.setViewportSize(desktop);
    await seekerPage.emulateMedia({ colorScheme: "light" });
    await revokeConsentByUi(seekerPage, providerUserId, "E2E revoke validation");
    await providerPage.reload();
    await expect(providerPage.getByRole("heading", { name: "Contact details" })).toBeVisible();
    await expect(providerPage.getByText(/Alternate phone:/)).toHaveCount(0);
    await assertConsentVisibility(providerPage, seekerUserId, "denied");

    const pendingPurpose = "Confirm a follow-up visit";
    await requestConsentAccessByUi(providerPage, seekerUserId, pendingPurpose);
    await seekerPage.getByRole("button", { name: /^Request details/ }).click();
    const staleRequest = await cardByHeading(seekerPage, "Request contact details");
    const recipient = staleRequest.getByLabel("Who");
    await selectOptionContaining(recipient, providerUserId);
    await staleRequest.getByLabel("Why").fill("Arrange another visit");
    const providerConnectionRow = await findConnectionRow(providerPage, seekerUserId);
    await providerConnectionRow.getByRole("button", { name: "Block" }).click();
    await providerConnectionRow.getByRole("button", { name: "Block person", exact: true }).click();
    await waitForSuccessMessage(providerPage, "Person blocked.");
    await expect(personCard(providerPage, seekerUserId)).toHaveCount(0);
    await staleRequest.getByRole("button", { name: "Request contact details" }).click();
    await expect(seekerPage.getByText(/This request has changed/)).toBeVisible();
    await expect(staleRequest.getByText("Connect with someone in People first.")).toBeVisible();
    await expect(recipient).toHaveValue("");
    await expect(recipient).toBeDisabled();
    for (const member of [providerPage, seekerPage]) {
      await member.goto("/consent");
      const tasks = member.getByRole("navigation", { name: "Contact sharing tasks" });
      await tasks.getByRole("button", { name: /^History/ }).click();
      const closed = member.getByRole("row").or(member.getByRole("article")).filter({ hasText: pendingPurpose });
      await expect(closed.getByText("Closed", { exact: true })).toBeVisible();
      await expect(closed).not.toContainText(/blocked|declined|withdrawn/i);
      const reason = member.getByText(/Reason for stopping: E2E revoke validation/);
      if (member === seekerPage) await expect(reason.first()).toBeVisible();
      else await expect(reason).toHaveCount(0);
      await tasks.getByRole("button", { name: member === seekerPage ? /^Requests to you/ : /^Request details/ }).click();
      await expect(member.getByRole("article").filter({ hasText: pendingPurpose })).toHaveCount(0);
    }
  });
});

test("TC-APP-006-A only the job owner sees the shortlist", async ({ browser, baseURL }) => {
  test.setTimeout(75_000);
  const ownerContext = await browser.newContext({ baseURL });
  const owner = await ownerContext.newPage();
  const worker = await browser.newPage({ baseURL });
  const title = `Tap repair ${Date.now().toString(36)}`;
  try {
    await registerByUi(owner, makeUser("seeker"));
    await createJobByUi(owner, {
      category: "plumber", locationText: "Pune", title, visibility: "public",
      description: "Repair a leaking kitchen tap and check the fittings."
    });
    await registerByUi(worker, makeUser("provider"));
    await openJobsSection(worker, "discover");
    await jobCard(worker, title).getByRole("link", { name: "View details", exact: true }).click();
    await worker.getByRole("button", { name: "Submit application" }).click();
    await expect(worker.getByText(/Application submitted on/)).toBeVisible();

    await openPostedJobDetail(owner, title);
    const applicants = owner.locator("#job-applicants");
    const button = (name: string) => applicants.getByRole("button", { name, exact: true });
    await expect(applicants.getByText("Only you can see your shortlist. Applicants won’t be notified.")).toBeVisible();
    await owner.context().setOffline(true);
    try {
      await button("Add to shortlist").click();
      await expect(applicants.getByRole("alert")).toContainText("try again");
      await expect(button("Remove from shortlist")).toHaveCount(0);
    } finally {
      await owner.context().setOffline(false);
    }
    await button("Add to shortlist").click();
    await expect(button("Remove from shortlist")).toBeVisible();

    for (const width of [1366, 390]) {
      for (const colorScheme of ["light", "dark"] as const) {
        await owner.setViewportSize({ width, height: 844 });
        await owner.emulateMedia({ colorScheme });
        await owner.reload();
        await expect(owner.locator("html")).toHaveAttribute("data-theme", colorScheme);
        await expect(button("All applicants")).toHaveAttribute("aria-pressed", "true");
        await button("Shortlist").click();
        await expect(button("Shortlist")).toHaveAttribute("aria-pressed", "true");
        await expect(applicants.getByText("Showing 1 of 1 applicant")).toBeVisible();
        await expect(button("Remove from shortlist")).toBeVisible();
        await expect(button("Review assignment")).toBeVisible();
        await expect(button("Reject applicant")).toBeVisible();
        expect(await owner.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth))
          .toBeLessThanOrEqual(1);
      }
    }

    await worker.reload();
    await expect(worker.getByText(/Application submitted on/)).toBeVisible();
    await expect(worker.getByText(/shortlist/i)).toHaveCount(0);
    await worker.goto("/jobs/applications");
    const application = jobCard(worker, title);
    await expect(application.getByText(/Application submitted ·/)).toBeVisible();
    await expect(worker.getByText(/shortlist/i)).toHaveCount(0);
    await button("Remove from shortlist").click();
    await expect(applicants.getByText("Your shortlist is empty")).toBeVisible();
    await button("All applicants").click();
    await button("Add to shortlist").click();
    await expect(button("Remove from shortlist")).toBeVisible();
    await button("Shortlist").click();
    await button("Review assignment").click();
    const otherTab = await ownerContext.newPage();
    await otherTab.goto(owner.url());
    const reject = otherTab.getByRole("button", { name: "Reject applicant" });
    await expect(reject).toBeVisible();
    await application.getByRole("button", { name: "Withdraw application" }).click();
    await expect(application.getByText(/Application withdrawn ·/)).toBeVisible();
    await button("Assign job").click();
    await expect(owner.getByText(/This application may have changed/)).toBeVisible();
    await expect(button("Assign job")).toHaveCount(0);
    await expect(button("Shortlist")).toHaveAttribute("aria-pressed", "true");
    await expect(applicants.getByText("Your shortlist is empty")).toBeVisible();
    await reject.click();
    await expect(otherTab.getByText(/This application may have changed/)).toBeVisible();
    await expect(otherTab.getByText("withdrawn", { exact: true })).toBeVisible();
    await expect(reject).toHaveCount(0);
    await otherTab.close();
    await button("All applicants").click();
    await expect(applicants.getByText("withdrawn", { exact: true })).toBeVisible();
    await expect(button("Add to shortlist")).toHaveCount(0);
  } finally {
    await ownerContext.close();
    await worker.close();
  }
});

test("TC-CON-003-A decline and withdraw contact requests without a stale approval", async ({ browser, baseURL }) => {
  test.setTimeout(90_000);
  const requester = await browser.newPage({ baseURL });
  const owner = await browser.newPage({ baseURL });
  try {
    await registerByUi(requester, makeUser("both"));
    const sender = await readCurrentUserId(requester);
    await registerByUi(owner, makeUser("both"));
    const receiver = await readCurrentUserId(owner);
    await sendConnectionRequestByUi(requester, receiver);
    const invitation = await findConnectionRow(owner, sender);
    await invitation.getByRole("button", { name: "Accept request" }).click();
    await waitForSuccessMessage(owner, "Connection accepted.");
    const tasks = (page: Page) => page.getByRole("navigation", { name: "Contact sharing tasks" });
    const fits = async (page: Page) =>
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);

    for (const withdrawing of [false, true]) {
      const purpose = withdrawing ? "Arrange the second visit" : "Arrange the first visit";
      const label = withdrawing ? "Withdraw request" : "Decline request";
      const actor = withdrawing ? requester : owner;
      const status = withdrawing ? "Withdrawn" : "Declined";
      for (const page of [owner, requester]) {
        const colorScheme = page === actor ? "dark" : "light";
        await page.setViewportSize({ width: page === owner ? 390 : 1366, height: 844 });
        await page.emulateMedia({ colorScheme });
        await page.goto("/consent");
        await expect(page.locator("html")).toHaveAttribute("data-theme", colorScheme);
      }
      await tasks(requester).getByRole("button", { name: /^Request details/ }).click();
      await selectOptionContaining(requester.getByLabel("Who"), receiver);
      await requester.getByLabel("Why").fill(purpose);
      await requester.getByRole("button", { name: "Request contact details" }).click();
      await waitForSuccessMessage(requester, "Contact request sent.");
      await owner.reload();
      await tasks(owner).getByRole("button", { name: /^Requests to you/ }).click();
      const incoming = owner.getByRole("article").filter({ hasText: purpose });
      const outgoing = requester.getByRole("article").filter({ hasText: purpose });
      await expect(incoming.getByRole("button", { name: "Decline request" })).toBeVisible();
      await expect(incoming.getByRole("button", { name: "Withdraw request" })).toHaveCount(0);
      await expect(outgoing.getByRole("button", { name: "Withdraw request" })).toBeVisible();
      await expect(outgoing.getByRole("button", { name: "Decline request" })).toHaveCount(0);
      await incoming.getByRole("button", { name: "Review details" }).click();
      await expect(incoming.getByRole("checkbox")).toHaveCount(1);
      await expect(incoming.getByLabel("Phone number")).toBeChecked();
      const action = (withdrawing ? outgoing : incoming).getByRole("button", { name: label, exact: true });
      await action.click();
      const dialog = actor.getByRole("dialog", { name: label + "?" });
      await expect(dialog).toContainText(withdrawing ? receiver : sender);
      await expect(dialog).toContainText(purpose);
      await fits(actor);
      await dialog.getByRole("button", { name: "Keep request" }).click();
      await action.click();
      const confirm = dialog.getByRole("button", { name: label, exact: true });
      if (withdrawing) {
        await actor.context().setOffline(true);
        try {
          await confirm.click();
          await expect(dialog.getByRole("alert")).toContainText("Try again with the same choices");
        } finally {
          await actor.context().setOffline(false);
        }
      }
      await confirm.click();
      await waitForSuccessMessage(actor, withdrawing ? "Request withdrawn." : "Request declined.");
      if (withdrawing) {
        await incoming.getByRole("button", { name: "Share selected details" }).click();
        await expect(owner.getByRole("alert").filter({ hasText: "This request has changed" })).toBeVisible();
        await expect(incoming).toHaveCount(0);
      }
      for (const page of [owner, requester]) {
        await page.reload();
        await tasks(page).getByRole("button", { name: /^History/ }).click();
        const record = page.getByRole("row").or(page.getByRole("article")).filter({ hasText: purpose });
        await expect(record).toHaveCount(1);
        await expect(record.getByText(status, { exact: true })).toBeVisible();
        await expect(record.getByText(/^Resolved .*\d{1,2}:\d{2}/)).toBeVisible();
        await expect(page.getByText("No sharing history", { exact: true })).toBeVisible();
        await fits(page);
      }
    }
  } finally {
    await Promise.all([owner.close(), requester.close()]);
  }
});

test("web E2E connection lifecycle: decline -> re-request -> accept -> block", async ({ browser }) => {
  test.slow();
  const requester = await browser.newPage();
  const recipient = await browser.newPage();
  try {
    await registerByUi(requester, makeUser("both"));
    const sender = await readCurrentUserId(requester);
    await registerByUi(recipient, makeUser("both"));
    const receiver = await readCurrentUserId(recipient);
    await sendConnectionRequestByUi(requester, receiver);

    const pending = await findConnectionRow(recipient, sender);
    await pending.getByRole("button", { name: "Decline request" }).click();
    await waitForSuccessMessage(recipient, "Connection request declined.");
    await expect(personCard(recipient, sender)).toHaveCount(0);

    await requester.reload();
    await sendConnectionRequestByUi(requester, receiver);
    await recipient.reload();
    const inbox = recipient.getByRole("region", { name: "Requests to you" });
    await inbox.getByRole("article").filter({ hasText: sender }).getByRole("button", { name: "Accept request" }).click();
    await waitForSuccessMessage(recipient, "Connection accepted.");
    await expect(inbox.getByRole("article")).toHaveCount(0);

    const connected = recipient.getByRole("region", { name: "Connected people" }).getByRole("article").filter({ hasText: sender });
    await expect(connected.getByText("Connected", { exact: true })).toBeVisible();
    await expect(connected.getByRole("button", { name: "Report connection" })).toBeVisible();
    await connected.getByRole("button", { name: /Block/ }).click();
    await expect(connected.getByText("This ends any connection and contact sharing. You won’t see each other’s public jobs. Assigned jobs stay available.")).toBeVisible();
    await expect(connected.getByText("Blocking won’t send a report. Send your report first if you want to do both.")).toBeVisible();
    await connected.getByRole("button", { name: "Keep connection" }).click();
    await connected.getByRole("button", { name: /Block/ }).click();
    await connected.getByRole("button", { name: "Block person", exact: true }).click();
    await waitForSuccessMessage(recipient, "Person blocked.");
    await expect(connected).toHaveCount(0);

    await requester.reload();
    await requester.getByLabel("Find a person").fill(receiver);
    await requester.getByRole("button", { name: "Search people" }).click();
    await expect(requester.getByText(/No people found/)).toBeVisible();
  } finally {
    await Promise.all([requester.close(), recipient.close()]);
  }
});

test("web E2E jobs visibility: connections_only blocks non-connections", async ({ browser }) => {
  test.setTimeout(45_000);
  const seeker = makeUser("both");
  const provider = makeUser("both");
  const webBaseUrl = process.env.PW_WEB_BASE_URL ?? "http://localhost:3100";
  const seekerContext = await browser.newContext({ baseURL: webBaseUrl });
  const providerContext = await browser.newContext({ baseURL: webBaseUrl });
  const seekerPage = await seekerContext.newPage();
  const providerPage = await providerContext.newPage();
  const shortId = Date.now().toString(36).slice(-4);
  const title = `Connections only ${shortId}`;

  try {
    await registerByUi(seekerPage, seeker);
    const seekerUserId = await readCurrentUserId(seekerPage);

    await createJobByUi(seekerPage, {
      category: "plumber",
      locationText: "Kochi, Kakkanad",
      title,
      description: "Connections-only job posting for visibility access checks.",
      visibility: "connections_only"
    });

    await jobCard(seekerPage, title).getByRole("button", { name: "Manage job" }).click();
    await expect(seekerPage.getByRole("heading", { name: title, exact: true })).toBeVisible();
    await expect(seekerPage).toHaveURL(/\/jobs\/[0-9a-f-]{36}$/i);
    const jobPath = new URL(seekerPage.url()).pathname;

    await registerByUi(providerPage, provider);
    const providerUserId = await readCurrentUserId(providerPage);

    await openJobsSection(providerPage, "discover");
    await expect(
      jobCard(providerPage, title)
    ).toHaveCount(0);

    await providerPage.goto(jobPath);
    await expect(providerPage.getByRole("heading", { name: "Job unavailable" })).toBeVisible();
    await expect(providerPage.getByText(title, { exact: true })).toHaveCount(0);
    const jobReads = await providerPage.evaluate(() => performance.getEntriesByType("resource")
      .map((entry) => new URL(entry.name).pathname)
      .filter((path) => /^\/api(?:\/member)?\/jobs(?:\/|$)/.test(path))
      .map((path) => path.replace(/^\/api(?:\/member)?/, "")));
    expect(jobReads).toEqual([jobPath]);
    await sendConnectionRequestByUi(providerPage, seekerUserId);

    const seekerConnectionRow = await findConnectionRow(seekerPage, providerUserId);
    await seekerConnectionRow.getByRole("button", { name: "Accept" }).click();
    await waitForSuccessMessage(seekerPage, "Connection accepted.");

    await openJobsSection(providerPage, "discover");
    await providerPage.getByRole("button", { name: "Refresh jobs" }).click();

    const connectedJobRow = await poll(async () => {
      const card = jobCard(providerPage, title);
      return (await card.isVisible().catch(() => false)) ? card : undefined;
    }, 10_000);
    await expect(connectedJobRow).toBeVisible();
    await providerPage.goto(jobPath);
    await expect(providerPage.getByRole("heading", { name: title, exact: true })).toBeVisible();
    await providerPage.getByLabel("Message to the job poster").fill("I can complete this service through your trusted network.");
    await providerPage.getByRole("button", { name: "Submit application" }).click();
    await waitForSuccessMessage(providerPage, "Application submitted.");
  } finally {
    await seekerContext.close();
    await providerContext.close();
  }
});

test("web E2E booking lifecycle: apply -> accept -> in_progress -> completed -> payment -> closed", async ({
  page
}) => {
  test.setTimeout(45_000);
  const seeker = makeUser("seeker");
  const provider = makeUser("provider");
  const shortId = Date.now().toString(36).slice(-4);
  const jobTitle = `Booking E2E ${shortId}`;

  await registerByUi(page, seeker);
  await page.goto("/");
  await page.getByRole("main").getByRole("link", { name: "Post a job", exact: true }).click();
  await expect(page).toHaveURL(/\/jobs\/posted#post-new-job$/);
  await expect(page.getByRole("heading", { name: "Post a new job" })).toBeInViewport();
  await createJobByUi(page, {
    category: "electrician",
    locationText: "Kakkanad, Kochi",
    title: jobTitle,
    description: "Need an electrician to inspect repeated power trip in kitchen.",
    visibility: "public"
  });

  await signOutIfVisible(page);
  await registerByUi(page, provider);
  await openJobsSection(page, "discover");
  const publicJobCard = jobCard(page, jobTitle);
  await expect(publicJobCard).toBeVisible();
  await publicJobCard.getByRole("button", { name: "Apply for job" }).click();
  await page.getByLabel("Message to the job poster").fill("I can inspect and resolve this issue safely and promptly.");
  await page.getByRole("button", { name: "Submit application" }).click();
  await waitForSuccessMessage(page, "Application submitted.");

  await signOutIfVisible(page);
  await loginByUi(page, seeker);
  await openPostedJobDetail(page, jobTitle);
  await page.getByRole("button", { name: "Review assignment", exact: true }).first().click();
  await page.getByRole("button", { name: "Assign job", exact: true }).click();
  await waitForSuccessMessage(page, "Job assigned.");

  await signOutIfVisible(page);
  await loginByUi(page, provider);
  await openAssignedJobDetail(page, jobTitle);
  await page.getByRole("button", { name: "Start job" }).click();
  await waitForSuccessMessage(page, "Job started.");

  await signOutIfVisible(page);
  await loginByUi(page, seeker);
  await openPostedJobDetail(page, jobTitle);
  await page.getByRole("button", { name: "Mark work complete" }).click();
  await waitForSuccessMessage(page, "Work marked complete.");
  await page.getByRole("button", { name: "Mark as paid" }).click();
  await waitForSuccessMessage(page, "Payment marked as paid.");

  await signOutIfVisible(page);
  await loginByUi(page, provider);
  await openAssignedJobDetail(page, jobTitle);
  await page.getByRole("button", { name: "Confirm payment received" }).click();
  await waitForSuccessMessage(page, "Payment marked as received.");

  await signOutIfVisible(page);
  await loginByUi(page, seeker);
  await openPostedJobDetail(page, jobTitle);
  await page.getByRole("button", { name: "Close job" }).click();
  await waitForSuccessMessage(page, "Job closed.");
  await expect(page.getByText("closed").first()).toBeVisible();
});

test("TC-REL-004-A web rechecks the account after an interrupted deletion", async ({ page }) => {
  await registerByUi(page, makeUser("both"));
  await page.goto("/settings");
  await page.getByRole("link", { name: "Review account deletion" }).click();
  const confirmation = page.getByLabel("Type DELETE to confirm");
  const submit = page.getByRole("button", { name: "Permanently delete account" });
  await confirmation.fill("DELETE");
  await page.context().setOffline(true);
  try {
    await submit.click();
    await expect(page.getByRole("button", { name: "Reload account" })).toBeVisible();
    await expect(submit).toHaveCount(0);
    await expect(confirmation).toHaveCount(0);
  } finally {
    await page.context().setOffline(false);
  }
  await page.getByRole("button", { name: "Reload account" }).click();
  await expect(confirmation).toHaveValue("");
  await expect(submit).toBeDisabled();
});

test("web E2E verification lifecycle: submit -> admin review -> user notification TC-REL-004-A", async ({
  browser
}) => {
  test.setTimeout(45_000);
  test.skip(
    !process.env.E2E_ADMIN_USERNAME?.trim() || !process.env.E2E_ADMIN_PASSWORD?.trim(),
    "Set E2E_ADMIN_USERNAME and E2E_ADMIN_PASSWORD to run admin verification review."
  );
  const member = makeUser("both");
  const adminUser = readAdminPortalUser();
  const shortId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const reviewNote = `Verification approved in E2E ${shortId}`;
  const submissionNote = `Verification submit note ${member.username}-${shortId}`;

  const memberPage = await browser.newPage();
  const adminPage = await browser.newPage();

  try {
    await loginToAdminPortalByUi(adminPage, adminUser);
    await clickAdminNav(adminPage, "Verifications");
    await expect(adminPage.getByRole("heading", { name: /Review verification requests/i }).first()).toBeVisible({
      timeout: 10_000
    });
    await adminPage.getByRole("button", { name: /^All statuses$/i }).first().click();

    const memberSession = await registerByUi(memberPage, member);
    const memberUserId = memberSession.userId;

    await clickMainNav(memberPage, "Verify");
    const submitVerification = memberPage.getByRole("button", { name: "Submit verification request" });
    await expect(submitVerification).toBeDisabled();
    await memberPage
      .getByLabel("Choose private verification document")
      .setInputFiles("tests/playwright/fixtures/verification-document.png");
    await memberPage.getByRole("button", { name: "Upload private document" }).click();
    await expect(memberPage.getByText("1 private document ready to submit.", { exact: true })).toBeVisible();
    await memberPage.reload();
    await expect(memberPage.getByText("1 private document ready to submit.", { exact: true })).toBeVisible();
    await expect(submitVerification).toBeEnabled();
    await memberPage
      .getByLabel("Notes for the reviewer (optional)")
      .fill(submissionNote);
    // A disconnection before sending must lead to a status read before resubmission.
    await memberPage.context().setOffline(true);
    try {
      await submitVerification.click();
      await expect(memberPage.getByText(/Refresh verification to check its status/)).toBeVisible();
      await expect(submitVerification).toHaveCount(0);
      await memberPage.getByRole("button", { name: "Refresh verification" }).click();
      await expect(memberPage.getByText(/Couldn’t load your verification details/)).toBeVisible();
      await expect(submitVerification).toHaveCount(0);
    } finally {
      await memberPage.context().setOffline(false);
    }
    await memberPage.getByRole("button", { name: "Refresh verification" }).click();
    await expect(memberPage.getByLabel("Notes for the reviewer (optional)")).toHaveValue(submissionNote);
    await expect(memberPage.getByText("1 private document ready to submit.", { exact: true })).toBeVisible();
    await submitVerification.click();
    await waitForSuccessMessage(
      memberPage,
      "Request sent. Check this page for the review result."
    );
    await expect(memberPage.getByText("Pending review").first()).toBeVisible();

    await reviewVerificationByUi(
      adminPage,
      memberUserId,
      reviewNote,
      "approved"
    );

    await signOutIfVisible(memberPage);
    await loginByUi(memberPage, member);

    await clickMainNav(memberPage, "Alerts");
    await expect(memberPage.getByText(/Your profile is verified/i).first()).toBeVisible({ timeout: 10_000 });

    await clickMainNav(memberPage, "Verify");
    await expect(memberPage.getByText("Approved").first()).toBeVisible();
    await expect(memberPage.getByText(reviewNote).first()).toBeVisible();
  } finally {
    await memberPage.close();
    await adminPage.close();
  }
});

test("web E2E application lifecycle: withdrawal is final for an open job", async ({ page, browser }) => {
  test.setTimeout(45_000);
  const seeker = makeUser("seeker");
  const provider = makeUser("provider");
  const jobTitle = `Withdraw E2E ${Date.now().toString(36).slice(-5)}`;

  const newerTitle = `Assistant for ${jobTitle}`;
  const posterPage = await browser.newPage({ baseURL: process.env.PW_WEB_BASE_URL });
  try {
    await registerByUi(posterPage, seeker);
    await createJobByUi(posterPage, {
      category: "plumber",
      locationText: "12 Private Example Street",
      locationLabel: "Kochi",
      title: jobTitle,
      description: "Need a provider for a plumbing repair appointment.",
      visibility: "public"
    });
    await createJobByUi(posterPage, {
      category: "plumber", locationText: "Another private location", locationLabel: "Kochi",
      title: newerTitle, description: "Assist the repair crew with a plumbing appointment.", visibility: "public"
    });
  } finally {
    await posterPage.close();
  }

  await registerByUi(page, provider);
  await openJobsSection(page, "discover");
  const targetJobCard = page.locator("article").filter({ has: page.getByRole("heading", { name: jobTitle, exact: true }) });
  await expect(targetJobCard).toBeVisible();
  await page.getByLabel("City or district", { exact: true }).fill("Pune");
  await page.getByRole("button", { name: "Find jobs" }).click();
  await expect(targetJobCard).toHaveCount(0);
  await page.getByLabel("Keywords", { exact: true }).fill(jobTitle);
  await page.getByLabel("City or district", { exact: true }).fill("Cochin");
  await page.getByRole("button", { name: "Find jobs" }).click();
  await expect(targetJobCard).toContainText("Kochi");
  await expect(targetJobCard).not.toContainText("12 Private Example Street");
  const titles = page.locator("article h3");
  await expect(titles.first()).toHaveText(newerTitle);
  await page.getByLabel("Sort jobs").selectOption("recommended");
  await expect(titles.first()).toHaveText(jobTitle);
  await expect(targetJobCard).toContainText("Exact match");
  await page.getByRole("button", { name: "Browse all by newest" }).click();
  await expect(page.getByLabel("Sort jobs")).toHaveValue("newest");
  await expect(titles.first()).toHaveText(newerTitle);
  await expect(targetJobCard).toBeVisible();

  await targetJobCard.getByRole("link", { name: "View details", exact: true }).click();
  await expect(page.getByRole("heading", { name: jobTitle, level: 1 })).toBeVisible();
  const detailPath = new URL(page.url()).pathname;
  const message = page.getByLabel("Message to the job poster (optional)", { exact: true });
  await message.fill("abc");
  await page.getByRole("button", { name: "Submit application" }).click();
  await expect(page.getByText("Enter at least 4 characters, or leave the message blank.")).toBeVisible();
  await expect(message).toHaveValue("abc");
  await message.fill("");
  await page.getByRole("button", { name: "Submit application" }).click();
  await expect(page.getByRole("heading", { name: "Your application", exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Back to jobs" }).click();
  await expect(page.getByLabel("Keywords", { exact: true })).toHaveValue(jobTitle);
  await expect(page.getByLabel("City or district", { exact: true })).toHaveValue("Cochin");
  await expect(page.getByRole("heading", { name: newerTitle, exact: true })).toBeVisible();
  await expect(targetJobCard).toHaveCount(0);
  await page.getByRole("navigation", { name: "Job workspace sections" }).getByRole("link", { name: "My applications" }).click();
  await expect(targetJobCard.getByRole("button", { name: "Withdraw application" })).toBeVisible();

  await targetJobCard.getByRole("button", { name: "Withdraw application" }).click();
  await waitForSuccessMessage(page, "Application withdrawn.");
  await expect(targetJobCard.getByText(/Application withdrawn ·/)).toBeVisible();
  await openJobsSection(page, "discover");
  await page.reload();
  await expect(page.getByRole("heading", { name: "Discover jobs", exact: true })).toBeVisible();
  await expect(targetJobCard).toHaveCount(0);
  await page.goto(detailPath);
  await expect(page.getByText("Your application is withdrawn. Choose another job in Discover.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Submit application" })).toHaveCount(0);
});

test("web E2E owner can cancel a posted job before assignment TC-PRF-003-A", async ({ page }) => {
  test.setTimeout(30_000);
  const seeker = makeUser("seeker");
  const jobTitle = `Cancel E2E ${Date.now().toString(36).slice(-5)}`;

  await registerByUi(page, seeker);
  await createJobByUi(page, {
    category: "cleaner",
    locationText: "Pune",
    title: jobTitle,
    description: "Need help with a scheduled home cleaning service.",
    visibility: "public"
  });

  const postedCard = jobCard(page, jobTitle);
  await expect(postedCard).toBeVisible();
  await postedCard.getByRole("button", { name: "Manage job" }).click();
  await expect(page).toHaveURL(/\/jobs\/[0-9a-f-]{36}$/i);
  await expect(page.getByRole("heading", { name: jobTitle })).toBeVisible();
  const detailUrl = page.url();
  await page.getByRole("button", { name: "Review cancellation" }).click();
  await expect(page.getByText("Cancel this booking? Work on this booking will end.")).toBeVisible();
  await page.getByRole("button", { name: "Keep booking" }).click();
  await expect(page.getByText("Open for applications", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Cancel booking" })).toHaveCount(0);
  await page.getByRole("button", { name: "Review cancellation" }).click();
  await page.getByLabel("Cancel reason (optional)").fill("Schedule changed before an assignment was made.");
  await page.getByRole("button", { name: "Cancel booking" }).click();
  await waitForSuccessMessage(page, "Booking cancelled.");
  await expect(page.getByText("cancelled").first()).toBeVisible();
  await page.goto("/");
  const recent = page.getByRole("region", { name: "Recent jobs" });
  await expect(recent.getByRole("button", { name: "City match" })).toBeDisabled();
  await recent.getByRole("button", { name: "Active", exact: true }).click();
  await expect(recent.getByText("No active bookings in recent jobs")).toBeVisible();
  await recent.getByRole("button", { name: "All", exact: true }).click();
  const cancelled = recent.getByRole("article").filter({ hasText: jobTitle });
  await expect(cancelled).toContainText("cancelled");
  await cancelled.getByRole("link", { name: "View details" }).click();
  await expect(page).toHaveURL(detailUrl);
  await expect(page.getByRole("heading", { name: jobTitle })).toBeVisible();
});

async function postAndApply(owner: Page, worker: Page): Promise<string> {
  const title = `Tap inspection ${Date.now().toString(36)}`;
  await createJobByUi(owner, {
    category: "plumber", locationText: "Pune", title, visibility: "public",
    description: "Check the kitchen tap and inspect its fittings."
  });
  await applyToPosting(worker, title);
  return title;
}

async function applyToPosting(worker: Page, title: string) {
  await worker.goto("/jobs/discover");
  await jobCard(worker, title).getByRole("link", { name: "View details", exact: true }).click();
  await worker.getByRole("button", { name: "Submit application" }).click();
  await expect(worker.getByText(/Application submitted on/)).toBeVisible();
}

async function assignWorker(owner: Page, title: string, worker: E2eUser) {
  await openPostedJobDetail(owner, title);
  const card = owner.getByRole("article", { name: worker.username, exact: true });
  await card.getByRole("button", { name: "Review assignment" }).click();
  await card.getByRole("button", { name: "Assign job", exact: true }).click();
  await waitForSuccessMessage(owner, "Job assigned.");
  await expect(owner.getByRole("button", { name: "Review revocation" })).toBeVisible();
}

test("TC-APP-007-A cancellation ends the application and sends one private notice", async ({ browser, baseURL }) => {
  test.setTimeout(60_000);
  const owner = await browser.newPage({ baseURL });
  const worker = await browser.newPage({ baseURL });
  try {
    await registerByUi(owner, makeUser("seeker"));
    await registerByUi(worker, makeUser("provider"));
    const title = await postAndApply(owner, worker);
    await openPostedJobDetail(owner, title);
    await owner.getByRole("button", { name: "Add to shortlist" }).click();
    await expect(owner.getByRole("button", { name: "Remove from shortlist" })).toBeVisible();
    await worker.goto("/jobs/applications");
    await expect(worker.getByRole("button", { name: "Withdraw application" })).toBeVisible();
    await owner.getByRole("button", { name: "Review cancellation" }).click();
    await owner.getByLabel("Cancel reason (optional)").fill("Private fixture reason");
    await owner.getByRole("button", { name: "Cancel booking" }).click();
    await waitForSuccessMessage(owner, "Booking cancelled.");
    await expect(owner.locator("#job-applicants").getByText("Job cancelled", { exact: true })).toBeVisible();
    // A stale page must reconcile the conflict without losing the cancellation notice.
    await worker.getByRole("button", { name: "Withdraw application" }).click();
    await expect(worker.getByText(/^Job cancelled ·/)).toBeVisible();
    await expect(worker.getByRole("button", { name: "Withdraw application" })).toHaveCount(0);
    await expect(worker.getByTestId("nav-notifications-unread-badge")).toHaveText("1");
    await worker.goto("/notifications");
    await expect(worker.getByTestId("alerts-unread-count")).toHaveText("1 unread");
    await expect(worker.getByRole("heading", { name: "Job cancelled" })).toHaveCount(1);
    await expect(worker.getByText(/Private fixture reason|shortlist/i)).toHaveCount(0);
  } finally {
    await Promise.all([owner.close(), worker.close()]);
  }
});

test("TC-BKG-008-A revocation needs new applicants and keeps the other worker's result final", async ({ browser, baseURL }) => {
  test.setTimeout(75_000);
  const owner = await browser.newPage({ baseURL });
  const chosen = await browser.newPage({ baseURL });
  const other = await browser.newPage({ baseURL });
  const provider = makeUser("provider");
  try {
    await registerByUi(owner, makeUser("seeker"));
    await registerByUi(chosen, provider);
    await registerByUi(other, makeUser("provider"));
    const title = await postAndApply(owner, chosen);
    await applyToPosting(other, title);
    await assignWorker(owner, title, provider);
    await expect(owner.getByText(/You can revoke this assignment until/)).toBeVisible();
    await other.goto("/notifications");
    await expect(other.getByRole("heading", { name: "Application not selected" })).toHaveCount(1);
    await expect(other.getByText(provider.username)).toHaveCount(0);
    await owner.getByRole("button", { name: "Review revocation" }).click();
    await expect(owner.getByText(/need new applicants/i)).toBeVisible();
    await owner.getByRole("button", { name: "Revoke assignment", exact: true }).click();
    await expect(owner.getByText(/Job reopened. Wait for new applications/)).toBeVisible();
    await expect(owner.getByRole("button", { name: "Review assignment" })).toHaveCount(0);
    await owner.goto("/notifications");
    await expect(owner.getByText("Wait for new applications before assigning this job again.")).toBeVisible();
    await chosen.goto("/notifications");
    await expect(chosen.getByRole("heading", { name: "Assignment revoked" })).toHaveCount(1);
    for (const worker of [chosen, other]) {
      await worker.goto("/jobs/applications");
      await expect(worker.getByText(/^Application rejected ·/)).toBeVisible();
      await expect(worker.getByRole("button", { name: "Withdraw application" })).toHaveCount(0);
    }
  } finally {
    await Promise.all([owner.close(), chosen.close(), other.close()]);
  }
});

test("TC-ALT-006-A payment alerts and unread badges reconcile across accounts after offline retry", async ({ browser, baseURL }) => {
  test.setTimeout(90_000);
  const owner = await browser.newPage({ baseURL });
  const worker = await browser.newPage({ baseURL });
  const otherDevice = await browser.newPage({ baseURL });
  const provider = makeUser("provider");
  try {
    await registerByUi(owner, makeUser("seeker"));
    await registerByUi(worker, provider);
    const title = await postAndApply(owner, worker);
    await assignWorker(owner, title, provider);
    await owner.getByRole("button", { name: "Review revocation" }).click();
    await openAssignedJobDetail(worker, title);
    await worker.getByRole("button", { name: "Start job" }).click();
    await waitForSuccessMessage(worker, "Job started.");
    await owner.getByRole("button", { name: "Revoke assignment", exact: true }).click();
    await expect(owner.getByText(/This assignment changed or the time to revoke it ended/)).toBeVisible();
    await expect(owner.getByRole("button", { name: "Review revocation" })).toHaveCount(0);
    await owner.getByRole("button", { name: "Mark work complete" }).click();
    await waitForSuccessMessage(owner, "Work marked complete.");
    await owner.getByRole("button", { name: "Mark as paid" }).click();
    await waitForSuccessMessage(owner, "Payment marked as paid.");

    await loginByUi(otherDevice, provider);
    await otherDevice.setViewportSize({ width: 390, height: 844 });
    await otherDevice.emulateMedia({ colorScheme: "dark" });
    await worker.goto("/notifications");
    await otherDevice.goto("/notifications");
    const badge = worker.getByTestId("nav-notifications-unread-badge");
    const count = worker.getByTestId("alerts-unread-count");
    await expect(count).toHaveText("3 unread");
    await expect(badge).toHaveText("3");
    await expect(otherDevice.getByTestId("alerts-unread-count")).toHaveText("3 unread");
    for (const name of ["Work marked complete", "Owner marked payment as sent"]) {
      await expect(worker.getByRole("heading", { name, exact: true })).toHaveCount(1);
    }
    await worker.context().setOffline(true);
    try {
      await worker.getByRole("button", { name: "Refresh alerts" }).click();
      await expect(count).toHaveText("Unread count unavailable");
      await expect(badge).toHaveAccessibleName(/Unread count unavailable/);
      await otherDevice.getByRole("button", { name: "Mark as read", exact: true }).first().click();
      await expect(otherDevice.getByTestId("alerts-unread-count")).toHaveText("2 unread");
      expect(await otherDevice.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
    } finally {
      await worker.context().setOffline(false);
    }
    await worker.getByRole("button", { name: "Refresh alerts" }).click();
    await expect(count).toHaveText("2 unread");
    await expect(badge).toHaveText("2");
    await worker.getByRole("button", { name: "Mark all as read" }).click();
    await expect(count).toHaveText("0 unread");
    await expect(badge).toHaveCount(0);
    await otherDevice.getByRole("button", { name: "Refresh alerts" }).click();
    await expect(otherDevice.getByTestId("alerts-unread-count")).toHaveText("0 unread");
    await openAssignedJobDetail(worker, title);
    await worker.getByRole("button", { name: "Confirm payment received" }).click();
    await waitForSuccessMessage(worker, "Payment marked as received.");
    await owner.goto("/notifications");
    await expect(owner.getByRole("heading", { name: "Provider confirmed payment" })).toHaveCount(1);
    // Sign out from the hydrated inbox before navigating to the next account.
    await owner.getByRole("button", { name: "Sign out", exact: true }).click();
    await expect(owner.getByRole("link", { name: "Sign in", exact: true }).first()).toBeVisible();
    await expect(owner.getByRole("heading", { name: "Provider confirmed payment" })).toHaveCount(0);
    await registerByUi(owner, makeUser("both"));
    await owner.goto("/notifications");
    await expect(owner.getByTestId("alerts-unread-count")).toHaveText("0 unread");
    await expect(owner.getByTestId("nav-notifications-unread-badge")).toHaveCount(0);
    await expect(owner.getByRole("article")).toHaveCount(0);
  } finally {
    await Promise.all([owner.close(), worker.close(), otherDevice.close()]);
  }
});
