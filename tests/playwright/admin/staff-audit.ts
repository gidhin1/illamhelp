import { expect, type Page } from "@playwright/test";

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

  await lookup("staffqa000");
  await expect(summary.getByRole("heading")).toHaveText("staffqa000");
  await expect(summary).toContainText(/Role:\s*both/i);
  await expect(summary).toContainText(/Member since \d/);
  for (const [key, label] of sections) {
    const section = page.getByTestId(`timeline-${key}`);
    const older = section.getByRole("button", { name: `Load older ${label}` });
    const newer = section.getByRole("button", { name: `Newer ${label}` });
    const range = section.getByRole("status");
    await expect(range).toHaveText("1–10 · 10 per page · 100 per request");
    await expect(newer).toBeDisabled();
    // Staff lookups add real audit events, so this section can span extra pages.
    let start = 1;
    while (await older.isEnabled()) {
      await older.click();
      start += 10;
      await expect(range).toHaveText(new RegExp(`^${start}–[0-9]+ · 10 per page · 100 per request$`));
    }
    expect(start).toBeGreaterThanOrEqual(101);
    const oldest = section.getByRole(rows).last();
    await expect(oldest).toContainText("Confirm appointment 001");
    await expect(oldest).toContainText("staffqa001");
    await expect(oldest).toContainText("staffqa000");
    await expect(oldest).toContainText(label === "events" ? "consent_grant_created" : "phone");
    if (label === "grants") {
      await expect(oldest).toContainText("Shared with:");
      await expect(oldest).toContainText("expired");
    }
    await expect(oldest).toContainText(dateTime);
    for (; start > 91; start -= 10) await newer.click();
    await expect(range).toHaveText("91–100 · 10 per page · 100 per request");
  }
  await capture?.("timeline");

  const longId = "staffqa" + "x".repeat(57);
  await lookup(longId);
  await expect(summary.getByRole("heading")).toHaveText(longId);
  await expect(page.getByText("No contact detail requests")).toBeVisible();
  await expect(page.getByText("No sharing approvals")).toBeVisible();
  await expect(page.getByText(/Confirm appointment/)).toHaveCount(0);
  expect(await summary.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width + 1);

  // The view itself must appear on a subsequent authorized read.
  await search.click();
  const events = page.getByTestId("timeline-audit-events");
  await expect(events.getByRole(rows).filter({ hasText: "member_timeline_viewed" }).first())
    .toContainText(`→ ${longId}`);
  await lookup("staffqa_missing_member");
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(summary).toHaveCount(0);
  for (const [key] of sections) await expect(page.getByTestId(`timeline-${key}`)).toHaveCount(0);
}
