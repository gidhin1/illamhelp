import { expect, test } from "@playwright/test";
import { declineMemberAnalytics } from "../utils/flow-helpers";

test("TC-LNG-004-E member sign-in identifies missing fields and clears rejected passwords", async ({ page }) => {
  await page.goto("/auth/login");
  await declineMemberAnalytics(page);
  const main = page.getByRole("main");
  const submit = main.getByRole("button", { name: "Sign in", exact: true });
  const username = main.getByLabel("Username or email", { exact: true });
  const password = main.getByLabel("Password", { exact: true });
  await submit.click();
  await expect(username).toBeFocused();
  await expect(username).toHaveAccessibleDescription("Enter your username or email.");
  const member = `absent_${Date.now().toString(36)}`;
  await username.fill(member);
  await submit.click();
  await expect(password).toBeFocused();
  await expect(password).toHaveAccessibleDescription("Enter your password.");
  await password.fill("example-only");
  await submit.click();
  await expect(main.getByRole("alert")).toHaveText("Check your username or email and password.");
  await expect(username).toHaveValue(member);
  await expect(password).toHaveValue("");
  await expect(submit).toBeEnabled();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
