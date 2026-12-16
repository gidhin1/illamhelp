import { expect, Page, test } from "@playwright/test";
import { registerAccount } from "../utils/mobile-registration";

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

test("TC-APP-006-A mobile owners can retry and filter a private shortlist while the applicant can still withdraw", async ({ browser, baseURL }) => {
  test.setTimeout(90_000);
  const owner = await browser.newPage({ baseURL, colorScheme: "dark" });
  const worker = await browser.newPage({ baseURL, colorScheme: "light" });
  try {
    const title = `Repair sink ${Date.now().toString(36)}`;
    await registerAccount(owner);
    await owner.getByTestId("home-post-job").click();
    await owner.getByLabel("Category").fill("plumber");
    await owner.getByLabel("Title").fill(title);
    await owner.getByLabel("Description").fill("Repair a leaking kitchen sink.");
    await owner.getByLabel("Location", { exact: true }).fill("Pune");
    await owner.getByRole("button", { name: "Post job" }).click();
    await expect(owner.getByText("Job posted.")).toBeVisible();

    await registerAccount(worker);
    await worker.getByTestId("tab-jobs-discover").click();
    await worker.getByLabel("Keywords").fill(title);
    await worker.getByRole("button", { name: "Find jobs" }).click();
    const job = worker.getByTestId(/^jobs-inventory-/).filter({ hasText: title });
    await job.getByRole("button", { name: "View job details" }).click();
    await worker.getByRole("button", { name: "Apply for job" }).click();
    await worker.getByRole("button", { name: "Submit application" }).click();
    await expect(worker.getByText("Application submitted.", { exact: true })).toBeVisible();

    await owner.getByTestId("jobs-posted-review").click();
    await expect(owner.getByText("Only you can see your shortlist. Applicants won’t be notified.")).toBeVisible();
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
    await expect(worker.getByText(/^Application submitted ·/)).toBeVisible();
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


async function inviteMember(sender: Page, recipient: Page): Promise<string> {
  await registerAccount(sender);
  const handle = await registerAccount(recipient);
  await openDrawer(sender);
  await sender.getByTestId("drawer-nav-people").click();
  await sender.getByTestId("connections-target-user-id").fill(handle);
  await sender.getByTestId("connections-search-submit").click();
  await sender.getByTestId(`connections-match-request-${handle}`).click();
  await expect(sender.getByText("Connection request sent.", { exact: true })).toBeVisible();
  await openDrawer(recipient);
  await recipient.getByTestId("drawer-nav-people").click();
  return handle;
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
    const handle = await inviteMember(requester, owner);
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
      await owner.getByLabel("Why are you sharing?", { exact: true }).fill(purpose);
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
