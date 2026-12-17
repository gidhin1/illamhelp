import { expect, test } from "@playwright/test";
import { openSignedOutMemberHome, registerAuditMember } from "../utils/flow-helpers";

test.beforeEach(({ baseURL }) => {
  test.skip(process.env.PW_DISPOSABLE_SIGNUP !== "true" || !baseURL || new URL(baseURL).hostname !== "127.0.0.1",
    "Use disposable accounts on an isolated local member server.");
});

test("TC-SES-005-B a second login cannot reuse another member’s deletion confirmation", async ({ page, context, baseURL }) => {
  test.setTimeout(35_000);
  await registerAuditMember(page, baseURL!);
  await page.goto("/delete-account");
  const field = page.getByLabel("Type DELETE to confirm");
  await field.fill("DELETE");

  const other = await context.newPage();
  try {
    await openSignedOutMemberHome(other, "/");
    await registerAuditMember(other, baseURL!);
    await page.getByRole("button", { name: "Permanently delete account" }).click();
    await expect(page.getByText(/Your sign-in changed/)).toBeVisible();
    await expect(page.getByText(/Account deletion requested/)).toHaveCount(0);
    const reload = page.getByRole("button", { name: "Reload account" });
    for (const width of [1440, 1024, 820, 768, 390, 320]) {
      await page.setViewportSize({ width, height: 900 });
      await expect(reload).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    }
    await reload.click();
    await expect(field).toHaveValue("");
    await other.goto("/");
    await expect(other.getByRole("heading", { name: "Your jobs and updates" })).toBeVisible();
  } finally {
    await other.close();
  }
});

test("TC-SES-005-B a matching confirmation deletes only the disposable account", async ({ page, baseURL }) => {
  test.setTimeout(25_000);
  await registerAuditMember(page, baseURL!);
  await page.goto("/delete-account");
  await page.getByLabel("Type DELETE to confirm").fill("DELETE");
  await page.getByRole("button", { name: "Permanently delete account" }).click();
  await expect(page.getByText(/Account deletion requested/)).toBeVisible();
  await page.goto("/");
  await expect(page.getByRole("main").getByRole("link", { name: "Sign in", exact: true })).toBeVisible();
});
