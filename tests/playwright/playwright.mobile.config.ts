import { defineConfig, devices } from "@playwright/test";
import { existsSync } from "node:fs";
import { resolve } from "node:path";

import { pickBaseUrl, pickServerTarget, serverEnvironment } from "./server-targets";

const apiTarget = pickServerTarget(
  process.env.PW_MOBILE_API_BASE_ORIGIN,
  "http://localhost:4000",
  "http://localhost:4012"
);
const mobileTarget = pickBaseUrl(
  process.env.PW_MOBILE_BASE_URL,
  "http://localhost:3002",
  apiTarget.reuseExistingServer ? "http://localhost:3002" : "http://localhost:3102"
);
const mobileBaseUrl = mobileTarget.baseUrl;
// Booking tests submit from the worker's web session and review in the
// staff portal. Both must reach the same isolated API as Expo.
const verificationTargets = process.env.E2E_ADMIN_USERNAME && process.env.E2E_ADMIN_PASSWORD ? [
  { app: "web", ...pickBaseUrl(process.env.PW_WEB_BASE_URL, "http://localhost:3000",
    apiTarget.reuseExistingServer ? "http://localhost:3000" : "http://localhost:3100") },
  { app: "admin", ...pickBaseUrl(process.env.PW_ADMIN_BASE_URL, "http://localhost:3003",
    apiTarget.reuseExistingServer ? "http://localhost:3003" : "http://localhost:3103") }
] : [];
for (const target of verificationTargets) {
  process.env[target.app === "web" ? "PW_WEB_BASE_URL" : "PW_ADMIN_BASE_URL"] = target.baseUrl;
}
const apiBaseOrigin = apiTarget.baseUrl;
const apiBaseUrl = process.env.PW_MOBILE_API_BASE_URL ?? `${apiBaseOrigin.replace(/\/$/, "")}/api`;
const playwrightAuthRateLimitMax = process.env.PW_AUTH_RATE_LIMIT_MAX ?? "2000";
const apiPort = new URL(apiBaseOrigin).port || "4012";
const mobilePort = new URL(mobileBaseUrl).port || "3102";
const defaultCorsOrigins = [mobileTarget, ...verificationTargets].flatMap(target => {
  const { protocol, port } = new URL(target.baseUrl);
  return [`${protocol}//localhost:${port}`, `${protocol}//127.0.0.1:${port}`];
}).join(",");
const corsOrigins = process.env.PW_MOBILE_API_CORS_ORIGINS ?? defaultCorsOrigins;
const reuseExistingServer = process.env.PW_REUSE_EXISTING_SERVERS
  ? process.env.PW_REUSE_EXISTING_SERVERS === "true"
  : !process.env.CI;
const headless = process.env.PW_HEADLESS === "true";
const browserChannel = process.env.PW_BROWSER_CHANNEL;

process.env.PW_MOBILE_BASE_URL = mobileBaseUrl;
process.env.PW_MOBILE_API_BASE_ORIGIN = apiBaseOrigin;
process.env.PW_MOBILE_API_BASE_URL = apiBaseUrl;
process.env.PW_MOBILE_API_CORS_ORIGINS = corsOrigins;

function detectRepoRoot(): string {
  const current = process.cwd();
  if (existsSync(resolve(current, "mobile", "package.json"))) {
    return current;
  }

  const twoLevelsUp = resolve(current, "..", "..");
  if (existsSync(resolve(twoLevelsUp, "mobile", "package.json"))) {
    return twoLevelsUp;
  }

  return current;
}

const repoRoot = detectRepoRoot();

export default defineConfig({
  testDir: "./mobile",
  fullyParallel: false,
  workers: 1,
  timeout: 10_000,
  expect: {
    timeout: 10_000
  },
  retries: process.env.CI ? 1 : 0,
  reporter: [["list"], ["html", { open: "never", outputFolder: "./reports/mobile" }]],
  use: {
    baseURL: mobileBaseUrl,
    headless,
    // Verification URLs and inbox contents must stay out of persisted artifacts.
    trace: "off",
    screenshot: "off",
    video: "off"
  },
  webServer: [
    {
      command: `${serverEnvironment} PORT="${apiPort}" NODE_ENV=test AUTH_RATE_LIMIT_MAX="${playwrightAuthRateLimitMax}" CORS_ORIGINS="${corsOrigins}" STRICT_ORIGIN_CHECK=true python3 scripts/run-api.py mvn -f api-java/pom.xml spring-boot:run`,
      url: apiTarget.healthUrl,
      timeout: 240_000,
      cwd: repoRoot,
      reuseExistingServer: reuseExistingServer || apiTarget.reuseExistingServer
    },
    {
      command: `${serverEnvironment} CI=1 EXPO_PUBLIC_API_BASE_URL="${apiBaseUrl}" corepack pnpm --filter @illamhelp/mobile exec expo start --web --port "${mobilePort}"`,
      url: mobileBaseUrl,
      timeout: 240_000,
      cwd: repoRoot,
      reuseExistingServer: reuseExistingServer || mobileTarget.reuseExistingServer
    },
    ...verificationTargets.map(target => ({
      command: `${serverEnvironment} corepack pnpm --filter @illamhelp/${target.app} dev`,
      env: {
        PORT: new URL(target.baseUrl).port,
        NEXT_PUBLIC_API_BASE_URL: apiBaseUrl,
        NEXT_PUBLIC_GA4_MEASUREMENT_ID: "G-PLAYWRIGHT",
        NEXT_PUBLIC_E2E_ANALYTICS_CONSENT: process.env.PW_E2E_ANALYTICS_CONSENT ?? ""
      },
      url: target.baseUrl,
      timeout: 240_000,
      cwd: repoRoot,
      reuseExistingServer: reuseExistingServer || target.reuseExistingServer
    }))
  ],
  projects: [
    {
      name: "mobile-web-chromium",
      use: {
        ...devices["Pixel 7"],
        channel: browserChannel
      }
    }
  ]
});
