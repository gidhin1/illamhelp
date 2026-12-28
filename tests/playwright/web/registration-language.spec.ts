import { expect, test } from "@playwright/test";
import { declineMemberAnalytics, makeUser, registerAuditMember } from "../utils/flow-helpers";

for (const theme of ["light", "dark"] as const) {
  test("TC-LNG-004-A registration explains invalid details before creating an account in " + theme, async ({ page }) => {
    await page.emulateMedia({ colorScheme: theme });
    await page.goto("/auth/register");
    if (process.env.PW_E2E_ANALYTICS_CONSENT !== "granted") {
      const choice = page.getByRole("main").getByRole("complementary", { name: "Analytics privacy choice" });
      await expect(choice).toHaveCSS("position", "static");
    }
    await declineMemberAnalytics(page);
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    const form = page.getByRole("main");
    const create = form.getByRole("button", { name: "Create account", exact: true });
    const consent = form.getByRole("checkbox", { name: /I agree to the current Terms and Conditions and Privacy Policy/ });
    const email = form.getByLabel("Email", { exact: true });
    const memberId = form.getByLabel("Member ID", { exact: true });
    const password = form.getByLabel("Password", { exact: true });
    await expect(consent).not.toBeChecked();
    await expect(create).toBeDisabled();
    await expect(memberId).toHaveAccessibleDescription(/lowercase.*3–64/);
    await expect(password).toHaveAccessibleDescription(/8–128.*A–Z.*a–z.*0–9/);
    await expect(form.getByRole("link", { name: "Terms and Conditions" })).toHaveAttribute("href", "/terms");
    await expect(form.getByRole("link", { name: "Privacy Policy" })).toHaveAttribute("href", "/privacy-policy");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

    const user = makeUser("both");
    await form.getByLabel("First name", { exact: true }).fill(user.firstName);
    await email.fill("member@invalid..test");
    await memberId.fill("ab");
    await password.fill("lowercase");
    await consent.check();
    await create.click();
    await expect(email).toBeFocused();
    await expect(form.getByRole("alert")).toContainText("Enter a valid email address");
    await email.fill(user.email);
    await create.click();
    await expect(memberId).toBeFocused();
    await expect(form.getByRole("alert")).toContainText("For your member ID, use 3–64 characters");
    await memberId.fill(user.username);
    await create.click();
    await expect(password).toBeFocused();
    await expect(form.getByRole("alert")).toContainText("Check your password");
    await expect(memberId).toHaveValue(user.username);
    await consent.uncheck();
    await expect(create).toBeDisabled();
    await expect(page).toHaveURL(/\/auth\/register$/);
  });
}

test("TC-IDN-007-A TC-LNG-004-A registration blocks sign-in until the resent email is verified, then opens Discover", async ({ page }) => {
  test.setTimeout(30_000);
  await registerAuditMember(page, "", true);
  await expect(page.getByRole("navigation", { name: "Job workspace sections" })).toBeVisible();
});
