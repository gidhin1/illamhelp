import { expect, test, webkit, type Page } from "@playwright/test";
import { registerAuditMember, UUID_PATTERN } from "../utils/flow-helpers";

async function search(page: Page, handle: string) {
  await page.goto("/connections");
  await page.getByLabel("Find a person").fill(handle);
  await page.getByRole("button", { name: "Search people", exact: true }).click();
}

for (const mobile of [false, true]) {
  for (const colorScheme of ["light", "dark"] as const) {
    test(`TC-PPL-010-A TC-SUP-002-A report a stranger then block • ${mobile ? "compact WebKit" : "desktop Chromium"} • ${colorScheme}`,
      async ({ browser, baseURL }) => {
        test.skip(process.env.PW_DISPOSABLE_SIGNUP !== "true" || !baseURL || new URL(baseURL).hostname !== "127.0.0.1",
          "Only run with disposable accounts on an isolated loopback server.");
        const compact = mobile ? await webkit.launch({ headless: true }) : null;
        const client = compact ?? browser;
        const options = {
          baseURL, colorScheme, isMobile: mobile, hasTouch: mobile,
          viewport: mobile ? { width: 360, height: 780 } : { width: 1440, height: 900 },
        };
        const reporter = await client.newPage(options);
        const other = await client.newPage(options);
        try {
          const actor = await registerAuditMember(reporter, baseURL!);
          const stranger = await registerAuditMember(other, baseURL!);
          await search(reporter, stranger.username);
          await expect(reporter.locator("html")).toHaveAttribute("data-theme", colorScheme);
          const match = reporter.getByRole("article").filter({ hasText: stranger.username });
          await expect(match.getByRole("button", { name: "Send request" })).toBeVisible();
          await match.getByRole("button", { name: /^Report or block / }).click();
          const dialog = reporter.getByRole("dialog");
          await expect(dialog.getByText(/immediate danger/)).toBeVisible();
          const submit = dialog.getByRole("button", { name: "Send report" });
          await expect(submit).toBeDisabled();
          await dialog.getByLabel("What happened?").selectOption("harassment");
          const note = "Synthetic private safety note";
          await dialog.getByLabel("Details (optional)").fill(note);
          await submit.click();
          await expect(dialog.getByRole("heading", { name: "Report received" })).toBeVisible();
          await expect(dialog.getByRole("status")).toContainText(UUID_PATTERN);
          await expect(dialog).not.toContainText(note);
          expect(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
          await dialog.getByRole("button", { name: /^Block / }).click();
          await expect(dialog.getByText(/Assigned jobs stay available/)).toBeVisible();
          await dialog.getByRole("button", { name: "Block member", exact: true }).click();
          await expect(reporter.getByText("Person blocked.", { exact: true })).toBeVisible();
          await expect(match).toHaveCount(0);
          for (const [page, handle] of [[reporter, stranger.username], [other, actor.username]] as const) {
            await search(page, handle);
            await expect(page.getByText(/No people found/)).toBeVisible();
            await expect(page.getByText(note)).toHaveCount(0);
            await expect(page.getByText("Request sent", { exact: true })).toHaveCount(0);
          }
        } finally {
          await Promise.all([reporter.close(), other.close()]);
          await compact?.close();
        }
      });
  }
}
