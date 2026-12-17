import { expect, test } from "@playwright/test";
import { declineMemberAnalytics } from "../utils/flow-helpers";

// Synthetic onboarding sessions only. No deletion reaches the API.
for (const change of ["before submit", "while pending", "no change"]) {
  test(`TC-SES-005-B deletion confirmation belongs to one login · ${change}`, async ({ page, context, baseURL }) => {
    test.setTimeout(25_000);
    const first = "a".repeat(43);
    const second = "b".repeat(43);
    const switchTo = (value: string) => context.addCookies([
      { name: "illamhelp_member_active", value, url: baseURL! }
    ]);
    await switchTo(first);
    await page.route("**/api/member/auth/me", route => route.fulfill({ status: 401 }));
    await page.route("**/api/member/auth/member-onboarding", route => route.fulfill({ json: { complete: false } }));
    let submissions = 0;
    let logouts = 0;
    await page.route("**/api/member/logout", route => {
      logouts++;
      return route.fulfill({ json: { success: true } });
    });
    await page.route("**/api/member/auth/account-deletion", async route => {
      submissions++;
      expect(route.request().headers()["x-illamhelp-confirmed-login"]).toBe(first);
      expect(route.request().headers().authorization).toBeUndefined();
      expect(route.request().postDataJSON()).toEqual({ text: "DELETE" });
      if (change === "while pending") await switchTo(second);
      await route.fulfill({ json: { accepted: true } });
    });
    await page.goto("/delete-account");
    await declineMemberAnalytics(page);
    await page.getByLabel("Type DELETE to confirm").fill("DELETE");
    if (change === "before submit") await switchTo(second);
    await page.getByRole("button", { name: "Permanently delete account" }).click();
    const receipt = page.getByText("Account deletion requested.", { exact: false });
    if (change === "no change") {
      await expect(receipt).toBeVisible();
      await expect.poll(() => logouts).toBe(1);
    } else {
      await expect(page.getByText(/Your sign-in changed/)).toBeVisible();
      await expect(receipt).not.toBeVisible();
      const reload = page.getByRole("button", { name: "Reload account" });
      await expect(reload).toBeVisible();
      for (const width of [1440, 1024, 820, 768, 390, 320]) {
        await page.setViewportSize({ width, height: 900 });
        await expect(reload).toBeVisible();
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      }
      await reload.click();
      await expect(page.getByLabel("Type DELETE to confirm")).toHaveValue("");
      expect(logouts).toBe(0);
    }
    expect(submissions).toBe(change === "before submit" ? 0 : 1);
  });
}
