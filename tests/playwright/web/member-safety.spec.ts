import { expect, test, webkit, type Page } from "@playwright/test";
import { registerAuditMember, UUID_PATTERN } from "../utils/flow-helpers";

// Keep private references and notes out of failure artifacts.
test.use({ trace: "off", screenshot: "off", video: "off" });

async function receipt(page: Page) {
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("heading", { name: "Report received" })).toBeVisible();
  const status = dialog.getByRole("status");
  await expect(status).toContainText("Find your case reference and status in Help under My reports.");
  await expect(status).toContainText(UUID_PATTERN);
  return (await status.innerText()).match(UUID_PATTERN)![0];
}

async function fileFromHelp(page: Page, type: string, field: string, value: string) {
  await page.getByRole("button", { name: "Report a concern" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeInViewport({ ratio: 1 });
  await expect(dialog.getByRole("button", { name: "Send report" })).toBeInViewport({ ratio: 1 });
  await dialog.getByLabel("What are you reporting?").selectOption(type);
  await dialog.getByLabel(field).fill(value);
  await dialog.getByLabel("What happened?").selectOption("privacy");
  await dialog.getByRole("button", { name: "Send report" }).click();
  const id = await receipt(page);
  await dialog.getByRole("button", { name: "Done" }).click();
  return id;
}

async function openReports(page: Page) {
  await page.getByRole("button", { name: "My reports" }).click();
  return page.getByRole("dialog");
}

async function search(page: Page, handle: string) {
  await page.goto("/connections");
  await page.getByLabel("Find a person").fill(handle);
  await page.getByRole("button", { name: "Search people", exact: true }).click();
}

for (const mobile of [false, true]) {
  for (const colorScheme of ["light", "dark"] as const) {
    test(`TC-PPL-010-A TC-SUP-002-A TC-HLP-004-A recover receipts after blocking • ${mobile ? "compact WebKit" : "desktop Chromium"} • ${colorScheme}`,
      async ({ browser, baseURL }) => {
        test.skip(process.env.PW_DISPOSABLE_SIGNUP !== "true" ||
          ![baseURL, process.env.PW_API_BASE_URL].every(url => url && new URL(url).hostname === "127.0.0.1"),
          "Only run with disposable accounts on isolated loopback services.");
        // Two isolated registrations, a block and up to six filings share one journey.
        test.slow();
        const compact = mobile ? await webkit.launch({ headless: true }) : null;
        const client = compact ?? browser;
        const options = {
          baseURL, colorScheme, isMobile: mobile, hasTouch: mobile,
          viewport: mobile ? { width: 360, height: 780 } : { width: 1440, height: 900 },
        };
        const reporter = await client.newPage(options);
        const other = await client.newPage(options);
        try {
          const [actor, stranger] = await Promise.all([
            registerAuditMember(reporter, baseURL!),
            registerAuditMember(other, baseURL!),
          ]);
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
          const first = await receipt(reporter);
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
          await other.goto("/help");
          const empty = await openReports(other);
          await expect(empty.getByText("No reports yet.")).toBeVisible();
          await expect(empty.getByText(first)).toHaveCount(0);

          await reporter.goto("/help");
          const second = await fileFromHelp(reporter, "member", "Member ID", stranger.username);
          expect(second === first).toBe(false);
          await reporter.reload();
          await expect(reporter.getByText(first)).toHaveCount(0);
          const history = await openReports(reporter);
          const receipts = history.getByLabel("Case references and status");
          await expect(receipts.getByText(/^Submitted /)).toHaveCount(2);
          await expect(receipts.getByText("Received", { exact: true })).toHaveCount(2);
          await expect(history.getByText(second)).toBeVisible();
          await expect(history.getByText(first)).toBeVisible();
          await expect(history).not.toContainText(note);
          await expect(history).not.toContainText(stranger.username);
          expect(await history.evaluate(node => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
          await history.getByRole("button", { name: "Close", exact: true }).click();
          await expect(reporter.getByText(first)).toHaveCount(0);

          if (colorScheme === "light") {
            // No underlying object is required. A deleted reference must still work.
            const targets = [["job", "Job ID"], ["media", "Media ID"],
              ["interaction", "Invitation or application ID"], ["job", "Job ID"]];
            let latest = second;
            for (const [index, [type, label]] of targets.entries()) {
              latest = await fileFromHelp(reporter, type, label, `d67bc914-45ac-4c23-a6c8-e93c41ff184${index}`);
            }
            await openReports(reporter);
            await expect(history.getByText(latest)).toBeVisible();
            await expect(history.getByText(first)).toHaveCount(0);
            await history.getByRole("button", { name: "Older reports" }).click();
            await expect(history.getByText(first)).toBeVisible();
            await expect(receipts.getByText("Received", { exact: true })).toHaveCount(1);
            await expect(history.getByText(second)).toHaveCount(0);
            await history.getByRole("button", { name: "Latest reports" }).click();
            await expect(history.getByText(latest)).toBeVisible();
            await expect(receipts.getByText("Received", { exact: true })).toHaveCount(5);
            expect(new URL(reporter.url()).search).toBe("");
          }
        } finally {
          await Promise.all([reporter.close(), other.close()]);
          await compact?.close();
        }
      });
  }
}
