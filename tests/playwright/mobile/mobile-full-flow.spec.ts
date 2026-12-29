import { expect, Page, test } from "@playwright/test";
import { makeUser } from "../utils/flow-helpers";
import { completeMobileRegistration, registerAccount } from "../utils/mobile-registration";
import { approveBookingWorker, expectAssignmentRefused } from "../utils/worker-verification";

async function openDrawer(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Open navigation menu" }).click();
  await expect(page.getByRole("button", { name: "Close navigation menu" })).toBeVisible();
}

async function openJobsSubmenu(page: Page): Promise<void> {
  const postedItem = page.getByTestId("drawer-nav-jobs-posted");
  if (!(await postedItem.isVisible())) {
    await page.getByTestId("drawer-nav-jobs-toggle").click();
  }
  await expect(postedItem).toBeVisible();
}

test("mobile full flow covers primary functional routes from authenticated shell", async ({ page }) => {
  await registerAccount(page);

  await openDrawer(page);
  await page.getByTestId("drawer-nav-people").click();
  await expect(page.getByText("Find members, discover workers and respond to invitations.")).toBeVisible();
  await page.getByTestId("connections-search-submit").click();
  await expect(page.getByTestId("connections-search-error")).toContainText(
    "Enter a name or member ID."
  );

  await openDrawer(page);
  await page.getByTestId("drawer-nav-alerts").click();
  await expect(page.getByText("Your alerts")).toBeVisible();
  await expect(page.getByTestId("notifications-filter-toggle")).toBeVisible();

  await page.getByTestId("tab-privacy").click();
  await expect(page.getByRole("heading", { name: "Contact sharing", exact: true })).toBeVisible();
  await page.getByTestId("consent-view-ask").click();
  await expect(page.getByTestId("consent-request-submit")).toBeVisible();

  await page.getByTestId("tab-jobs-discover").click();
  await openDrawer(page);
  await openJobsSubmenu(page);
  await page.getByTestId("drawer-nav-jobs-posted").click();
  await expect(page.getByText("Post jobs, review applicants, and manage your bookings.")).toBeVisible();
  await expect(page.getByText("Create job", { exact: true })).toBeVisible();

  await openDrawer(page);
  await openJobsSubmenu(page);
  await page.getByTestId("drawer-nav-jobs-assigned").click();
  await expect(
    page.getByText("See the jobs assigned to you and track their progress.")
  ).toBeVisible();

  await openDrawer(page);
  await openJobsSubmenu(page);
  await page.getByTestId("drawer-nav-jobs-discover").click();
  await expect(page.getByText("Discover work")).toBeVisible();
});

async function jobWithApplicant(owner: Page, worker: Page, address = "Pune") {
  const title = `Repair sink ${Date.now().toString(36)}`;
  const member = makeUser("both");
  const ownerId = await registerAccount(owner, member);
  const { password } = member;
  await owner.getByTestId("home-post-job").click();
  await owner.getByLabel("Category").fill("plumber");
  await owner.getByLabel("Title").fill(title);
  await owner.getByLabel("Description").fill("Repair a leaking kitchen sink.");
  await owner.getByLabel("Location", { exact: true }).fill(address);
  await owner.getByLabel("Public city or district (optional)", { exact: true }).fill("Pune");
  await owner.getByRole("button", { name: "Post job" }).click();
  await expect(owner.getByText("Job posted.")).toBeVisible();

  const applicant = makeUser("both");
  await registerAccount(worker, applicant);
  await worker.getByTestId("tab-jobs-discover").click();
  await worker.getByLabel("Keywords").fill(title);
  await worker.getByRole("button", { name: "Find jobs" }).click();
  const job = worker.getByTestId(/^jobs-inventory-/).filter({ hasText: title });
  await job.getByRole("button", { name: "View job details" }).click();
  await worker.getByRole("button", { name: "Apply for job" }).click();
  await expect(worker.getByText(/You can apply now. You need an approved Government ID/)).toBeVisible();
  await worker.getByRole("button", { name: "Submit application" }).click();
  await expect(worker.getByText("Application submitted.", { exact: true })).toBeVisible();

  await owner.getByTestId("jobs-posted-review").click();
  await expect(owner.getByText("Only you can see your shortlist. Applicants won’t be notified.")).toBeVisible();
  return { ownerId, password, title, applicant };
}

async function assignApplicant(owner: Page) {
  await owner.getByRole("button", { name: "Review assignment" }).click();
  await owner.getByRole("button", { name: "Assign job", exact: true }).click();
  await expect(owner.getByTestId("jobs-action-success-banner")).toHaveText("Job assigned.");
  await expect(owner.getByTestId("jobs-revoke-deadline")).toContainText("Revoke before work starts");
}

async function openAlerts(page: Page, count: number) {
  await openDrawer(page);
  await expect(page.getByTestId("alerts-badge")).toHaveText(String(count));
  await page.getByTestId("drawer-nav-alerts").click();
  await expect(page.getByTestId("notifications-unread-count")).toHaveText(`${count} unread`);
}

test("TC-APP-007-A mobile cancellation resolves shortlisted applications and alerts the applicant", async ({ page: owner, browser, baseURL }) => {
  test.setTimeout(90_000);
  const worker = await browser.newPage({ baseURL, colorScheme: "dark" });
  try {
    const { ownerId } = await jobWithApplicant(owner, worker);
    await owner.getByRole("button", { name: "Add to shortlist" }).click();
    await expect(owner.getByRole("button", { name: "Remove from shortlist" })).toBeVisible();
    await openDrawer(worker);
    await openJobsSubmenu(worker);
    await worker.getByTestId("drawer-nav-jobs-applications").click();
    await expect(worker.getByText(/^\u2068Application submitted\u2069 · \u2068/)).toBeVisible();

    await owner.getByRole("button", { name: "Review cancellation" }).click();
    await owner.getByRole("button", { name: "Cancel booking", exact: true }).click();
    await expect(owner.getByTestId(/^jobs-applicant-card-/)).toContainText("Job cancelled");
    await expect(owner.getByRole("button", { name: "Remove from shortlist" })).toHaveCount(0);
    const withdraw = worker.getByRole("button", { name: "Withdraw application" });
    await withdraw.click();
    await expect(worker.getByTestId("jobs-action-error-banner")).toContainText("This application changed");
    await expect(worker.getByText(/^\u2068Job cancelled\u2069 · \u2068/)).toBeVisible();
    await expect(withdraw).toHaveCount(0);
    await openAlerts(worker, 1);
    const alert = worker.getByTestId(/^notifications-item-/);
    await expect(alert).toContainText("Job cancelled");
    await expect(alert).not.toContainText(ownerId);
    await expect(alert).not.toContainText(/shortlist/i);
    await alert.getByRole("button", { name: "View my applications" }).click();
    await expect(worker.getByText(/^\u2068Job cancelled\u2069 · \u2068/)).toBeVisible();
  } finally {
    await worker.close();
  }
});

test("TC-BKG-008-A TC-APP-008-A TC-JOB-004-A mobile revocation reopens the job for fresh applications only", async ({ page: owner, browser, baseURL }) => {
  test.setTimeout(90_000);
  const worker = await browser.newPage({ baseURL });
  try {
    const address = "Flat 17, Example Street, Pune";
    const { applicant, title } = await jobWithApplicant(owner, worker, address);
    await expect(worker.getByText(address)).toHaveCount(0);
    await expectAssignmentRefused(owner);
    await approveBookingWorker(browser, applicant);
    await assignApplicant(owner);
    await worker.getByRole("button", { name: "Refresh job details" }).click();
    await worker.getByTestId("job-address-open").click();
    await expect(worker.getByTestId("job-address")).toContainText("isn’t shared with you");
    await expect(worker.getByText(address)).toHaveCount(0);
    await owner.getByTestId("job-address-open").click();
    await expect(owner.getByTestId("job-address")).toContainText(title);
    await expect(owner.getByTestId("job-address-value")).toHaveText(address);
    await owner.getByRole("button", { name: "Share job address", exact: true }).click();
    await expect(owner.getByRole("button", { name: "Stop sharing job address" })).toBeVisible();
    await worker.getByTestId("job-address-open").click();
    await expect(worker.getByTestId("job-address-value")).toHaveText(address);
    await worker.getByTestId("job-address-hide").click();
    await expect(worker.getByText(address)).toHaveCount(0);
    await owner.getByRole("button", { name: "Stop sharing job address" }).click();
    await expect(owner.getByRole("button", { name: "Share job address", exact: true })).toBeVisible();
    await worker.getByTestId("job-address-open").click();
    await expect(worker.getByTestId("job-address")).toContainText("isn’t shared with you");
    await expect(worker.getByText(address)).toHaveCount(0);
    await owner.getByRole("button", { name: "Review revocation" }).click();
    await expect(owner.getByText(/need new applicants/)).toBeVisible();
    await owner.getByRole("button", { name: "Revoke assignment", exact: true }).click();
    await expect(owner.getByText(/Job reopened. Wait for new applications/)).toBeVisible();
    await expect(owner.getByTestId(/^jobs-applicant-card-/)).toContainText("rejected");
    await expect(owner.getByRole("button", { name: "Review assignment" })).toHaveCount(0);
    await expect(owner.getByTestId("jobs-revoke-deadline")).toHaveCount(0);
    await openAlerts(owner, 3);
    await expect(owner.getByText("Wait for new applications before assigning this job again.")).toBeVisible();
    await openAlerts(worker, 2);
    await expect(worker.getByText("Assignment revoked")).toBeVisible();
  } finally {
    await worker.close();
  }
});

test("TC-ALT-006-A TC-BKG-008-A mobile stale revocation, cross-session reads, offline recovery and account switch", async ({ page: owner, browser, baseURL }) => {
  test.setTimeout(120_000);
  const worker = await browser.newPage({ baseURL });
  const other = await browser.newPage({ baseURL, colorScheme: "dark" });
  try {
    const { ownerId, password, applicant } = await jobWithApplicant(owner, worker);
    await approveBookingWorker(browser, applicant);
    await other.goto("/");
    await other.getByRole("button", { name: "Decline analytics" }).click();
    await other.getByTestId("auth-login-username").fill(ownerId);
    await other.getByTestId("auth-login-password").fill(password);
    await other.getByTestId("auth-login-submit").click();
    await expect(other.getByTestId("home-post-job")).toBeVisible();
    await openAlerts(other, 1);
    await other.getByRole("button", { name: "Review applicants" }).click();
    await other.getByRole("button", { name: "Review cancellation" }).click();
    await assignApplicant(owner);
    // A confirmation opened when the post had no worker cannot cancel this assignment.
    await other.getByRole("button", { name: "Cancel booking", exact: true }).click();
    await expect(other.getByTestId("jobs-action-error-banner")).toContainText("This booking changed");
    await expect(other.getByTestId("jobs-revoke-deadline")).toBeVisible();
    await owner.getByRole("button", { name: "Review revocation" }).click();
    await worker.getByRole("button", { name: "Refresh job details" }).click();
    await worker.getByRole("button", { name: "Start job" }).click();
    await expect(worker.getByText("Job started.", { exact: true })).toBeVisible();
    await owner.getByRole("button", { name: "Revoke assignment", exact: true }).click();
    await expect(owner.getByTestId("jobs-action-error-banner")).toContainText("The assignment changed");
    await expect(owner.getByText("Work in progress", { exact: true })).toBeVisible();
    await expect(owner.getByRole("button", { name: "Review revocation" })).toHaveCount(0);

    await openAlerts(other, 3);
    await openAlerts(owner, 3);
    await owner.getByRole("button", { name: "Mark as read", exact: true }).first().click();
    await expect(owner.getByTestId("notifications-unread-count")).toHaveText("2 unread");
    await other.context().setOffline(true);
    try {
      await other.getByTestId("notifications-refresh").click();
      await expect(other.getByTestId("notifications-unread-count")).toHaveText("Unread count unavailable");
      await openDrawer(other);
      await expect(other.getByTestId("alerts-badge-unavailable")).toBeVisible();
      await other.getByRole("button", { name: "Close navigation menu" }).click();
    } finally {
      await other.context().setOffline(false);
    }
    await other.getByRole("button", { name: "Retry alerts" }).click();
    await expect(other.getByTestId("notifications-unread-count")).toHaveText("2 unread");
    const markRead = other.getByRole("button", { name: "Mark as read", exact: true });
    await expect(markRead).toHaveCount(2);
    await owner.getByTestId("notifications-mark-all").click();
    await expect(owner.getByTestId("notifications-unread-count")).toHaveText("0 unread");
    await other.getByTestId("notifications-refresh").click();
    await expect(other.getByTestId("notifications-unread-count")).toHaveText("0 unread");
    await expect(markRead).toHaveCount(0);

    await owner.getByRole("button", { name: "Open posted jobs" }).click();
    await owner.getByRole("button", { name: "Mark work complete" }).click();
    await owner.getByRole("button", { name: "Mark as paid" }).click();
    await expect(owner.getByText("Payment marked as paid.", { exact: true })).toBeVisible();
    await openAlerts(worker, 3);
    await expect(worker.getByText("Work marked complete", { exact: true })).toBeVisible();
    const payment = worker.getByTestId(/^notifications-item-/).filter({ hasText: "Owner marked payment as sent" });
    await payment.getByRole("button", { name: "View assigned jobs" }).click();
    await worker.getByRole("button", { name: "View job details" }).click();
    await worker.getByRole("button", { name: "Confirm payment received" }).click();
    await expect(worker.getByText("Payment marked as received.", { exact: true })).toBeVisible();
    await other.getByTestId("notifications-refresh").click();
    await expect(other.getByTestId("notifications-unread-count")).toHaveText("1 unread");
    await expect(other.getByText("Provider confirmed payment", { exact: true })).toBeVisible();

    await openDrawer(other);
    await other.getByTestId("drawer-signout").click();
    await other.getByRole("tab", { name: "Create account" }).click();
    await completeMobileRegistration(other, makeUser("both"));
    await openDrawer(other);
    await other.getByTestId("drawer-nav-alerts").click();
    await expect(other.getByTestId("notifications-unread-count")).toHaveText("0 unread");
    await expect(other.getByTestId("notifications-empty")).toContainText("No alerts yet");
    await expect(other.getByTestId(/^notifications-item-/)).toHaveCount(0);
  } finally {
    await Promise.all([worker.close(), other.close()]);
  }
});

test("TC-APP-006-A mobile owners can retry and filter a private shortlist while the applicant can still withdraw", async ({ browser, baseURL }) => {
  test.setTimeout(90_000);
  const owner = await browser.newPage({ baseURL, colorScheme: "dark" });
  const worker = await browser.newPage({ baseURL, colorScheme: "light" });
  try {
    await jobWithApplicant(owner, worker);
    const add = owner.getByRole("button", { name: "Add to shortlist", exact: true });
    const remove = owner.getByRole("button", { name: "Remove from shortlist", exact: true });
    const shortlist = owner.getByRole("button", { name: "Shortlist", exact: true });
    await expect(add).toBeEnabled();
    await owner.context().setOffline(true);
    try {
      await add.click();
      await expect(owner.getByText(/Couldn’t confirm this change/)).toBeVisible();
      await expect(remove).toHaveCount(0);
    } finally {
      await owner.context().setOffline(false);
    }
    await add.click();
    await expect(remove).toBeVisible();
    await shortlist.click();
    await expect(owner.getByTestId("jobs-applicants-count")).toHaveText("Showing 1 of 1 shortlisted applicant");
    await remove.click();
    await expect(owner.getByTestId("jobs-applicants-empty")).toContainText("Your shortlist is empty");
    await owner.getByRole("button", { name: "All applicants" }).click();
    await add.click();
    await expect(remove).toBeVisible();
    await shortlist.click();
    await expect(owner.getByTestId("jobs-applicants-count")).toHaveText("Showing 1 of 1 shortlisted applicant");
    // A rejected reason is a correctable input error. Keep both draft and filter.
    const reason = owner.getByLabel("Decision reason (optional)", { exact: true });
    await reason.fill("x");
    await owner.getByRole("button", { name: "Reject applicant" }).click();
    const actionError = owner.getByTestId("jobs-action-error-banner");
    await expect(actionError).toBeVisible();
    await expect(actionError).not.toContainText("This application may have changed");
    await expect(reason).toHaveValue("x");
    await expect(owner.getByTestId("jobs-applicants-count")).toHaveText("Showing 1 of 1 shortlisted applicant");
    await reason.clear();
    await owner.getByRole("button", { name: "Review assignment" }).click();
    const assign = owner.getByRole("button", { name: "Assign job", exact: true });
    await expect(assign).toBeEnabled();

    await openDrawer(worker);
    await worker.getByTestId("drawer-nav-alerts").click();
    await expect(worker.getByTestId("notifications-empty")).toContainText("No alerts yet");
    await openDrawer(worker);
    await openJobsSubmenu(worker);
    await worker.getByTestId("drawer-nav-jobs-applications").click();
    await expect(worker.getByText(/^\u2068Application submitted\u2069 · \u2068/)).toBeVisible();
    await expect(worker.getByText(/shortlist/i)).toHaveCount(0);
    await worker.getByRole("button", { name: "View job details" }).click();
    await expect(worker.getByText("Application submitted", { exact: true })).toBeVisible();
    await expect(worker.getByText(/shortlist/i)).toHaveCount(0);
    await worker.getByRole("button", { name: "Withdraw application" }).click();
    await expect(worker.getByText("Application withdrawn.", { exact: true })).toBeVisible();

    // The owner still has a confirmation open. A late assignment must never undo withdrawal.
    await assign.click();
    await expect(actionError).toContainText("This application may have changed");
    await expect(assign).toHaveCount(0);
    await expect(owner.getByTestId("jobs-applicants-empty")).toContainText("Your shortlist is empty");
    await owner.getByRole("button", { name: "All applicants" }).click();
    await expect(owner.getByTestId(/^jobs-applicant-card-/)).toContainText("withdrawn");
    await expect(add).toHaveCount(0);
    await expect(remove).toHaveCount(0);
  } finally {
    await Promise.all([owner.close(), worker.close()]);
  }
});

test("mobile settings change appearance and open Help and FAQ before signing out", async ({ page }) => {
  await registerAccount(page);

  await openDrawer(page);
  await page.getByTestId("drawer-nav-settings").click();
  await expect(page.getByText("Account settings")).toBeVisible();
  await expect(page.getByRole("button", { name: "Manage contact sharing" })).toBeVisible();
  const dark = page.getByRole("button", { name: "Dark", exact: true });
  const darkLabel = dark.getByText("Dark", { exact: true });
  const before = await darkLabel.evaluate(label => getComputedStyle(label).color);
  await dark.click();
  await expect(darkLabel).not.toHaveCSS("color", before);
  const activeColor = await darkLabel.evaluate(label => getComputedStyle(label).color);
  await expect(page.getByTestId("settings-analytics-status")).toHaveText("Analytics off");

  await openDrawer(page);
  await page.getByTestId("drawer-nav-help").click();
  await expect(page.getByRole("heading", { name: "Help center" })).toBeVisible();
  await page.getByTestId("legal-tab-faq").click();
  const search = page.getByTestId("legal-faq-search");
  await search.fill("noquestionsmatchthis");
  await expect(page.getByText(/No matching questions/)).toBeVisible();
  await page.getByTestId("legal-faq-clear").click();
  await expect(search).toHaveValue("");
  await expect(page.getByText("Can other users see my phone number or address?")).toBeVisible();
  await openDrawer(page);
  await page.getByTestId("drawer-nav-settings").click();
  await expect(darkLabel).toHaveCSS("color", activeColor);

  await openDrawer(page);
  await page.getByTestId("drawer-signout").click();
  await expect(page.getByRole("tab", { name: "Sign in" })).toBeVisible();
});

test("TC-REL-004-A mobile offers sign-out after an interrupted deletion", async ({ page }) => {
  await registerAccount(page);
  await openDrawer(page);
  await page.getByTestId("drawer-nav-settings").click();
  await page.getByTestId("settings-deletion-open").click();
  await page.getByTestId("settings-deletion-confirmation").fill("DELETE");
  await page.context().setOffline(true);
  try {
    await page.getByTestId("settings-deletion-submit").click();
    await expect(page.getByTestId("settings-deletion-recheck")).toBeVisible();
    await expect(page.getByTestId("settings-deletion-submit")).toHaveCount(0);
    await expect(page.getByTestId("settings-deletion-confirmation")).toHaveCount(0);
  } finally {
    await page.context().setOffline(false);
  }
  await page.getByTestId("settings-deletion-recheck").click();
  await expect(page.getByRole("tab", { name: "Sign in" })).toBeVisible();
});

test("mobile verification route supports doc-type switching and refresh interactions", async ({ page }) => {
  await registerAccount(page);

  await openDrawer(page);
  await page.getByTestId("drawer-nav-verify").click();
  await expect(page.getByText("Verify your profile")).toBeVisible();

  const business = page.getByRole("radio", { name: "Business licence" });
  const utility = page.getByRole("radio", { name: "Utility bill" });
  const unselected = await utility.evaluate(option => getComputedStyle(option).backgroundColor);
  await business.click();
  await expect(business).not.toHaveCSS("background-color", unselected);

  await utility.click();
  await expect(utility).not.toHaveCSS("background-color", unselected);
  await expect(business).toHaveCSS("background-color", unselected);

  await page.getByTestId("verification-refresh").click();
  await expect(page.getByTestId("verification-submit")).toBeVisible();
});


async function inviteMember(sender: Page, recipient: Page, customId?: string) {
  const senderId = await registerAccount(sender);
  const member = makeUser("both");
  if (customId) member.username = customId;
  const handle = await registerAccount(recipient, member);
  await openDrawer(sender);
  await sender.getByTestId("drawer-nav-people").click();
  await sender.getByTestId("connections-target-user-id").fill(handle);
  await sender.getByTestId("connections-search-submit").click();
  await sender.getByTestId(`connections-match-request-${handle}`).click();
  await expect(sender.getByText("Your connection request is pending.", { exact: true })).toBeVisible();
  await openDrawer(recipient);
  await recipient.getByTestId("drawer-nav-people").click();
  return { handle, senderId };
}

async function acceptInvitation(recipient: Page): Promise<void> {
  await recipient.getByRole("button", { name: "Accept request" }).click();
  await expect(recipient.getByText("Connection accepted.", { exact: true })).toBeVisible();
  await expect(recipient.getByRole("button", { name: "Accept request" })).toHaveCount(0);
}

test("mobile People keeps an incoming invitation actionable during an empty worker search", async ({ browser }) => {
  test.slow();
  const sender = await browser.newPage();
  const recipient = await browser.newPage();
  try {
    await inviteMember(sender, recipient);
    await recipient.getByRole("button", { name: "Worker directory" }).click();
    await recipient.getByTestId("connections-search-submit").click();
    await expect(recipient.getByTestId("connections-search-error")).toContainText("Enter a service or area.");
    await recipient.getByTestId("connections-target-user-id").fill("missing_service_p08");
    await recipient.getByTestId("connections-search-submit").click();
    await expect(recipient.getByText("No workers found. Try another service or area.")).toBeVisible();
    await acceptInvitation(recipient);
  } finally {
    await Promise.all([sender.close(), recipient.close()]);
  }
});

test("TC-CON-003-A both members see a final contact decision and cannot approve a withdrawn request", async ({ browser, baseURL }) => {
  test.setTimeout(90_000);
  const requester = await browser.newPage({ baseURL, colorScheme: "light" });
  const owner = await browser.newPage({ baseURL, colorScheme: "dark" });
  try {
    const { handle } = await inviteMember(requester, owner);
    await acceptInvitation(owner);

    for (const decision of ["decline", "withdraw"] as const) {
      const withdrawing = decision === "withdraw";
      const actor = withdrawing ? requester : owner;
      const status = withdrawing ? "Withdrawn" : "Declined";
      const purpose = withdrawing ? "Coordinate a second visit" : "Arrange a first visit";
      await requester.getByTestId("tab-privacy").click();
      await requester.getByTestId("consent-view-ask").click();
      await requester.getByTestId(`consent-request-owner-${handle}`).click();
      await requester.getByLabel("Why you need this", { exact: true }).fill(purpose);
      await requester.getByTestId("consent-request-submit").click();
      await expect(requester.getByTestId("consent-success-banner")).toHaveText("Contact request sent.");

      await owner.getByTestId("tab-privacy").click();
      await owner.getByTestId("consent-view-requests").click();
      await expect(owner.getByText(purpose, { exact: true })).toBeVisible();
      await expect(owner.getByRole("button", { name: /^Withdraw request/ })).toHaveCount(0);
      await expect(requester.getByRole("button", { name: /^Decline request/ })).toHaveCount(0);
      await owner.getByRole("button", { name: /^Review request from / }).click();
      await expect(owner.getByRole("checkbox", { name: "Share Phone number" })).toBeChecked();
      await expect(owner.getByRole("checkbox", { name: "Share Email address" })).toHaveCount(0);
      await expect(owner.getByText(purpose, { exact: true })).toBeVisible();
      await expect(owner.getByTestId("consent-grant-purpose")).toHaveCount(0);
      const resolve = actor.getByRole("button", { name: withdrawing ? /^Withdraw request to / : /^Decline request from / });
      await resolve.click();
      await actor.getByTestId(`consent-${decision}-cancel`).click();
      await resolve.click();
      const confirm = actor.getByTestId(`consent-${decision}-confirm`);
      if (withdrawing) {
        await actor.context().setOffline(true);
        try {
          await confirm.click();
          await expect(actor.getByTestId("consent-error-banner")).toContainText("try again with the same details");
          await expect(actor.getByTestId("consent-success-banner")).toHaveCount(0);
          await expect(confirm).toBeEnabled();
        } finally {
          await actor.context().setOffline(false);
        }
      }
      await confirm.click();
      await expect(actor.getByTestId("consent-success-banner")).toHaveText(withdrawing ? "Request withdrawn." : "Request declined.");
      if (withdrawing) {
        await owner.getByTestId("consent-grant-submit").click();
        await expect(owner.getByTestId("consent-error-banner")).toContainText("This request has changed");
        await expect(owner.getByTestId("consent-grant-submit")).toHaveCount(0);
      }

      for (const member of [requester, owner]) {
        // Reopen Privacy to read the server result in each independent session.
        await member.getByTestId("tab-jobs-discover").click();
        await member.getByTestId("tab-privacy").click();
        await member.getByTestId("consent-view-history").click();
        const row = member.getByTestId(/^consent-history-request-/).filter({ hasText: purpose });
        await expect(row).toHaveCount(1);
        await expect(row).toContainText(new RegExp(status + " .*\\d{1,2}:\\d{2}"));
        await expect(member.getByText(/^Shared details ·/)).toHaveCount(0);
        await member.getByTestId("tab-jobs-discover").click();
      }
    }
  } finally {
    await Promise.all([requester.close(), owner.close()]);
  }
});

test("TC-CON-006-A TC-PRF-006-A TC-CON-009-A TC-PRF-009-A mobile reviews shared edits and shows only granted details through revocation", async ({ browser, baseURL }) => {
  test.setTimeout(90_000);
  const requester = await browser.newPage({ baseURL, colorScheme: "light", timezoneId: "Asia/Kolkata" });
  const owner = await browser.newPage({ baseURL, colorScheme: "dark", timezoneId: "UTC" });
  try {
    const { handle, senderId } = await inviteMember(requester, owner, makeUser("both").username.padStart(41, "w"));
    await owner.getByTestId("tab-home").click();
    await expect(owner.getByTestId("home-count-incoming")).toHaveText("1");
    await expect(owner.getByTestId("home-count-accepted")).toHaveText("0");
    await owner.getByRole("button", { name: "Review connections" }).click();
    await acceptInvitation(owner);
    await owner.getByTestId("tab-home").click();
    await expect(owner.getByTestId("home-count-accepted")).toHaveText("1");
    await expect(owner.getByTestId("home-count-incoming")).toHaveText("0");
    await owner.getByTestId("tab-profile").click();
    await owner.getByRole("button", { name: "Edit profile", exact: true }).click();
    await owner.getByLabel("City").fill("Pune");
    await owner.getByLabel("Area").fill("Hadapsar");
    await owner.getByLabel("Services you offer (separated by commas)").fill("plumber");
    await owner.getByLabel("Phone", { exact: true }).fill("+919812345678");
    await owner.getByLabel("Alternate phone", { exact: true }).fill("+919800000012");
    await owner.getByRole("button", { name: "Save profile" }).click();
    await expect(owner.getByText("Profile updated.")).toBeVisible();

    const checkProfile = async (alternate: string) => {
      await requester.getByTestId("tab-home").click();
      await requester.getByRole("button", { name: "Review connections" }).click();
      await requester.getByTestId(`connections-profile-${handle}`).click();
      await expect(requester.getByTestId("member-alternate-phone")).toContainText(alternate);
      await expect(requester.getByTestId("member-phone")).not.toContainText("+919812345678");
      await expect(requester.getByTestId("member-rating")).toContainText("No rating yet");
    };
    await checkProfile("Not shared");
    await requester.setViewportSize({ width: 320, height: 720 });
    await requester.getByTestId("tab-privacy").click();
    await requester.getByTestId("consent-view-ask").click();
    const choice = requester.getByTestId(`consent-request-owner-${handle}`);
    await expect(choice).toContainText(handle);
    expect(await choice.evaluate(el => el.scrollWidth <= el.clientWidth + 1 && el.getBoundingClientRect().right <= innerWidth)).toBe(true);
    await choice.click();
    await requester.getByRole("checkbox", { name: "Request Alternate phone" }).click();
    await requester.getByLabel("Why you need this", { exact: true }).fill("Arrange a visit");
    await requester.getByTestId("consent-request-submit").click();
    await expect(requester.getByTestId("consent-success-banner")).toHaveText("Contact request sent.");
    await owner.getByTestId("tab-privacy").click();
    await owner.getByTestId("consent-view-requests").click();
    await owner.getByRole("button", { name: /^Review request from / }).click();
    await owner.getByRole("checkbox", { name: "Share Phone number" }).click();
    await expect(owner.getByRole("checkbox", { name: "Share Alternate phone" })).toBeChecked();
    await expect(owner.getByText("Arrange a visit", { exact: true })).toBeVisible();
    await expect(owner.getByText(/ask them to send a new request/)).toBeVisible();
    await expect(owner.getByRole("textbox")).toHaveCount(1);
    await owner.getByLabel("End date and time (optional)", { exact: true }).fill("2090-05-01 18:31");
    await owner.getByTestId("consent-grant-submit").click();
    await expect(owner.getByTestId("consent-success-banner")).toHaveText("Contact details shared.");
    await checkProfile("+919800000012");
    await owner.setViewportSize({ width: 320, height: 720 });
    await owner.getByTestId("tab-profile").click();
    await owner.getByRole("button", { name: "Edit profile", exact: true }).click();
    await expect(owner.getByText(/Changing your contact email/)).toBeVisible();
    const alternate = owner.getByLabel("Alternate phone", { exact: true });
    const save = owner.getByTestId("profile-save");
    const confirm = owner.getByTestId("profile-confirm");
    const recipient = owner.getByTestId(`profile-recipient-${senderId}`);
    await owner.getByLabel("City").fill("Mumbai");
    await save.click();
    await expect(owner.getByTestId("profile-saved")).toHaveText("Profile updated.");
    await expect(alternate).toHaveValue("+919800000012");
    await alternate.fill("+919800000013");
    await save.click();
    await expect(recipient).toContainText(`@${senderId}`);
    await expect(recipient).toContainText("Alternate phone");
    await expect(recipient).not.toContainText("+919800000013");
    expect(await recipient.evaluate(el => el.scrollWidth <= el.clientWidth + 1 && el.getBoundingClientRect().right <= innerWidth)).toBe(true);
    await owner.getByTestId("profile-cancel").click();
    await expect(alternate).toHaveValue("+919800000013");
    await checkProfile("+919800000012");
    await save.click();
    await confirm.click();
    await expect(owner.getByTestId("profile-saved")).toHaveText("Profile updated.");
    await checkProfile("+919800000013");
    await alternate.fill("");
    await save.click();
    await expect(owner.getByTestId("profile-removals")).toContainText("Alternate phone");
    await expect(recipient).toContainText("Alternate phone");
    await confirm.click();
    await expect(owner.getByTestId("profile-saved")).toHaveText("Profile updated.");
    await expect(alternate).toHaveValue("");
    await expect(owner.getByLabel("Phone", { exact: true })).toHaveValue("+919812345678");
    await checkProfile("Not shared");
    await alternate.fill("+919800000014");
    await save.click();
    await expect(recipient).toContainText("Alternate phone");
    await confirm.click();
    await expect(owner.getByTestId("profile-saved")).toHaveText("Profile updated.");
    await checkProfile("+919800000014");
    await owner.getByTestId("tab-privacy").click();
    await requester.getByTestId("tab-privacy").click();
    await requester.getByTestId("consent-view-history").click();
    const grant = requester.getByTestId(/^consent-history-grant-/);
    const checkAlternate = async () => {
      await requester.getByTestId(`consent-can-view-owner-${handle}`).click();
      await requester.getByTestId("consent-can-view-field-alternate_phone").click();
      await requester.getByTestId("consent-can-view-submit").click();
    };
    await checkAlternate();
    await expect(requester.getByTestId("consent-can-view-allowed-banner")).toContainText(/Shared when checked · .*\d{1,2}:\d{2}/);
    for (const value of [handle, "Arrange a visit", "Alternate phone", /Ends 2 May 2090.*12:01\s*am/i]) {
      await expect(grant).toContainText(value);
    }
    expect(await grant.evaluate(el => el.scrollWidth <= el.clientWidth + 1 && el.getBoundingClientRect().right <= innerWidth)).toBe(true);
    await expect(grant).not.toContainText("Phone number");
    await owner.getByTestId("consent-view-sharing").click();
    await owner.getByRole("button", { name: "Review and stop sharing" }).click();
    await owner.getByLabel("Reason for stopping", { exact: true }).fill("The visit is over");
    await owner.getByTestId("consent-revoke-submit").click();
    await expect(owner.getByTestId("consent-success-banner")).toHaveText("Contact sharing stopped.");
    await owner.getByTestId("consent-view-history").click();
    await expect(owner.getByTestId(/^consent-history-grant-/)).toContainText("Your reason for stopping · The visit is over");
    await checkProfile("Not shared");
    await requester.getByTestId("tab-privacy").click();
    await requester.getByTestId("consent-view-history").click();
    await expect(grant).toContainText("Stopped");
    await expect(grant).not.toContainText("The visit is over");
    await checkAlternate();
    await expect(requester.getByTestId("consent-can-view-denied-banner")).toContainText(/Not shared when checked · .*\d{1,2}:\d{2}/);
  } finally {
    await Promise.all([requester.close(), owner.close()]);
  }
});

test("TC-PRF-009-B mobile requires a reload instead of overwriting a newer contact edit", async ({ page: owner, browser, baseURL }) => {
  const other = await browser.newPage({ baseURL, colorScheme: "dark" });
  try {
    const member = makeUser("both");
    const ownerId = await registerAccount(owner, member);
    const { password } = member;
    await expect(owner.getByTestId("home-post-job")).toBeVisible();
    await other.goto("/");
    await other.getByRole("button", { name: "Decline analytics" }).click();
    await other.getByTestId("auth-login-username").fill(ownerId);
    await other.getByTestId("auth-login-password").fill(password);
    await other.getByTestId("auth-login-submit").click();
    for (const editor of [owner, other]) {
      await editor.getByTestId("tab-profile").click();
      await editor.getByRole("button", { name: "Edit profile", exact: true }).click();
    }
    await other.getByLabel("Area").fill("Hadapsar");
    await owner.getByLabel("Phone", { exact: true }).fill("+919800000017");
    await owner.getByTestId("profile-save").click();
    await expect(owner.getByTestId("profile-saved")).toHaveText("Profile updated.");
    await other.getByTestId("profile-save").click();
    await expect(other.getByTestId("profile-edit-error")).toContainText("Reload");
    await other.getByTestId("profile-edit-toggle").click();
    await expect(other.getByTestId("profile-reload")).toBeHidden();
    await other.getByTestId("profile-edit-toggle").click();
    await expect(other.getByTestId("profile-edit-error")).toContainText("Reload");
    await expect(other.getByTestId("profile-save")).toBeHidden();
    await other.getByTestId("profile-reload").click();
    await expect(other.getByLabel("Phone", { exact: true })).toHaveValue("+919800000017");
    await expect(other.getByLabel("Area")).toHaveValue("");
  } finally {
    await other.close();
  }
});

test("TC-PRF-003-A TC-PRF-002-A mobile Home filters recent posts and reopens the exact cancelled job", async ({ page: owner, browser, baseURL }) => {
  test.setTimeout(90_000);
  const worker = await browser.newPage({ baseURL });
  try {
    const { title, applicant } = await jobWithApplicant(owner, worker);
    await approveBookingWorker(browser, applicant);
    await owner.getByTestId("tab-home").click();
    await expect(owner.getByTestId("home-count-posted")).toHaveText("1");
    await expect(owner.getByTestId("home-filter-city")).toBeDisabled();
    await owner.getByTestId("home-filter-active").click();
    await expect(owner.getByTestId("home-recent-count")).toContainText("0 of 1");
    await owner.getByTestId("tab-profile").click();
    await owner.getByRole("button", { name: "Edit profile", exact: true }).click();
    await owner.getByLabel("City").fill("Pune");
    await owner.getByRole("button", { name: "Save profile" }).click();
    await expect(owner.getByText("Profile updated.")).toBeVisible();
    await owner.getByTestId("tab-home").click();
    await owner.getByTestId("home-filter-city").click();
    await expect(owner.getByTestId("home-recent-count")).toContainText("1 of 1");
    const openJob = owner.getByRole("button", { name: `View job details for ${title}`, exact: true });
    await openJob.click();
    await expect(owner.getByText(`Manage job: \u2068${title}\u2069`, { exact: true })).toBeVisible();
    await assignApplicant(owner);
    await owner.getByTestId("jobs-manage-back").click();
    await owner.getByTestId("home-filter-active").click();
    await expect(owner.getByTestId("home-recent-count")).toContainText("1 of 1");
    await openJob.click();
    await owner.getByRole("button", { name: "Review cancellation" }).click();
    await owner.getByRole("button", { name: "Cancel booking", exact: true }).click();
    await expect(owner.getByText("Status: \u2068cancelled\u2069", { exact: true })).toBeVisible();
    await owner.getByTestId("jobs-manage-back").click();
    await expect(owner.getByTestId("home-recent-count")).toContainText("0 of 1");
    await owner.getByTestId("home-filter-all").click();
    await openJob.click();
    await expect(owner.getByText(`Manage job: \u2068${title}\u2069`, { exact: true })).toBeVisible();
    await expect(owner.getByText("Status: \u2068cancelled\u2069", { exact: true })).toBeVisible();
    await expect(owner.getByRole("button", { name: "Review cancellation" })).toHaveCount(0);
  } finally {
    await worker.close();
  }
});
