import { expect, test } from "@playwright/test";

test("Changing tabs clears login validation and keeps registration above the analytics choice", async ({ page }) => {
  test.setTimeout(60_000);
  await page.goto("/");
  const submit = page.getByTestId("auth-login-submit");
  await expect(submit).toBeVisible({ timeout: 35_000 });
  await submit.click();
  const error = page.getByTestId("auth-error-banner");
  await expect(error).toContainText("Enter your username or email.");
  await page.getByTestId("auth-mode-login").click();
  await expect(error).toBeVisible();
  await page.getByTestId("auth-mode-register").click();
  const create = page.getByTestId("auth-register-submit");
  await expect(create).toBeVisible();
  await expect(error).toHaveCount(0);
  await create.scrollIntoViewIfNeeded();
  const choice = page.getByRole("button", { name: "Allow analytics" });
  await expect(choice).toBeVisible();
  const [button, banner] = await Promise.all([create.boundingBox(), choice.boundingBox()]);
  expect(button!.y + button!.height).toBeLessThanOrEqual(banner!.y);
  await create.click({ trial: true });
});
