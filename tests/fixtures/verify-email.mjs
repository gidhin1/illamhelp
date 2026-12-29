// Disposable members only. Keep mailbox contents, action URLs and cookies in memory.
import { setTimeout as sleep } from "node:timers/promises";
import { pathToFileURL } from "node:url";

function loopback(origin) {
  if (!/^http:\/\/(?:localhost|127\.0\.0\.1):[1-9]\d{0,4}$/.test(origin)) throw new Error();
  return new URL(origin).origin;
}

async function readMail(mailbox, path) {
  const response = await fetch(mailbox + "/api/v1/" + path, {
    redirect: "error", signal: AbortSignal.timeout(5000)
  });
  if (response.status !== 200) throw new Error();
  return response.json();
}

async function delivery(mailbox, email, expectedMessages) {
  const deadline = Date.now() + 15_000;
  do {
    const { messages } = await readMail(mailbox, "search?query=" + encodeURIComponent("to:" + email));
    const exact = messages.filter(message => message.To?.some(entry => entry.Address === email));
    if (exact.length >= expectedMessages) {
      const [{ ID }] = exact;
      if (exact.length !== expectedMessages || !/^[A-Za-z0-9-]+$/.test(ID)) throw new Error();
      const mail = await readMail(mailbox, "message/" + ID);
      if (mail.To.length !== 1 || mail.To[0].Address !== email || mail.Cc?.length || mail.Bcc?.length) {
        throw new Error();
      }
      const links = mail.Text.match(/https?:\/\/\S+/gu);
      if (links?.length !== 1) throw new Error();
      return links[0];
    }
    await sleep(200);
  } while (Date.now() < deadline);
  throw new Error();
}

function localAction(link, realm, path, email) {
  const url = new URL(link);
  if (url.origin + url.pathname !== realm + "/login-actions/" + path ||
      url.username || url.password || url.hash) throw new Error();
  let claims;
  const allowed = new Set(["client_id", "tab_id", "client_data"]);
  if (path === "action-token") {
    allowed.add("key");
    // Filter out recovery links and unrelated accounts. Keycloak validates the signature.
    const payload = url.searchParams.get("key").split(".")[1];
    claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (claims.typ !== "verify-email" || claims.eml !== email || claims.iss !== realm) throw new Error();
  }
  for (const key of url.searchParams.keys()) {
    if (!allowed.delete(key)) throw new Error();
  }
  return { url, claims };
}

export function verificationRedirect(issuer, source, location) {
  const realm = loopback(issuer) + "/realms/illamhelp";
  if (!source.startsWith(realm + "/login-actions/action-token?")) throw new Error();
  return localAction(location, realm, "required-action").url.href;
}

// Only the disposable browser rehearsal needs to hold a link until expiry.
// Keep the action and its claims in memory. Keycloak still authenticates it.
export async function verificationAction(mailbox, issuer, email, count) {
  if (!/^verify_[0-9a-f]{16}@example\.test$/.test(email) || ![1, 2].includes(count)) throw new Error();
  const realm = loopback(issuer) + "/realms/illamhelp";
  const link = await delivery(loopback(mailbox), email, count);
  const { url, claims: { sub, exp } } = localAction(link, realm, "action-token", email);
  if (typeof sub !== "string" || !sub || !Number.isSafeInteger(exp)) throw new Error();
  return { href: url.href, subject: sub, expires: exp * 1000 };
}

export async function verifyFixtureEmail(email, receipt, options) {
  if (receipt?.code !== "EMAIL_VERIFICATION_REQUIRED" || Object.keys(receipt).length !== 1) {
    throw new Error("Expected a verification receipt without a session.");
  }
  await confirmDelivery(email, options);
}

async function confirmDelivery(email, { kindCluster = false, expectedMessages = 1 } = {}) {
  let stage = "fixture validation";
  try {
    if (!/^[a-z0-9_-]+@(?:example|illamhelp)\.test$/.test(email) || ![1, 2].includes(expectedMessages)) {
      throw new Error();
    }
    const mailbox = kindCluster ? "http://illamhelp-mailpit:8025" :
      loopback(process.env.P12_MAILPIT ?? "http://127.0.0.1:8025");
    const issuer = kindCluster ? "http://illamhelp-keycloak:8080" :
      loopback(process.env.P12_KC ?? process.env.KEYCLOAK_URL ?? "http://localhost:8080");
    const realm = issuer + "/realms/illamhelp";
    stage = "Mailpit delivery";
    const link = await delivery(mailbox, email, expectedMessages);

    // A fresh Keycloak session requires confirmation and a final same-realm
    // navigation to finish the single-use action. Never follow arbitrary redirects.
    const cookies = new Map();
    async function visit(href, path, status) {
      const { url } = localAction(href, realm, path, email);
      const response = await fetch(url, {
        headers: cookies.size ? { Cookie: [...cookies.values()].join("; ") } : {},
        redirect: "manual", signal: AbortSignal.timeout(5000)
      });
      if (response.status !== status) throw new Error();
      for (const cookie of response.headers.getSetCookie()) {
        const [pair] = cookie.split(";");
        cookies.set(pair.split("=")[0], pair);
      }
      return response;
    }
    stage = "verification link";
    const page = await visit(link, "action-token", 200);
    const links = [...(await page.text()).matchAll(/<a\b[^>]*\bhref="([^"]*\/login-actions\/action-token\?[^"]+)"/gu)];
    if (links.length !== 1 || !cookies.size) throw new Error();
    stage = "Keycloak confirmation";
    const confirmed = await visit(links[0][1].replaceAll("&amp;", "&"), "action-token", 302);
    await confirmed.body?.cancel();
    const result = await visit(confirmed.headers.get("location"), "required-action", 200);
    await result.body?.cancel();
  } catch {
    throw new Error("Synthetic email verification failed during " + stage + ".");
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await confirmDelivery(process.argv[2], { expectedMessages: Number(process.argv[3] ?? 1) });
  } catch (error) {
    console.error(error.message, "Check P12_MAILPIT and P12_KC.");
    process.exitCode = 1;
  }
}
