import { expect, Page } from "@playwright/test";
import { makeUser } from "./flow-helpers";

export async function openRegister(page: Page): Promise<void> {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: /Find help at home\.\s*Find work nearby\./ })).toBeVisible();
  await page.getByRole("button", { name: "Decline analytics" }).click();
  await page.getByRole("tab", { name: "Create account" }).click();
  await expect(page.getByRole("button", { name: "Create account" })).toBeVisible();
}

export async function fillRegister(page: Page): Promise<string> {
  const user = makeUser("both");
  await page.getByLabel("First name").fill("Mobile");
  await page.getByLabel("Email").fill(user.email);
  await page.getByLabel("Member ID").fill(user.username);
  await page.getByLabel("Password").fill(user.password);
  return user.username;
}

export async function registerAccount(page: Page): Promise<string> {
  await openRegister(page);
  const userId = await fillRegister(page);
  await page.getByTestId("auth-register-legal-acceptance").click();
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByText("Your jobs and updates")).toBeVisible();
  return userId;
}
