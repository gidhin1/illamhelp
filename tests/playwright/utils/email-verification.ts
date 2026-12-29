import { expect, type Locator, type Page } from "@playwright/test";

function loopback(value: string) {
  const url = new URL(value);
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password ||
      !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)) {
    throw new Error("Use isolated loopback services for disposable member registration.");
  }
  return url;
}

export function localOrigin(value: string) {
  const url = loopback(value);
  if (url.href !== url.origin + "/") throw new Error("Expected a loopback origin without a path or query.");
  return url.origin;
}

export function requireLocalServices() {
  for (const api of [process.env.PW_API_BASE_URL, process.env.PW_ADMIN_API_BASE_URL, process.env.PW_MOBILE_API_BASE_URL,
    process.env.PW_API_BASE_ORIGIN, process.env.PW_ADMIN_API_BASE_ORIGIN, process.env.PW_MOBILE_API_BASE_ORIGIN,
    process.env.NEXT_PUBLIC_API_BASE_URL, process.env.EXPO_PUBLIC_API_BASE_URL, process.env.WEB_AUTH_API_URL,
    process.env.NEXT_PUBLIC_MEDIA_GRPC_WEB_URL, process.env.EXPO_PUBLIC_MEDIA_GRPC_WEB_URL, process.env.WEB_AUTH_MEDIA_URL]) {
    if (api) loopback(api);
  }
}

export function requireLocalPage(page: Page, expected: string) {
  requireLocalServices();
  if (loopback(page.url()).origin !== localOrigin(expected)) throw new Error("Unexpected sign-in origin.");
}

function fixture(page: Page, email: string) {
  loopback(page.url());
  requireLocalServices();
  if (!/^[a-z0-9]+@i\.test$/.test(email)) throw new Error("Expected a generated test address.");
  const mailbox = localOrigin(process.env.PW_MAILPIT_BASE_URL ?? "http://127.0.0.1:8025");
  const keycloak = localOrigin(process.env.KEYCLOAK_URL ?? "http://localhost:8080");
  const realm = process.env.KEYCLOAK_REALM ?? "illamhelp";
  if (!/^[a-z0-9_.-]+$/i.test(realm)) throw new Error("Invalid test realm.");
  return { mailbox, issuer: `${keycloak}/realms/${realm}` };
}

// Observe the browser submission only. Never include the response body or
// action token in a failing assertion.
export async function submitForVerification(page: Page, email: string, submit: Locator, tap = false) {
  fixture(page, email);
  const [response] = await Promise.all([
    page.waitForResponse(r => r.url().endsWith("/auth/register") && r.request().method() === "POST"),
    tap ? submit.tap() : submit.click()
  ]);
  expect(response.status()).toBe(202);
  const receipt = await response.json();
  expect(Object.keys(receipt)).toEqual(["code"]);
  expect(receipt.code).toBe("EMAIL_VERIFICATION_REQUIRED");
}

export async function expectVerificationResent(page: Page, submit: Locator) {
  const [response] = await Promise.all([
    page.waitForResponse(r => r.url().endsWith("/auth/login") && r.request().method() === "POST"),
    submit.click()
  ]);
  expect(response.status()).toBe(403);
  const denial = await response.json();
  expect(denial.code).toBe("EMAIL_VERIFICATION_REQUIRED");
  expect("accessToken" in denial || "refreshToken" in denial).toBe(false);
}

async function checkActionLink(link: Locator, issuer: string, email: string) {
  await expect(link).toBeVisible();
  // Check the intended recipient and destination in the browser. Only the
  // issuer authenticates the signed action, after the real click.
  const matches = await link.evaluate((element, { issuer, email }) => {
    try {
      const url = new URL((element as HTMLAnchorElement).href);
      const keys = url.searchParams.getAll("key");
      if (url.origin + url.pathname !== issuer + "/login-actions/action-token" || url.username || url.password || url.hash ||
          keys.length !== 1 || !/^[\w-]+\.[\w-]+\.[\w-]+$/.test(keys[0]) ||
          [...url.searchParams.keys()].some(key => !["key", "client_id", "tab_id", "client_data"].includes(key))) return false;
      const payload = keys[0].split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
      const claims = JSON.parse(atob(payload));
      return claims.typ === "verify-email" && claims.eml === email && claims.iss === issuer;
    } catch {
      return false;
    }
  }, { issuer, email });
  if (!matches) throw new Error("Unexpected verification link. Check the recipient, disposable issuer and realm.");
}

export async function verifyEmail(page: Page, email: string, resent: boolean) {
  const { mailbox, issuer } = fixture(page, email);
  // Keep the inbox, action links and issuer cookies out of the app context.
  const context = await page.context().browser()!.newContext({ viewport: { width: 1440, height: 900 } });
  try {
    const inbox = await context.newPage();
    await inbox.goto(mailbox, { waitUntil: "domcontentloaded" });
    expect(new URL(inbox.url()).origin).toBe(mailbox);
    const search = inbox.getByRole("textbox", { name: "Search mailbox" });
    await search.fill(`to:${email}`);
    await search.press("Enter");
    await inbox.waitForURL(url => url.origin === mailbox && url.pathname === "/search" &&
      url.searchParams.get("q") === `to:${email}`, { waitUntil: "domcontentloaded" });
    const messages = inbox.getByRole("link", { name: `To: ${email}` });
    await expect(messages).toHaveCount(resent ? 2 : 1);
    await messages.first().click();
    const recipient = inbox.getByRole("row").filter({ has: inbox.getByRole("rowheader", { name: "To", exact: true }) });
    await expect(recipient.getByRole("link")).toHaveText(email);
    await expect(inbox.getByRole("rowheader", { name: /^(Cc|Bcc)$/i })).toHaveCount(0);
    const preview = inbox.getByRole("tabpanel", { name: "HTML", exact: true }).locator("iframe").contentFrame();
    const link = preview.getByRole("link");
    await checkActionLink(link, issuer, email);
    const [confirmation] = await Promise.all([inbox.waitForEvent("popup"), link.click()]);
    const confirm = confirmation.getByRole("link", { name: /^(?:»\s*)?Click here to proceed$/ });
    await checkActionLink(confirm, issuer, email);
    await confirm.click();
    await expect(confirmation.getByText(/Your (account has been updated|email address has been verified)\./)).toBeVisible();
    const done = new URL(confirmation.url());
    expect(done.origin + done.pathname).toBe(issuer + "/login-actions/required-action");
  } finally {
    await context.close();
  }
}
