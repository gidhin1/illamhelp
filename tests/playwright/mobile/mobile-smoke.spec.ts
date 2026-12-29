import { expect, Page, test } from "@playwright/test";
import { makeUser } from "../utils/flow-helpers";
import { completeMobileRegistration, fillRegister, openRegister, registerAccount } from "../utils/mobile-registration";

async function openPostedJobs(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Open navigation menu" }).click();
  await page.getByTestId("drawer-nav-jobs-toggle").click();
  await page.getByRole("button", { name: "Posted by me", exact: true }).click();
  await expect(page.getByText("Create job", { exact: true })).toBeVisible();
}

test("mobile registration validates a short user id in the UI", async ({ page }) => {
  await openRegister(page);
  await fillRegister(page);
  await page.getByLabel("Member ID").fill("ab");
  await page.getByRole("button", { name: "Create account" }).click();

  await expect(page.getByRole("alert")).toContainText("For your member ID, use 3–64 characters");
  await expect(page.getByLabel("Member ID")).toHaveValue("ab");
});

test("TC-IDN-007-A mobile registration blocks sign-in until email verification, then supports navigation and sign out", async ({ page }) => {
  test.setTimeout(30_000);
  await openRegister(page);
  await completeMobileRegistration(page, makeUser("both"), { checkResend: true });
  await expect(page.getByRole("button", { name: "Home" })).toBeVisible();
  await expect(page.getByTestId("tab-jobs-discover")).toBeVisible();
  await expect(page.getByTestId("tab-privacy")).toBeVisible();
  await expect(page.getByTestId("tab-profile")).toBeVisible();
  await page.getByRole("button", { name: "Open navigation menu" }).click();
  await expect(page.getByTestId("drawer-nav-people")).toBeVisible();
  await expect(page.getByTestId("drawer-nav-verify")).toBeVisible();
  await page.getByRole("button", { name: "Sign out" }).click();

  await expect(page.getByRole("tab", { name: "Sign in" })).toBeVisible();
});

test("mobile posted jobs validates the draft then creates a connections-only job", async ({ page }) => {
  const jobTitle = `Mobile job ${Date.now().toString(36).slice(-5)}`;
  await registerAccount(page);
  await openPostedJobs(page);

  await page.getByLabel("Category").fill("p");
  await page.getByLabel("Title").fill("fix");
  await page.getByLabel("Description").fill("short");
  await page.getByLabel("Location").fill("x");
  await page.getByRole("button", { name: "Post job" }).click();
  await expect(page.getByRole("alert")).toContainText("Category must be at least 2 characters");

  await page.getByLabel("Category").fill("plumber");
  await page.getByLabel("Title").fill(jobTitle);
  await page.getByLabel("Description").fill("Need trusted assistance to repair a leaking sink.");
  await page.getByLabel("Location").fill("Kochi");
  await page.getByTestId("jobs-visibility-connections").click();
  await page.getByRole("button", { name: "Post job" }).click();

  await expect(page.getByText("Job posted.")).toBeVisible();
  await expect(page.getByText(jobTitle, { exact: true }).last()).toBeVisible();
  await expect(page.getByTestId(/^jobs-inventory-/).filter({ hasText: jobTitle }).getByText(/^\u2068Connections only\u2069 · \u2068/)).toBeVisible();
});

test("TC-PRF-008-A mobile profile edits contact and service details through visible controls", async ({ page }) => {
  await registerAccount(page);
  await page.getByRole("button", { name: "Open profile" }).click();

  await page.getByRole("button", { name: "Edit profile", exact: true }).click();
  await page.getByLabel("City").fill("Kochi");
  await page.getByLabel("Area").fill("Kakkanad");
  const services = page.getByLabel("Services you offer (separated by commas)");
  await expect(services).toHaveValue("");
  await services.fill("plumber, cleaner");
  await page.getByLabel("Phone", { exact: true }).fill("+919812345678");
  await page.getByRole("button", { name: "Save profile" }).click();

  await expect(page.getByText("Profile updated.")).toBeVisible();
  await expect(page.getByText("Kochi")).toBeVisible();
  await expect(page.getByText("plumber")).toBeVisible();
  await services.fill('"Heating, ventilation');
  await page.getByRole("button", { name: "Save profile" }).click();
  await expect(page.getByText(/Check the quotation marks/)).toBeVisible();
  await services.fill("");
  await page.getByRole("button", { name: "Save profile" }).click();
  await expect(page.getByText("Profile updated.")).toBeVisible();
  await expect(page.getByText("plumber", { exact: true })).toHaveCount(0);
  await expect(services).toHaveValue("");
});

test("mobile verification requires an uploaded private document before submission", async ({ page }) => {
  await registerAccount(page);
  await page.getByRole("button", { name: "Open navigation menu" }).click();
  await page.getByTestId("drawer-nav-verify").click();

  await expect(page.getByRole("heading", { name: "Verify your profile" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Add private document" })).toBeEnabled();
  await expect(page.getByText("No available documents here. Upload a private document to continue.")).toBeVisible();
  await expect(page.getByTestId("verification-document-count")).toHaveText("0 documents selected · 0 bytes");
  await expect(page.getByRole("button", { name: "Submit verification request" })).toBeDisabled();
});

test("mobile registration clears each password and acceptance on a tab change", async ({ page }) => {
  await openRegister(page);
  await page.getByLabel("First name").fill("Registration draft");
  await page.getByLabel("Password").fill("Registration draft");
  const agreement = page.getByTestId("auth-register-legal-acceptance");
  await agreement.click();
  await expect(agreement).toBeChecked();
  const signIn = page.getByRole("tab", { name: "Sign in" });
  await signIn.click();
  const username = page.getByTestId("auth-login-username");
  const password = page.getByTestId("auth-login-password");
  await username.fill("example.member");
  await password.fill("Login draft");
  await page.getByRole("tab", { name: "Create account" }).click();
  await expect(page.getByLabel("First name")).toHaveValue("Registration draft");
  await expect(page.getByLabel("Password")).toHaveValue("");
  await expect(agreement).not.toBeChecked();
  await signIn.click();
  await expect(username).toHaveValue("example.member");
  await expect(password).toHaveValue("");
});

test("mobile registration keeps draft and consent when closing a policy", async ({ page }) => {
  await openRegister(page);
  await page.getByLabel("First name").fill("Registration draft");
  for (const [control, heading] of [
    ["auth-open-terms", "Terms and Conditions"],
    ["auth-open-privacy-policy", "Privacy Policy"],
    ["auth-open-faq", "Frequently asked questions"]
  ]) {
    await page.getByTestId(control).click();
    await expect(page.getByRole("heading", { name: heading, exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Close", exact: true }).click();
    await expect(page.getByLabel("First name")).toHaveValue("Registration draft");
    await expect(page.getByTestId("auth-register-legal-acceptance")).not.toBeChecked();
  }
});

test("mobile navigation drawer opens and closes from explicit controls", async ({ page }) => {
  await registerAccount(page);

  await page.getByRole("button", { name: "Open navigation menu" }).click();
  await expect(page.getByRole("button", { name: "Close navigation menu" })).toBeVisible();
  await expect(page.getByTestId("app-drawer-scrim")).toBeVisible();
  await expect(page.getByTestId("drawer-signout")).toBeVisible();
  await expect(page.getByTestId("theme-system")).toBeVisible();

  const viewport = page.viewportSize();
  const closeX = Math.max((viewport?.width ?? 390) - 12, 12);
  await page.getByTestId("app-drawer-scrim").click({ force: true, position: { x: closeX, y: 24 } });
  await expect(page.getByRole("button", { name: "Close navigation menu" })).not.toBeVisible();
});

test("mobile header profile shortcut opens profile screen", async ({ page }) => {
  await registerAccount(page);
  await page.getByRole("button", { name: "Open profile" }).click();

  await expect(page.getByText("Your profile", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Edit profile", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Save profile" })).toHaveCount(0);
  await expect(page.getByTestId("profile-signout")).toBeVisible();
});
