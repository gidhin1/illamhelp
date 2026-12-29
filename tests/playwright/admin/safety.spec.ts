import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { localOrigin, requireLocalServices } from "../utils/email-verification";
import { registerAuditMember, UUID_PATTERN } from "../utils/flow-helpers";
import { openStaffPortal } from "../utils/worker-verification";

// The two temporary logins must have separate safety duties in this isolated run.
test.use({ trace: "off", screenshot: "off", video: "off" });
test.skip(process.env.PW_SAFETY_REVIEW !== "1", "Requires the disposable safety lead and responder.");

const note = "Synthetic private note <b>unverified</b>";

async function fileReport(member: Page, target: string) {
  const origin = localOrigin(process.env.PW_WEB_BASE_URL!);
  const reporter = await registerAuditMember(member, origin);
  await member.goto(origin + "/help");
  await member.getByRole("button", { name: "Report a concern" }).click();
  const dialog = member.getByRole("dialog");
  await dialog.getByLabel("What are you reporting?").selectOption("job");
  await dialog.getByLabel("Job ID").fill(target);
  await dialog.getByLabel("What happened?").selectOption("threat");
  await dialog.getByLabel("Details (optional)").fill(note);
  await dialog.getByRole("button", { name: "Send report" }).click();
  await expect(dialog.getByRole("heading", { name: "Report received" })).toBeVisible();
  const reference = (await dialog.getByRole("status").innerText()).match(UUID_PATTERN)?.[0];
  if (!reference) throw new Error("Missing safety report receipt.");
  await dialog.getByRole("button", { name: "Done" }).click();
  return { reference, reporter: reporter.username, target };
}

type Report = Awaited<ReturnType<typeof fileReport>>;

async function checkStatus(member: Page, report: Report, status: string) {
  await member.getByRole("button", { name: "My reports" }).click();
  const dialog = member.getByRole("dialog");
  const history = dialog.getByLabel("Case references and status");
  await expect(history.getByText(status, { exact: true })).toBeVisible();
  await fits(member);
  expect(await history.evaluate(node => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
  expect(await history.getByText(UUID_PATTERN).innerText() === report.reference).toBe(true);
  const summary = await history.innerText();
  for (const text of [report.target, note, process.env.E2E_ADMIN_USERNAME!, "Resolved"]) {
    expect(summary.includes(text)).toBe(false);
  }
  await dialog.getByRole("button", { name: "Close", exact: true }).click();
}

async function checkQueue(page: Page, report: Report) {
  // The framework announces navigation in a separate live region.
  const main = page.getByRole("main");
  await expect(main.getByRole("alert")).toHaveCount(0);
  const text = await main.textContent();
  for (const value of [report.target, report.reporter, note]) expect(text?.includes(value)).toBe(false);
  await expect(page.getByLabel("Decision", { exact: true })).toHaveCount(0);
}

async function fits(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
}

let lead: Page;
let responder: Page;

// Reuse each staff session across layouts. Authenticator codes are single use.
test.describe.configure({ mode: "serial" });
test.beforeAll(async ({ browser }) => {
  test.setTimeout(90_000);
  requireLocalServices();
  const baseURL = localOrigin(process.env.PW_ADMIN_BASE_URL!);
  if (process.env.PW_DISPOSABLE_SIGNUP !== "true" ||
      ![baseURL, process.env.PW_WEB_BASE_URL, process.env.PW_ADMIN_API_BASE_URL].every(
        value => value && new URL(value).hostname === "127.0.0.1")) {
    throw new Error("Use disposable signup and isolated loopback origins for the safety journey.");
  }
  lead = await browser.newPage({ baseURL });
  responder = await browser.newPage({ baseURL });
  await openStaffPortal(lead, "supervisor", "safety");
  await openStaffPortal(responder, "admin", "safety");
  for (const page of [lead, responder]) {
    await page.getByRole("link", { name: "Open safety reports", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Safety reports", exact: true })).toBeVisible();
  }
});

test.afterAll(async () => {
  await Promise.all([lead?.close(), responder?.close()]);
});

for (const width of [1366, 390]) {
  for (const colorScheme of ["light", "dark"] as const) {
    const escalate = colorScheme === "dark";
    const decision = escalate ? "Escalate" : "Resolved";
    test(`TC-SCR-075-A TC-HLP-004-A assigned safety report • ${decision} • ${width}px • ${colorScheme}`,
      async ({ page: member }) => {
        test.setTimeout(90_000);
        await member.setViewportSize({ width, height: 844 });
        await member.emulateMedia({ colorScheme, reducedMotion: "reduce" });
        const report = await fileReport(member, randomUUID());
        await expect(member.locator("html")).toHaveAttribute("data-theme", colorScheme);
        for (const page of [lead, responder]) {
          await page.setViewportSize({ width, height: 844 });
          await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
          await page.goto("/safety");
          await expect(page.locator("html")).toHaveAttribute("data-theme", colorScheme);
          await expect(page.getByRole("link", { name: "Safety reports", exact: true }))
            .toHaveAttribute("aria-current", "page");
        }
        const empty = responder.getByText("No reports are assigned to you.", { exact: true });
        await expect(empty).toBeVisible();
        await expect(lead.getByRole("heading", { name: "Assign reports" })).toBeVisible();
        const row = lead.getByTestId(`safety-case-${report.reference}`);
        await expect(row).toContainText("Threats or unsafe behaviour");
        await expect(row).toContainText("Unassigned");
        await expect(lead.getByRole("button", { name: "Open private report" })).toHaveCount(0);
        await checkQueue(lead, report);
        await fits(lead);
        const input = row.getByLabel("Responder username");
        const assign = row.getByRole("button", { name: "Assign responder" });
        await expect(assign).toBeDisabled();
        await input.fill(process.env.E2E_SUPERVISOR_USERNAME!);
        await expect(assign).toBeDisabled();
        await input.fill(process.env.E2E_ADMIN_USERNAME!);
        await assign.click();
        await expect(lead.getByText("Responder assigned.", { exact: true })).toBeVisible();
        await expect(row).toContainText("In review");
        await checkStatus(member, report, "Review in progress");

        await responder.bringToFront();
        await responder.getByRole("button", { name: "Refresh reports" }).click();
        const mine = responder.getByTestId(`safety-case-${report.reference}`);
        await expect(mine).toContainText("In review");
        await expect(responder.getByLabel("Responder username")).toHaveCount(0);
        await checkQueue(responder, report);
        await fits(responder);
        const open = mine.getByRole("button", { name: "Open private report" });
        await open.click();
        await expect(responder.getByText(note, { exact: true })).toBeVisible();
        await responder.getByRole("button", { name: "Back to queue" }).click();
        await expect(open).toBeFocused();
        await checkQueue(responder, report);
        await open.click();
        await expect(responder.getByText(note, { exact: true })).toBeVisible();
        await expect(responder.getByText(report.target, { exact: true })).toBeVisible();
        await expect(responder.getByText(report.reporter)).toHaveCount(0);
        await fits(responder);
        const review = responder.getByRole("button", { name: "Review decision" });
        await expect(review).toBeDisabled();
        await responder.getByLabel("Decision", { exact: true }).selectOption({ label: decision });
        await review.click();
        const dialog = responder.getByRole("dialog", { name: "Record this decision?" });
        await expect(dialog.getByText(decision, { exact: true })).toBeVisible();
        await expect(dialog.getByText(note)).toHaveCount(0);
        await expect(dialog.getByText(escalate ? /different responder/ : /closes the report/)).toBeVisible();
        await dialog.getByRole("button", { name: "Cancel" }).click();
        await expect(dialog).toHaveCount(0);
        await review.click();
        await dialog.getByRole("button", { name: "Record decision" }).click();
        await expect(responder.getByText(escalate ? "Report escalated for reassignment." :
          "Decision recorded. Report closed.", { exact: true })).toBeVisible();
        await expect(empty).toBeVisible();
        await checkQueue(responder, report);
        await checkStatus(member, report, escalate ? "Escalated" : "Closed");

        await lead.getByRole("button", { name: "Refresh reports" }).click();
        await expect(lead.getByRole("button", { name: "Refresh reports" })).toBeEnabled();
        if (escalate) {
          await expect(row).toContainText("Escalated");
          await expect(row).toContainText("Unassigned");
        } else {
          await expect(row).toHaveCount(0);
        }
        await checkQueue(lead, report);
      });
  }
}
