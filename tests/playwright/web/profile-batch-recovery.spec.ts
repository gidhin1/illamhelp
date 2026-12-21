import { expect, test, webkit } from "@playwright/test";
import { resolve } from "node:path";
import { registerAuditMember } from "../utils/flow-helpers";

test.use({ trace: "off", screenshot: "off", video: "off" });

for (const compact of [false, true]) {
  for (const theme of ["light", "dark"] as const) {
    test(`TC-REL-004-A retry only the unfinished profile file on ${compact ? "compact WebKit" : "desktop Chromium"} in ${theme}`,
      async ({ browser, baseURL }) => {
        test.skip(process.env.PW_DISPOSABLE_SIGNUP !== "true" ||
          ![baseURL, process.env.PW_API_BASE_URL, process.env.NEXT_PUBLIC_MEDIA_GRPC_WEB_URL].every(
            url => url && new URL(url).hostname === "127.0.0.1"), "Disposable local issuer, API and Envoy required.");
        test.setTimeout(75_000);
        const safari = compact ? await webkit.launch({ headless: true }) : null;
        const context = await (safari ?? browser).newContext({
          baseURL, isMobile: compact, hasTouch: compact, colorScheme: theme,
          viewport: compact ? { width: 390, height: 844 } : { width: 1440, height: 900 }
        });
        try {
          const page = await context.newPage();
          await registerAuditMember(page, baseURL!);
          await page.goto("/profile");
          await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
          const panel = page.getByTestId("profile-media-upload");
          const selected = page.getByTestId("profile-media-upload-selected");
          const pending = page.getByTestId("profile-media-upload-pending").locator(".media-review-row");
          const names = ["commons-plumbing-valve.jpg", "commons-plumber-under-sink.jpg"];
          let tickets = 0;
          let confirmations = 0;
          let puts = 0;
          page.on("request", request => {
            if (request.method() === "PUT") puts++;
          });
          await page.route(/\/media[.]MediaService\/(CreateUploadTicket|CompleteUpload)$/, route => {
            if (route.request().method() !== "POST") return route.continue();
            const attempt = route.request().url().endsWith("/CreateUploadTicket") ? ++tickets : ++confirmations;
            if (attempt !== 2) return route.continue();
            return route.fulfill({
              status: 200, body: "",
              headers: { "content-type": "application/grpc-web+proto", "grpc-status": "8",
                "access-control-allow-origin": new URL(baseURL!).origin, "access-control-expose-headers": "grpc-status" }
            });
          });
          await panel.getByLabel("Choose photos or videos").setInputFiles(
            names.map(name => resolve("tests/playwright/fixtures", name)));
          await panel.getByRole("button", { name: "Upload 2 files" }).click();
          await expect(pending).toHaveCount(1);
          await expect(selected).toContainText(names[1]);
          await expect(selected).not.toContainText(names[0]);
          const retry = selected.getByRole("button", { name: /upload for review|retry upload/i });
          await expect.poll(() => tickets).toBe(2);
          await expect(retry).toBeEnabled();
          expect(confirmations).toBe(1);
          expect(puts).toBe(1);
          expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
          await retry.click();
          await expect.poll(() => confirmations).toBe(2);
          await expect(retry).toBeEnabled();
          await expect(pending).toHaveCount(1);
          await expect(selected).toContainText(names[1]);
          await retry.click();
          await expect(pending).toHaveCount(2);
          await expect(selected).toBeHidden();
          const rowIds = async () => (await pending.locator("div:first-child > .muted-text").allTextContents()).sort();
          const before = await rowIds();
          expect(new Set(before).size).toBe(2);
          await page.reload();
          await expect(pending).toHaveCount(2);
          expect(JSON.stringify(await rowIds()) === JSON.stringify(before)).toBe(true);
          expect(tickets).toBe(3);
          expect(confirmations).toBe(3);
          expect(puts).toBe(2);
        } finally {
          await context.close();
          await safari?.close();
        }
      });
  }
}
