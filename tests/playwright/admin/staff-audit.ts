import { expect, type Page } from "@playwright/test";

// Formatted fields are isolated from the surrounding text. Whole counts in
// the local filter remain plain digits, even alongside a formatted range.
function rangeLabel(first: number, last: number | "[0-9]+") {
  return `\u2068${first}\u2069–\u2068${last}\u2069 · \u206810\u2069 per page · \u2068100\u2069 per request`;
}

// TC-SCR-047-A uses the staff_review fixture and only the signed-in portal.
export async function checkAuditScope(
  page: Page,
  width: number,
  capture?: (name: string) => Promise<void>
): Promise<void> {
  await page.getByRole("link", { name: /Audit contact sharing/i }).first().click();
  const member = page.getByTestId("timeline-member-id");
  const search = page.getByTestId("timeline-search");
  const summary = page.getByTestId("timeline-member-summary");
  const rows = width < 768 ? "article" : "row";
  const dateTime = /\d{4}.*\d{1,2}:\d{2}/;
  const sections = [
    ["access-requests", "requests"],
    ["consent-grants", "grants"],
    ["audit-events", "events"]
  ] as const;

  async function lookup(id: string) {
    await member.fill(id);
    await expect(summary).toHaveCount(0);
    for (const [key] of sections) await expect(page.getByTestId(`timeline-${key}`)).toHaveCount(0);
    await search.click();
  }

  const [response] = await Promise.all([
    page.waitForResponse(r => r.request().method() === "GET" && new URL(r.url()).pathname.endsWith("/admin/oversight/timeline")),
    lookup("staffqa000")
  ]);
  expect(response.status()).toBe(200);
  const timeline = await response.json();
  expect(timeline.consentGrants).toContainEqual(expect.objectContaining({ granteeUserId: "staffqa101", status: "revoked" }));
  expect(timeline.auditEvents).toContainEqual(expect.objectContaining({ eventType: "consent_grant_created", metadata: {} }));
  for (const item of [...timeline.accessRequests, ...timeline.consentGrants, ...timeline.auditEvents]) {
    expect(item).not.toHaveProperty("purpose");
    expect(item).not.toHaveProperty("revokeReason");
  }
  for (const event of timeline.auditEvents) {
    expect(event.metadata).toEqual(event.eventType === "member_verification_changed" ? { verified: expect.any(Boolean) } : {});
  }
  await expect(page.getByText(/Confirm appointment|Private fixture/)).toHaveCount(0);
  await expect(summary.getByRole("heading")).toHaveText("staffqa000");
  await expect(summary).toContainText("Role: Both");
  await expect(summary).toContainText(/Member since \u2068\d[^\u2068\u2069]+\u2069/);
  const requests = page.getByTestId("timeline-access-requests");
  const requestFilter = requests.getByRole("searchbox", { name: "Filter requests on this page" });
  const grants = page.getByTestId("timeline-consent-grants");
  await requestFilter.fill("STAFFQA101");
  await expect(requests.getByText("1 of 10 shown")).toBeVisible();
  await expect(requests.getByRole(rows)
    .filter({ hasText: "staffqa000" })).toHaveText([/staffqa101/]);
  await expect(grants.getByRole(rows).filter({ hasText: "staffqa000" })).toHaveCount(10);
  await capture?.("request-filter");
  for (const [key, label] of sections) {
    const section = page.getByTestId(`timeline-${key}`);
    const older = section.getByRole("button", { name: `Load older ${label}` });
    const newer = section.getByRole("button", { name: `Newer ${label}` });
    const range = section.getByRole("status");
    const filter = section.getByRole("searchbox", { name: `Filter ${label} on this page` });
    await expect(range).toHaveText(rangeLabel(1, 10));
    await expect(newer).toBeDisabled();
    // The oldest record is on a later page. A local miss must leave paging usable.
    await filter.fill("staffqa001");
    await expect(section.getByText("0 of 10 shown")).toBeVisible();
    await expect(section.getByText(/No matches/)).toBeVisible();
    await expect(section.getByRole(rows).filter({ hasText: "staffqa000" })).toHaveCount(0);
    await section.getByRole("button", { name: "Clear filter" }).click();
    await expect(filter).toBeFocused();
    await expect(filter).toHaveValue("");
    await expect(section.getByRole(rows).filter({ hasText: "staffqa000" })).toHaveCount(10);
    await filter.fill("staffqa001");
    // Staff lookups add real audit events, so this section can span extra pages.
    let start = 1;
    while (await older.isEnabled()) {
      await older.click();
      start += 10;
      await expect(range).toHaveText(new RegExp(`^${rangeLabel(start, "[0-9]+")}$`));
      if (start === 11) await expect(filter).toHaveValue("");
    }
    expect(start).toBeGreaterThanOrEqual(101);
    if (label !== "events") await expect(filter).toHaveCount(0);
    const oldest = section.getByRole(rows).last();
    await expect(oldest).not.toContainText("Confirm appointment");
    await expect(oldest).toContainText("staffqa001");
    await expect(oldest).toContainText("staffqa000");
    await expect(oldest).toContainText(label === "events" ? "consent_grant_created" : "phone");
    if (label === "requests") {
      await expect(oldest).toContainText("Requester: \u2068staffqa001\u2069");
      await expect(oldest).toContainText("Details owner: \u2068staffqa000\u2069");
    } else if (label === "grants") {
      await expect(oldest).toContainText("Shared by: \u2068staffqa000\u2069");
      await expect(oldest).toContainText("Shared with: \u2068staffqa001\u2069");
      await expect(oldest).toContainText("expired");
    } else {
      await expect(oldest).toContainText("staffqa000 → staffqa001");
    }
    await expect(oldest).toContainText(dateTime);
    for (; start > 91; start -= 10) await newer.click();
    await expect(range).toHaveText(rangeLabel(91, 100));
  }
  // Scrolling a record under the pinned heading must not mix its text with the title.
  const title = page.getByRole("heading", { name: "Contact sharing and account activity", exact: true });
  await expect(page.locator(".top-header").filter({ has: title })).toHaveCSS("background-color", /^rgb\(/);
  await capture?.("timeline");

  const longId = "staffqa" + "x".repeat(57);
  await requestFilter.fill("staffqa001");
  await lookup(longId);
  await expect(summary.getByRole("heading")).toHaveText(longId);
  await expect(page.getByText("No contact detail requests")).toBeVisible();
  await expect(page.getByText("No sharing approvals")).toBeVisible();
  await expect(page.getByText(/staffqa000|staffqa001/)).toHaveCount(0);
  expect(await summary.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width + 1);

  // The view itself must appear on a subsequent authorized read.
  await search.click();
  const events = page.getByTestId("timeline-audit-events");
  await expect(events.getByRole(rows).filter({ hasText: "member_timeline_viewed" }).first())
    .toContainText(`→ ${longId}`);
  await lookup("staffqa_missing_member");
  const feedback = page.getByRole("main").getByRole("alert");
  await expect(feedback).toBeVisible();
  await expect(feedback).toHaveText("Couldn’t load member activity. Check the ID and try again.");
  await expect(summary).toHaveCount(0);
  for (const [key] of sections) await expect(page.getByTestId(`timeline-${key}`)).toHaveCount(0);
  await lookup("staffqa000");
  await expect(requestFilter).toHaveValue("");
  await expect(requests.getByRole("status")).toHaveText(rangeLabel(1, 10));
}
