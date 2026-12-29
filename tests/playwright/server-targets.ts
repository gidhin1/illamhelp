import { spawnSync } from "node:child_process";

// Only the test worker signs in. Keep both temporary identities out of the
// servers, their child processes and the local readiness probe.
export const serverEnvironment = "env -u E2E_ADMIN_USERNAME -u E2E_ADMIN_PASSWORD -u E2E_ADMIN_OTP_SECRET -u E2E_ADMIN_USER_ID " +
  "-u E2E_SUPERVISOR_USERNAME -u E2E_SUPERVISOR_PASSWORD -u E2E_SUPERVISOR_OTP_SECRET -u E2E_SUPERVISOR_USER_ID";

function isUrlReachable(url: string): boolean {
  const result = spawnSync(
    process.execPath,
    [
      "-e",
      `
const url = process.argv[1];
const controller = new AbortController();
const timeout = setTimeout(() => controller.abort(), 1000);

fetch(url, { signal: controller.signal })
  .then((response) => {
    clearTimeout(timeout);
    process.exit(response.ok ? 0 : 1);
  })
  .catch(() => process.exit(1));
      `,
      url
    ],
    {
      stdio: "ignore",
      env: { PATH: process.env.PATH }
    }
  );

  return result.status === 0;
}

export function pickBaseUrl(envValue: string | undefined, existingUrl: string, fallbackUrl: string): {
  baseUrl: string;
  reuseExistingServer: boolean;
} {
  if (envValue && envValue.trim().length > 0) {
    return {
      baseUrl: envValue,
      reuseExistingServer: isUrlReachable(envValue)
    };
  }

  if (isUrlReachable(existingUrl)) {
    return {
      baseUrl: existingUrl,
      reuseExistingServer: true
    };
  }

  return {
    baseUrl: fallbackUrl,
    reuseExistingServer: false
  };
}

export function pickServerTarget(
  envValue: string | undefined,
  existingBaseUrl: string,
  fallbackBaseUrl: string
): {
  baseUrl: string;
  healthUrl: string;
  reuseExistingServer: boolean;
} {
  const healthUrlFor = (baseUrl: string): string => `${baseUrl.replace(/\/$/, "")}/api/health`;

  if (envValue && envValue.trim().length > 0) {
    const baseUrl = envValue.trim().replace(/\/api\/health$/, "").replace(/\/api$/, "");
    return {
      baseUrl,
      healthUrl: healthUrlFor(baseUrl),
      reuseExistingServer: isUrlReachable(healthUrlFor(baseUrl))
    };
  }

  if (isUrlReachable(healthUrlFor(existingBaseUrl))) {
    return {
      baseUrl: existingBaseUrl,
      healthUrl: healthUrlFor(existingBaseUrl),
      reuseExistingServer: true
    };
  }

  return {
    baseUrl: fallbackBaseUrl,
    healthUrl: healthUrlFor(fallbackBaseUrl),
    reuseExistingServer: false
  };
}
