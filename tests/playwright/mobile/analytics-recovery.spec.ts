import { expect, test } from "@playwright/test";

test.use({ trace: "off", screenshot: "off", video: "off" });

for (const colorScheme of ["light", "dark"] as const) {
  test(`TC-DAT-005-A a failed opt-out can be saved again on compact Expo Web in ${colorScheme} mode`,
    async ({ page, baseURL }) => {
      test.skip(!baseURL || new URL(baseURL).hostname !== "127.0.0.1", "Use a disposable loopback session.");
      test.setTimeout(60_000);
      await page.setViewportSize({ width: 320, height: 680 });
      await page.emulateMedia({ colorScheme });
      await page.addInitScript(() => {
        const key = "illamhelp.analyticsConsent";
        if (localStorage.getItem(key)) return;
        localStorage.setItem(key, JSON.stringify({ analytics: "granted" }));
        const write = Storage.prototype.setItem;
        const remove = Storage.prototype.removeItem;
        let failOnce = true;
        Storage.prototype.setItem = function (name, value) {
          if (name === key && failOnce) throw new DOMException("Simulated full storage", "QuotaExceededError");
          return write.call(this, name, value);
        };
        Storage.prototype.removeItem = function (name) {
          if (name === key && failOnce) {
            failOnce = false;
            throw new DOMException("Simulated unavailable storage", "SecurityError");
          }
          return remove.call(this, name);
        };
      });
      await page.goto("/");
      const decline = page.getByRole("button", { name: "Decline analytics" });
      await expect(decline).toBeVisible({ timeout: 35_000 });
      await decline.click();
      const retry = page.getByRole("button", { name: "Retry saving" });
      await expect(retry).toBeInViewport();
      await expect(page.getByText("Analytics are off", { exact: true })).toBeVisible();
      await expect(page.getByRole("button", { name: "Allow analytics" })).toHaveCount(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
      await retry.click();
      await expect(retry).toHaveCount(0);
      const preference = () => page.evaluate(() => JSON.parse(localStorage.getItem("illamhelp.analyticsConsent") ?? "null"));
      expect(await preference()).toMatchObject({ analytics: "denied", ads: "denied" });
      await page.reload();
      await expect(page.getByRole("button", { name: "Sign in", exact: true }).first()).toBeVisible();
      await expect(decline).toHaveCount(0);
      await expect(retry).toHaveCount(0);
      expect(await preference()).toMatchObject({ analytics: "denied", ads: "denied" });
    });
}
