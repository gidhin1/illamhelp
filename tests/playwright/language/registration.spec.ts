import { expect, test } from "@playwright/test";
import { checkLayout, openForm } from "./form-layout";

test("TC-LNG-004-C registration keeps consent and first-name feedback readable", async ({ page }, info) => {
  const form = await openForm(page, info, "/auth/register");
  const create = form.getByRole("button", { name: /Create account/ });
  await expect(create).toBeDisabled();
  await form.getByRole("checkbox", { name: /I agree to the current Terms/ }).check();
  await create.click();
  await expect(form.getByRole("textbox", { name: /First name/ })).toBeFocused();
  await expect(form.getByText(/Enter a first name/)).toBeVisible();
  await checkLayout(page, info);
});
