import { defineConfig } from "@playwright/test";

// The disposable fixture starts its own production member build and API.
// Never fall back to the development servers or a non-local deployment.
const baseURL = process.env.PW_WEB_BASE_URL;
if (!baseURL || !/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(baseURL)) {
  throw new Error("Set PW_WEB_BASE_URL to the local card fixture URL.");
}

export default defineConfig({
  testDir: "./web",
  testMatch: "card-growth.spec.ts",
  workers: 1,
  retries: 0,
  expect: { timeout: 10_000 },
  use: {
    baseURL,
    headless: true,
    serviceWorkers: "block",
    trace: "off",
    video: "off",
    screenshot: "off",
    launchOptions: { env: { HOME: process.env.HOME, PATH: process.env.PATH } }
  },
  projects: [
    { name: "chromium", use: { browserName: "chromium" } },
    { name: "webkit", use: { browserName: "webkit" } }
  ]
});
