import { afterEach, expect, it, vi } from "vitest";
import { GET } from "./route";

afterEach(() => vi.unstubAllEnvs());

it("does not associate the app until a complete signing certificate fingerprint is configured", async () => {
  vi.stubEnv("ANDROID_APP_LINK_SHA256_CERT_FINGERPRINTS", "AB:CD");
  expect(GET().status).toBe(404);
  const certificate = Array(32).fill("AB").join(":");
  vi.stubEnv("ANDROID_APP_LINK_SHA256_CERT_FINGERPRINTS", `${certificate.toLowerCase()},${certificate}`);
  const response = GET();
  expect(await response.json()).toEqual([{
    relation: ["delegate_permission/common.handle_all_urls"],
    target: {
      namespace: "android_app", package_name: "com.anonymous.illamhelp",
      sha256_cert_fingerprints: [certificate]
    }
  }]);
});
