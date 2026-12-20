// TC-UXQ-009-A. Point this at the matching local production build, never next dev.
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

const limit = 632_005;
const count = 5;
const viewport = { width: 1440, height: 900 };
class InvalidSample extends Error {}

export function loginUrl(origin) {
  const url = new URL(origin);
  if (!["http:", "https:"].includes(url.protocol) || !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)
      || url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
    throw new InvalidSample("Supply the loopback origin of the production member web server.");
  }
  return new URL("/auth/login", url).href;
}

export function measureScripts(pageUrl, references, entries) {
  // Count one body per URL even when the initial document both preloads and runs it.
  const { origin } = new URL(pageUrl);
  const urls = new Set();
  for (const reference of references) {
    const url = new URL(reference, pageUrl);
    if (!url.pathname.startsWith("/_next/static/") || !url.pathname.endsWith(".js")) continue;
    if (url.origin !== origin) throw new InvalidSample("Unexpected Next.js asset origin.");
    url.hash = "";
    urls.add(url.href);
  }
  if (!urls.size) throw new InvalidSample("The initial HTML contains no executable Next.js scripts.");

  const scripts = [...urls].sort().map(url => {
    const matches = entries.filter(entry => entry.name === url);
    const size = matches[0]?.decodedBodySize;
    if (!Number.isSafeInteger(size) || size <= 0 ||
        matches.some(entry => entry.responseStatus !== 200 || entry.decodedBodySize !== size)) {
      throw new InvalidSample("Missing, failed or conflicting Next.js script timing.");
    }
    // Query strings are used to match the resource, never retained in the report.
    return { url: new URL(url).pathname, decodedBodySize: size };
  });
  return { scripts, total: scripts.reduce((sum, script) => sum + script.decodedBodySize, 0) };
}

export function verdict(totals) {
  if (totals.length !== count || totals.some(value => !Number.isSafeInteger(value) || value <= 0)) {
    throw new InvalidSample("Exactly five complete samples are required.");
  }
  const median = [...totals].sort((a, b) => a - b)[2];
  return { limit, median, passed: median <= limit };
}

async function sample(browser, url, build, expect) {
  const context = await browser.newContext({ viewport, serviceWorkers: "block" });
  try {
    const page = await context.newPage();
    const response = await page.goto(url, { waitUntil: "load" });
    if (response?.status() !== 200 || response.url() !== url) throw new InvalidSample("Login did not load directly.");
    const html = await response.text();
    if (!html.includes(build)) throw new InvalidSample("Login does not match the local web production build.");
    const main = page.getByRole("main");
    const submit = main.getByRole("button", { name: "Sign in", exact: true });
    const signIn = submit.or(main.getByRole("link", { name: "Sign in with password", exact: true }));
    await expect(signIn).toBeVisible();
    await expect(signIn).toBeEnabled();
    if (await submit.isVisible()) {
      for (const label of ["Username or email", "Password"]) {
        const input = main.getByLabel(label, { exact: true });
        await expect(input).toBeVisible();
        await expect(input).toBeEditable();
      }
    }

    const { references, entries } = await page.evaluate(source => {
      // An inert template avoids running scripts or triggering new downloads. The
      // hydrated DOM can contain extra scripts that were not in the navigation.
      const template = document.createElement("template");
      template.innerHTML = source;
      const references = Array.from(template.content.querySelectorAll(
        'script[src]:not([nomodule]),link[rel~="preload"][as="script"],link[rel~="modulepreload"]'
      ), element => element.getAttribute(element.tagName === "SCRIPT" ? "src" : "href"));
      const entries = performance.getEntriesByType("resource")
        .map(({ name, decodedBodySize, responseStatus }) => ({ name, decodedBodySize, responseStatus }));
      return { references, entries };
    }, html);
    return measureScripts(url, references, entries);
  } finally {
    await context.close();
  }
}

async function main() {
  const url = loginUrl(process.argv[2] ?? "http://127.0.0.1:3100");
  const build = (await readFile(new URL("../../web/.next/BUILD_ID", import.meta.url), "utf8")).trim();
  if (!/^[a-zA-Z0-9_-]+$/.test(build)) throw new InvalidSample("Missing production build identifier.");
  const { chromium, expect } = await import("@playwright/test");
  const browser = await chromium.launch({ headless: true });
  try {
    const runs = [];
    for (let i = 0; i < count; i++) runs.push(await sample(browser, url, build, expect));
    const result = verdict(runs.map(run => run.total));
    console.log(JSON.stringify({ test: "TC-UXQ-009-A", url, build, chromium: browser.version(), viewport, runs, ...result }, null, 2));
    if (!result.passed) process.exitCode = 1;
  } finally {
    await browser.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => {
    console.error(error instanceof InvalidSample ? error.message :
      "Invalid login sample. Check the production build, Chromium installation and sign-in controls.");
    process.exitCode = 2;
  });
}
