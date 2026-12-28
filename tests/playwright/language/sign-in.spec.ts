import { expect, test } from "@playwright/test";
import { checkLayout, openForm } from "./form-layout";

test("TC-LNG-004-C sign-in keeps the required field and its feedback readable", async ({ page }, info) => {
  const form = await openForm(page, info, "/auth/login");
  const username = form.getByRole("textbox", { name: /Username or email/ });
  if (info.project.metadata.app === "admin") {
    await expect(form.getByRole("textbox", { name: /Authenticator code/ })).toBeVisible();
  }
  await form.getByRole("button", { name: /Sign in([ ⟧]|$)/ }).click();
  await expect(username).toBeFocused();
  await expect(form.getByText(/Enter your username or email\./)).toBeVisible();
  await checkLayout(page, info);
});
