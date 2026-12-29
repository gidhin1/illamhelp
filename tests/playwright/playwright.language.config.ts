import { serverEnvironment } from "./server-targets";
import { defineConfig } from "@playwright/test";

const sample = process.env.PW_LANGUAGE_SAMPLE;
if (!sample || !["english", "long", "rtl"].includes(sample)) throw new Error("Run scripts/check-language-layouts.sh");

const targets = { web: 3411, admin: 3412 };
const engines = ["chromium", "webkit"] as const;
const displays = engines.flatMap(browserName =>
  (["light", "dark"] as const).flatMap(colorScheme =>
    [320, 1440].map(width => ({
      browserName, colorScheme, viewport: { width, height: width === 320 ? 812 : 960 },
      isMobile: width === 320, hasTouch: width === 320
    }))));

export default defineConfig({
  testDir: "./language",
  reporter: "list",
  workers: 2,
  retries: 0,
  use: { headless: true, trace: "off", video: "off", screenshot: "off" },
  webServer: Object.entries(targets).map(([app, port]) => ({
    command: `${serverEnvironment} node node_modules/next/dist/bin/next start -H 127.0.0.1 -p ${port}`,
    cwd: `../../${app}`,
    url: `http://127.0.0.1:${port}/auth/login`,
    reuseExistingServer: false
  })),
  projects: process.env.PW_LANGUAGE_STAFF === "1" ? engines.map(browserName => ({
    name: `staff-${browserName}`,
    testMatch: /staff-navigation\.spec\.ts$/,
    metadata: { app: "admin", sample },
    use: { browserName, baseURL: `http://127.0.0.1:${targets.admin}` }
  })) : [
    ...Object.entries(targets).flatMap(([app, port]) => displays.map(display => ({
      name: `${sample}-${app}-${display.browserName}-${display.colorScheme}-${display.viewport.width}`,
      testMatch: app === "admin" ? /sign-in\.spec\.ts$/ : /\.spec\.ts$/,
      testIgnore: /staff-navigation\.spec\.ts$/,
      metadata: { app, sample },
      use: { ...display, baseURL: `http://127.0.0.1:${port}` }
    }))),
    ...(sample === "english" ? engines.map(browserName => ({
      name: `english-compact-${browserName}`,
      testDir: "./web",
      testMatch: /english-source\.spec\.ts$/,
      grep: /Compact sign-in labels/,
      use: { browserName, baseURL: `http://127.0.0.1:${targets.web}` }
    })) : [])
  ]
});
