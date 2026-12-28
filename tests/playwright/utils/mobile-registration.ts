import { expect, Page } from "@playwright/test";
import { makeUser, type E2eUser } from "./flow-helpers";
import { expectVerificationResent, submitForVerification, verifyEmail } from "./email-verification";

export async function openRegister(page: Page): Promise<void> {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: /Find help at home\.\s*Find work nearby\./ })).toBeVisible();
  await page.getByRole("button", { name: "Decline analytics" }).click();
  await page.getByRole("tab", { name: "Create account" }).click();
  await expect(page.getByRole("button", { name: "Create account" })).toBeVisible();
}

export async function fillRegister(page: Page, user = makeUser("both")): Promise<void> {
  await page.getByLabel("First name").fill("Mobile");
  await page.getByLabel("Email").fill(user.email);
  await page.getByLabel("Member ID").fill(user.username);
  await page.getByLabel("Password").fill(user.password);
}

export async function completeMobileRegistration(
  page: Page,
  user: E2eUser,
  { tap = false, checkResend = false } = {}
) {
  await fillRegister(page, user);
  await page.getByTestId("auth-register-legal-acceptance").click();
  await submitForVerification(page, user.email, page.getByRole("button", { name: "Create account" }), tap);
  await expect(page.getByTestId("auth-verification-banner")).toContainText("Check your email.");
  await expect(page.getByTestId("tab-home")).toHaveCount(0);
  const username = page.getByTestId("auth-login-username");
  const password = page.getByTestId("auth-login-password");
  const signIn = page.getByTestId("auth-login-submit");
  await expect(username).toHaveValue("");
  await expect(password).toHaveValue("");
  if (checkResend) {
    await username.fill(user.username);
    await password.fill(user.password);
    await expectVerificationResent(page, signIn);
    await expect(page.getByTestId("auth-error-banner")).toContainText("Check your email.");
    await expect(password).toHaveValue("");
    await expect(page.getByTestId("tab-home")).toHaveCount(0);
  }
  await verifyEmail(page, user.email, checkResend);
  await username.fill(user.username);
  await password.fill(user.password);
  await signIn.click();
  await expect(page.getByText("Your jobs and updates")).toBeVisible();
}

export async function registerAccount(page: Page, user = makeUser("both")): Promise<string> {
  await openRegister(page);
  await completeMobileRegistration(page, user);
  return user.username;
}
