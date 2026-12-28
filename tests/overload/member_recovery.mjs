// Only invoked by the isolated --member-recovery rehearsal. All mail and URLs stay in memory.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { expect } from "@playwright/test";

async function readMail(mailbox, path) {
  const response = await fetch(mailbox + "/api/v1/" + path, {
    redirect: "error", signal: AbortSignal.timeout(5000)
  });
  assert.equal(response.status, 200);
  return response.json();
}

async function resetLink(mailbox, recipient, issuer, seen) {
  const { messages, total } = await readMail(mailbox, "messages");
  assert.equal(total, seen.size + 1);
  const fresh = messages.filter(message => !seen.has(message.ID));
  assert.equal(fresh.length, 1);
  const [{ ID }] = fresh;
  assert.match(ID, /^[A-Za-z0-9-]+$/);
  const mail = await readMail(mailbox, "message/" + ID);
  assert.deepEqual(mail.To.map(entry => entry.Address), [recipient]);
  assert.equal((mail.Cc?.length ?? 0) + (mail.Bcc?.length ?? 0), 0);
  const links = mail.Text.match(/https?:\/\/\S+/gu) ?? [];
  assert.equal(links.length, 1);
  const url = new URL(links[0]);
  assert.equal(url.origin + url.pathname, issuer + "/login-actions/action-token");
  assert.ok(!url.username && !url.password && url.searchParams.get("key"));
  seen.add(ID);
  return url.href;
}

async function requestReset(page, origin, issuer, handle, step) {
  step("reset entry");
  await page.goto(origin + "/auth/login");
  await page.getByRole("button", { name: "Decline analytics" }).click();
  await page.getByRole("link", { name: "Forgot your password?" }).click();
  await page.waitForURL(url => url.origin + url.pathname === issuer + "/protocol/openid-connect/forgot-credentials");
  const params = new URL(page.url()).searchParams;
  assert.equal(params.get("client_id"), "illamhelp-member-web");
  assert.equal(params.get("redirect_uri"), origin + "/auth/oidc/callback");
  assert.equal(params.get("code_challenge_method"), "S256");
  step("reset instructions");
  await expect(page.getByRole("heading", { name: "Reset your password" })).toBeVisible();
  await expect(page.getByText("Enter your username or email to request a password reset link.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Back to sign in" })).toBeVisible();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  const submit = page.getByRole("button", { name: "Continue", exact: true });
  step("reset feedback");
  await submit.click();
  await expect(page.getByText("Enter your username or email.", { exact: true })).toBeVisible();
  await page.getByLabel("Username or email", { exact: true }).fill(handle);
  await submit.click();
  step("reset confirmation");
  const confirmation = "If an account matches, check your email for a reset link.";
  await expect(page.getByText(confirmation, { exact: true })).toBeVisible();
  const visible = await page.locator("body").innerText();
  assert.ok(!visible.includes(handle));
  return visible;
}

export async function checkRecovery({ origin, issuer, username, mailbox, index, open, step }) { // TC-LNG-004-A
  step("empty mailbox");
  const { total, messages } = await readMail(mailbox, "messages");
  assert.equal(total, index);
  const seen = new Set(messages.map(message => message.ID));
  const recipient = username + "@example.test";
  const replacement = "Aa9!" + randomBytes(24).toString("hex");
  const theme = index ? "dark" : "light";
  const width = index ? 320 : 1440;
  let unknown, link;
  await open("reset", theme, width, async page => {
    unknown = await requestReset(page, origin, issuer, index ? "absent" : "absent@example.test", step);
  });
  assert.equal((await readMail(mailbox, "messages")).total, index);
  await open("changed", theme, width, async page => {
    const known = await requestReset(page, origin, issuer, index ? username : recipient, step);
    assert.equal(known, unknown);
    step("reset delivery");
    link = await resetLink(mailbox, recipient, issuer, seen);
    step("password change");
    await page.goto(link);
    await expect(page.getByRole("heading", { name: "Choose a new password" })).toBeVisible();
    await expect(page.getByRole("checkbox", { name: "Sign out on other devices" })).toBeVisible();
    const password = page.getByLabel("New password", { exact: true });
    const confirm = page.getByLabel("Confirm password", { exact: true });
    const submit = page.getByRole("button", { name: "Continue", exact: true });
    step("password mismatch");
    await password.fill(replacement);
    await confirm.fill(replacement + "x");
    await submit.click();
    await expect(page.getByText("The passwords don’t match. Enter the same password in both fields.")).toBeVisible();
    step("password change");
    await password.fill(replacement);
    await confirm.fill(replacement);
    await submit.click();
  });
  step("consumed link");
  await open("consumed", theme, width, async page => {
    const response = await page.goto(link);
    assert.equal(response.status(), 400);
    await expect(page.getByLabel("New password", { exact: true })).toHaveCount(0);
    await expect(page.getByText("This link is no longer valid. Return to the app to request a new one.")).toBeVisible();
  });
  assert.equal((await readMail(mailbox, "messages")).total, seen.size);
  return replacement;
}
