import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requestConfig: vi.fn(),
  prompt: vi.fn(),
  exchange: vi.fn(),
  refresh: vi.fn(),
  remember: vi.fn(),
  forget: vi.fn(),
  read: vi.fn(),
  authMe: vi.fn()
}));

vi.mock("react-native", () => ({ Platform: { OS: "android" } }));
vi.mock("expo-auth-session", () => ({
  AuthRequest: class {
    state = "expected";
    codeVerifier = "verified-code";
    promptAsync = mocks.prompt;
    constructor(options: unknown) { mocks.requestConfig(options); }
  },
  exchangeCodeAsync: mocks.exchange,
  refreshAsync: mocks.refresh
}));
vi.mock("expo-secure-store", () => ({
  setItemAsync: mocks.remember,
  deleteItemAsync: mocks.forget,
  getItemAsync: mocks.read
}));
vi.mock("./api", () => ({
  ApiRequestError: Error,
  authMe: mocks.authMe
}));

const issuer = "https://identity.example.test/realms/illamhelp";
const redirect = "https://stage.example.test/auth/android/callback";

beforeEach(() => {
  vi.resetModules();
  vi.resetAllMocks();
  vi.stubEnv("EXPO_PUBLIC_ANDROID_AUTH_ISSUER", issuer);
  vi.stubEnv("EXPO_PUBLIC_ANDROID_AUTH_REDIRECT_URI", redirect);
  vi.stubEnv("EXPO_PUBLIC_ANDROID_AUTH_GOOGLE", "true");
  vi.stubEnv("EXPO_PUBLIC_ANDROID_AUTH_FACEBOOK", "false");
});
afterEach(() => vi.unstubAllEnvs());

describe("Android browser authentication", () => {
  it("exchanges the matching callback with the public client and PKCE verifier", async () => {
    const auth = await import("./hosted-auth");
    const token = { accessToken: "test-access", refreshToken: "test-refresh", expiresIn: 99 };
    mocks.prompt.mockResolvedValue({ type: "success", url: redirect, params: { state: "expected", code: "stage-code", iss: issuer } });
    mocks.exchange.mockResolvedValue(token);
    await expect(auth.startHostedAuth("google")).resolves.toBe(token);
    expect(mocks.requestConfig).toHaveBeenCalledWith(expect.objectContaining({
      clientId: "illamhelp-member-android", usePKCE: true, extraParams: { kc_idp_hint: "google" }
    }));
    expect(mocks.exchange).toHaveBeenCalledWith({
      clientId: "illamhelp-member-android", redirectUri: redirect, code: "stage-code",
      extraParams: { code_verifier: "verified-code" }
    }, expect.objectContaining({ tokenEndpoint: issuer + "/protocol/openid-connect/token" }));
  });

  it("rejects disabled providers and callbacks for a different site", async () => {
    const auth = await import("./hosted-auth");
    await expect(auth.startHostedAuth("facebook")).rejects.toThrow("unavailable");
    mocks.prompt.mockResolvedValue({ type: "success", url: "https://other.example.test/auth/android/callback", params: {
      state: "expected", code: "wrong-site"
    } });
    await expect(auth.startHostedAuth("google")).rejects.toThrow("unexpected address");
    mocks.prompt.mockResolvedValue({ type: "success", url: redirect, params: { state: "different", code: "wrong-state" } });
    await expect(auth.startHostedAuth("google")).rejects.toThrow("didn’t finish");
    expect(mocks.exchange).not.toHaveBeenCalled();
  });

  it("only stores the refresh token and deletes a saved token for another realm", async () => {
    const auth = await import("./hosted-auth");
    await auth.saveHostedRefresh("test-refresh");
    expect(mocks.remember).toHaveBeenCalledWith("illamhelp.android.oidc.refresh", JSON.stringify({ issuer, token: "test-refresh" }));
    mocks.read.mockResolvedValue(JSON.stringify({ issuer: "https://other.example.test", token: "test-refresh" }));
    await expect(auth.restoreHostedSession()).resolves.toBeNull();
    expect(mocks.forget).toHaveBeenCalledWith("illamhelp.android.oidc.refresh");
    expect(mocks.refresh).not.toHaveBeenCalled();
  });
});
