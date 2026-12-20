import path from "node:path";
import { expect, test, webkit, type Page } from "@playwright/test";
import { registerAuditMember, UUID_PATTERN } from "../utils/flow-helpers";

// Reports, unsaved edits and sign-in details must stay in the disposable browser.
test.use({ trace: "off", screenshot: "off", video: "off" });

async function signOut(page: Page, compact: boolean) {
  await page.bringToFront();
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Your jobs and updates" })).toBeVisible();
  if (compact) await page.getByTestId("mobile-drawer-toggle").click();
  const button = page.getByRole("button", { name: "Sign out", exact: true });
  await button.click();
  await expect(button).toHaveCount(0);
  await expect(page.getByRole("main").getByRole("link", { name: "Sign in", exact: true })).toBeVisible();
}

async function fileReport(page: Page) {
  await page.getByRole("button", { name: "Report a concern" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("What are you reporting?").selectOption("job");
  await dialog.getByLabel("Job ID").fill("cb4b5714-5662-4cce-b08a-baf301d9b491");
  await dialog.getByLabel("What happened?").selectOption("privacy");
  await dialog.getByRole("button", { name: "Send report" }).click();
  await expect(dialog.getByRole("heading", { name: "Report received" })).toBeVisible();
  const reference = (await dialog.getByRole("status").innerText()).match(UUID_PATTERN)?.[0];
  if (!reference) throw new Error("Report receipt missing");
  await dialog.getByRole("button", { name: "Done", exact: true }).click();
  return reference;
}

async function checkOnlyReceipt(page: Page, reference: string) {
  await page.getByRole("button", { name: "My reports" }).click();
  const references = page.getByRole("dialog").getByText(UUID_PATTERN);
  // Compare in memory so a mismatch does not print either private reference.
  await expect.poll(async () => {
    const rows = await references.allInnerTexts();
    return rows.length === 1 && rows[0] === reference;
  }).toBe(true);
}

for (const compact of [false, true]) {
  for (const colorScheme of ["light", "dark"] as const) {
    test(`TC-SES-005-B switching accounts clears queued files, profile edits and private reports • ${compact ? "compact WebKit" : "desktop Chromium"} • ${colorScheme}`,
      async ({ browser, baseURL }) => {
        test.skip(process.env.PW_DISPOSABLE_SIGNUP !== "true" ||
          ![baseURL, process.env.PW_API_BASE_URL].every(url => url && new URL(url).hostname === "127.0.0.1"),
          "Only run with disposable accounts on isolated loopback services.");
        test.slow();
        const safari = compact ? await webkit.launch({ headless: true }) : null;
        const context = await (safari ?? browser).newContext({
          baseURL, colorScheme, isMobile: compact, hasTouch: compact,
          viewport: compact ? { width: 360, height: 780 } : { width: 1440, height: 900 }
        });
        try {
          const tab = await context.newPage();
          const first = await registerAuditMember(tab, baseURL!);
          await tab.goto("/help");
          await expect(tab.locator("html")).toHaveAttribute("data-theme", colorScheme);
          const firstReference = await fileReport(tab);
          await checkOnlyReceipt(tab, firstReference);

          // Keep the receipt page in browser history and the editor open in this tab.
          await tab.goto("/profile");
          const identity = tab.getByTestId("profile-user-id");
          const edit = tab.getByRole("button", { name: "Edit profile", exact: true });
          const city = tab.getByLabel("City", { exact: true });
          const picker = tab.getByLabel("Choose profile picture");
          const upload = tab.getByRole("button", { name: "Submit photo for review" });
          await expect(identity).toContainText(first.username);
          await edit.click();
          await city.fill("Pune");
          const photo = "commons-plumbing-valve.jpg";
          await picker.setInputFiles(path.resolve("tests/playwright/fixtures", photo));
          await expect(tab.getByText(photo, { exact: true })).toBeVisible();
          await expect(upload).toBeEnabled();

          const switcher = await context.newPage();
          await signOut(switcher, compact);
          const second = await registerAuditMember(switcher, baseURL!);
          await tab.bringToFront();
          await expect(identity).toContainText(second.username);
          await expect(edit).toBeEnabled();
          await expect(tab.getByRole("button", { name: "Save profile" })).toHaveCount(0);
          await expect(tab.getByText(photo, { exact: true })).toHaveCount(0);
          await expect(upload).toBeDisabled();
          await expect(picker).toHaveValue("");
          await edit.click();
          await expect(city).toHaveValue("");

          // A history-cache restore can return a complete page without a second load event.
          await tab.goBack({ waitUntil: "commit", timeout: 8_000 });
          await expect(tab).toHaveURL(/\/help$/);
          await tab.getByRole("button", { name: "My reports" }).click();
          const dialog = tab.getByRole("dialog");
          await expect(dialog.getByText("No reports yet.")).toBeVisible();
          await expect(dialog.getByText(UUID_PATTERN)).toHaveCount(0);
          await dialog.getByRole("button", { name: "Close", exact: true }).click();
          const secondReference = await fileReport(tab);
          expect(secondReference === firstReference).toBe(false);
          await checkOnlyReceipt(tab, secondReference);

          // Reverse the switch with a live private dialog, without reloading the first tab.
          await signOut(switcher, compact);
          await switcher.goto("/auth/login");
          await switcher.getByLabel("Username or email").fill(first.username);
          await switcher.getByLabel("Password", { exact: true }).fill(first.password);
          await switcher.getByRole("button", { name: "Sign in", exact: true }).click();
          await expect(switcher).toHaveURL(/\/jobs\/discover$/);
          await tab.bringToFront();
          await expect(dialog).toHaveCount(0);
          await checkOnlyReceipt(tab, firstReference);
        } finally {
          await context.close();
          await safari?.close();
        }
      });
  }
}
