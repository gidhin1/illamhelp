import { expect, type Browser, type Page } from "@playwright/test";
import { localOrigin, requireLocalPage, requireLocalServices } from "./email-verification";
import { loginByUi, type MemberCredentials, UUID_PATTERN } from "./flow-helpers";
import { freshStaffCode } from "./staff-code";

export async function expectAssignmentRefused(owner: Page) {
  const review = owner.getByRole("button", { name: "Review assignment", exact: true });
  await review.click();
  const confirm = owner.getByRole("button", { name: "Assign job", exact: true });
  const [response] = await Promise.all([
    owner.waitForResponse(r => r.request().method() === "POST" && r.url().endsWith("/accept")),
    confirm.click()
  ]);
  expect(response.status()).toBe(409);
  expect((await response.json()).code).toBe("APPLICANT_NOT_ELIGIBLE");
  await expect(owner.getByText("You can’t assign this applicant right now. Choose another applicant or try again later.",
    { exact: true })).toBeVisible();
  await expect(owner.getByText(/Government ID|verification document/i)).toHaveCount(0);
  await expect(confirm).toHaveCount(0);
  await expect(review).toBeEnabled();
}

export async function checkPausedWorker(page: Page) {
  await expect(page.getByText("This booking is paused. Open Verify to check your request and submit a Government ID if needed.",
    { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Start job" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Report job", exact: true })).toBeEnabled();
  await page.getByRole("button", { name: "Review cancellation" }).click();
  await expect(page.getByRole("button", { name: "Cancel booking", exact: true })).toBeEnabled();
  await page.getByRole("button", { name: "Keep booking" }).click();
}

export async function openVerificationQueue(page: Page) {
  requireLocalServices();
  const username = process.env.E2E_ADMIN_USERNAME?.trim();
  const password = process.env.E2E_ADMIN_PASSWORD?.trim();
  if (!username || !password) throw new Error("Use the temporary E2E staff fixture for verification review.");

  const origin = localOrigin(process.env.PW_ADMIN_BASE_URL!);
  await page.goto(origin);
  await page.getByRole("link", { name: "Sign in", exact: true }).first().click();
  await expect(page.getByLabel("Username or email")).toBeVisible();
  requireLocalPage(page, origin);
  await page.getByLabel("Username or email").fill(username);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByLabel("Authenticator code").fill(await freshStaffCode());
  await page.getByRole("main").getByRole("button", { name: "Sign in", exact: true }).click();
  await page.getByRole("link", { name: "Verifications", exact: true }).first().click();
  await expect(page.getByRole("heading", { name: "Review verification requests" })).toBeVisible();
  requireLocalPage(page, origin);
}

export async function confirmVerificationPhoto(page: Page) {
  const photo = page.getByRole("checkbox", { name: /^Photo 1 · .*68 bytes/ });
  const submit = page.getByRole("button", { name: "Submit verification request" });
  await expect(photo).toBeVisible();
  await expect(photo).not.toBeChecked();
  await expect(submit).toBeDisabled();
  await photo.check();
  await expect(page.getByText("1 document selected · 68 bytes", { exact: true })).toBeVisible();
  await expect(submit).toBeDisabled();
  await page.getByRole("checkbox", { name: /I’ve reviewed these documents/ }).check();
  await expect(submit).toBeEnabled();
}

export async function submitGovernmentId(page: Page, memberUserId: string) {
  requireLocalPage(page, process.env.PW_WEB_BASE_URL!);
  const [response] = await Promise.all([
    page.waitForResponse(r => r.request().method() === "POST" && r.url().endsWith("/profiles/me/verification")),
    page.getByRole("button", { name: "Submit verification request" }).click()
  ]);
  expect(response.ok()).toBe(true);
  const { id, userId, documentType } = await response.json();
  expect(userId).toBe(memberUserId);
  expect(documentType).toBe("government_id");
  expect(id).toMatch(UUID_PATTERN);
  return id as string;
}

export async function reviewVerificationByUi(
  page: Page,
  memberUserId: string,
  requestId: string,
  reviewNote: string,
  decision: "approved" | "rejected",
  timeoutMs = 10_000
): Promise<void> {
  await page.getByTestId("verification-queue-search").fill(memberUserId);
  const queueItem = page.getByRole("region", { name: "Verification requests" })
    .getByTestId(`verification-review-${requestId}`).filter({ hasText: memberUserId });
  await expect(queueItem).toHaveCount(1, { timeout: timeoutMs });
  await queueItem.click();
  const review = page.getByTestId("verification-review-panel");
  await expect(review.getByText(requestId, { exact: true })).toBeVisible();
  await expect(review.getByText(memberUserId).first()).toBeVisible();
  await expect(review.getByRole("heading", { name: "Government ID", exact: true })).toBeVisible();
  const open = review.getByRole("button", { name: "Preview document", exact: true });
  const screening = review.getByText("This document has no safe preview. Check the request again when screening is complete.");
  const preview = review.getByRole("img", { name: "Private verification document preview" });
  await open.click();
  // A queued upload can still be screening. Retry only the read, never the decision.
  await expect(async () => {
    if (await screening.isVisible()) await open.click();
    await expect(preview).toHaveJSProperty("naturalWidth", 1, { timeout: 1_500 });
  }).toPass({ timeout: 20_000, intervals: [500, 1_000, 2_000] });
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

// Use a separate web sign-in even for Expo workers. This keeps the original
// booking open while the member uploads and staff reviews the new document.
export async function approveBookingWorker(browser: Browser, credentials: MemberCredentials, renewing = false) {
  requireLocalServices();
  const viewport = { width: 1440, height: 900 };
  const member = await browser.newPage({ baseURL: localOrigin(process.env.PW_WEB_BASE_URL!), viewport });
  const staff = await browser.newPage({ viewport });
  try {
    const { userId } = await loginByUi(member, credentials);
    await member.goto("/verification");
    requireLocalPage(member, process.env.PW_WEB_BASE_URL!);
    const submit = member.getByRole("button", { name: "Submit verification request" });
    if (renewing) {
      await expect(member.getByText("New ID needed for bookings")).toBeVisible();
      await expect(member.getByRole("radio")).toHaveCount(1);
    }
    await expect(member.getByRole("radio", { name: "Government ID" })).toBeChecked();
    await expect(submit).toBeDisabled();
    await member.getByLabel("Choose private verification document")
      .setInputFiles("tests/playwright/fixtures/verification-document.png");
    await member.getByRole("button", { name: "Upload private document" }).click();
    await confirmVerificationPhoto(member);
    const requestId = await submitGovernmentId(member, userId);
    await expect(member.getByText("Pending review", { exact: true })).toBeVisible();

    await openVerificationQueue(staff);
    await reviewVerificationByUi(staff, userId, requestId, "Government ID reviewed for the booking test.", "approved");
    await member.getByRole("button", { name: "Refresh verification" }).click();
    await expect(member.getByText("Approved", { exact: true })).toBeVisible();

    // Preserve unrelated unread notices and the exact booking alert counts.
    await member.goto("/notifications");
    const receipt = member.getByRole("article").filter({ hasText: "Your profile is verified" });
    await receipt.getByRole("button", { name: "Mark as read", exact: true }).click();
    await expect(receipt).not.toContainText("Unread");
    await expect(receipt.getByRole("button")).toHaveCount(0);
  } finally {
    await Promise.all([member.close(), staff.close()]);
  }
}
