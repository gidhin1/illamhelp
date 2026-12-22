import { defineConfig } from "@playwright/test";

// These tests create members and read a synthetic staff backlog. Never start
// a development server or silently fall back to a pre-existing local service.
function loopback(name: string, protocol = "http:") {
  const value = process.env[name];
  const url = value && new URL(value);
  if (!url || url.protocol !== protocol || url.hostname !== "127.0.0.1" || url.username || url.password) {
    throw new Error(`Set ${name} to the disposable loopback service.`);
  }
  return url.href;
}

if (process.env.PW_STAFF_REVIEW_FIXTURE !== "true" || process.env.PW_DISPOSABLE_SIGNUP !== "true") {
  throw new Error("Enable the isolated staff fixture and disposable member signup before running recovery tests.");
}
const admin = loopback("PW_ADMIN_BASE_URL");
const member = loopback("PW_WEB_BASE_URL");
if (loopback("PW_API_BASE_URL") !== loopback("PW_ADMIN_API_BASE_URL")) {
  throw new Error("Use one disposable API for both clients.");
}
const firefox = process.env.PW_FIREFOX_WS_ENDPOINT && loopback("PW_FIREFOX_WS_ENDPOINT", "ws:");
const engines = (["chromium", "webkit", "firefox"] as const).map(browserName => ({
  browserName,
  connectOptions: browserName === "firefox" && firefox
    ? { wsEndpoint: firefox, exposeNetwork: "127.0.0.1", timeout: 25_000 }
    : undefined
}));

export default defineConfig({
  workers: 1,
  retries: 0,
  timeout: 90_000,
  expect: { timeout: 10_000 },
  reporter: "list",
  outputDir: "../../reports/qa/private/recovery",
  use: { headless: true, screenshot: "off", trace: "off", video: "off" },
  projects: [
    ...engines.flatMap(engine => (["light", "dark"] as const).flatMap(colorScheme =>
      [390, 1440].map(width => ({
        name: `member-${engine.browserName}-${colorScheme}-${width}`,
        testDir: "./web",
        testMatch: /job-recovery\.spec\.ts$/,
        use: { ...engine, baseURL: member, colorScheme, viewport: { width, height: 844 } }
      })))),
    ...engines.map(engine => ({
      name: `staff-${engine.browserName}`,
      testDir: "./admin",
      testMatch: /admin-e2e\.spec\.ts$/,
      grep: /staff backlog/,
      use: { ...engine, baseURL: admin }
    }))
  ]
});
