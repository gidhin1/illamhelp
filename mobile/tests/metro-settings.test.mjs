import { createRequire } from "node:module";
import { afterEach, expect, it, vi } from "vitest";

const loadModule = createRequire(import.meta.url);
const configPath = loadModule.resolve("../metro.config.js");

function cacheKey() {
  delete loadModule.cache[configPath];
  return loadModule(configPath).cacheVersion;
}

afterEach(() => {
  delete loadModule.cache[configPath];
  vi.unstubAllEnvs();
});

it("TC-IDN-009-A isolates exported login destinations when public settings change", () => {
  vi.stubEnv("EXPO_PUBLIC_API_BASE_URL", "http://127.0.0.1:4100/api");
  vi.stubEnv("EXPO_PUBLIC_ANDROID_AUTH_ISSUER", "https://first.example.test");
  const first = cacheKey();
  vi.stubEnv("EXPO_PUBLIC_API_BASE_URL", "http://127.0.0.1:4200/api");
  const second = cacheKey();
  expect(second).not.toBe(first);
  vi.stubEnv("EXPO_PUBLIC_ANDROID_AUTH_ISSUER", "https://second.example.test");
  const third = cacheKey();
  expect(third).not.toBe(second);
  vi.stubEnv("PRIVATE_FIXTURE_MARKER", "unrelated");
  expect(cacheKey()).toBe(third);
  vi.stubEnv("EXPO_PUBLIC_API_BASE_URL", "http://127.0.0.1:4100/api");
  vi.stubEnv("EXPO_PUBLIC_ANDROID_AUTH_ISSUER", "https://first.example.test");
  expect(cacheKey()).toBe(first);
});
