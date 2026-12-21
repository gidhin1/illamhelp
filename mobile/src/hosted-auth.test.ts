import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSessionTracker } from "./session-refresh";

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
  API_TIMEOUT_MS: 15_000,
  ApiRequestError: class extends Error {
    constructor(message: string, readonly status: number, readonly code?: string) { super(message); }
  },
  authMe: mocks.authMe
}));

const issuer = "https://identity.example.test/realms/illamhelp";
const redirect = "https://stage.example.test/auth/android/callback";
const storageKey = "illamhelp.android.oidc.refresh";
const grant = { accessToken: "rotated-access", refreshToken: "rotated", expiresIn: 60 };

beforeEach(() => {
  vi.resetModules();
  vi.resetAllMocks();
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(undefined));
  vi.stubEnv("EXPO_PUBLIC_ANDROID_AUTH_ISSUER", issuer);
  vi.stubEnv("EXPO_PUBLIC_ANDROID_AUTH_REDIRECT_URI", redirect);
  vi.stubEnv("EXPO_PUBLIC_ANDROID_AUTH_GOOGLE", "true");
  vi.stubEnv("EXPO_PUBLIC_ANDROID_AUTH_FACEBOOK", "false");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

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

  it("TC-SES-007-A retries the identity read without resubmitting the spent grant", async () => {
    const auth = await import("./hosted-auth");
    vi.useFakeTimers();
    const binding = createSessionTracker()("old");
    const renew = auth.createHostedRenewal(binding);
    mocks.refresh.mockResolvedValue({ ...grant, issuedAt: Math.floor(Date.now() / 1000) });
    mocks.authMe.mockRejectedValueOnce(new Error("Lost read")).mockResolvedValue({ userId: "member" });
    await expect(renew("old")).rejects.toMatchObject({ status: 503, code: "SERVICE_BUSY" });
    expect(mocks.remember).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(5_000);
    await expect(renew("old")).resolves.toMatchObject({ refreshToken: "rotated", expiresIn: 55 });
    expect(mocks.refresh).toHaveBeenCalledOnce();
    expect(mocks.authMe.mock.calls).toEqual([["rotated-access"], ["rotated-access"]]);
    expect(binding.end()).toEqual({ refreshToken: "rotated" });
  });

  it.each(["exchange", "identity"])("TC-SES-006-B signs out during the hosted %s without replacing a new login", async stage => {
    const auth = await import("./hosted-auth");
    const begin = createSessionTracker();
    const login = begin("old");
    const renew = auth.createHostedRenewal(login);
    let resume!: () => void;
    const gate = new Promise<void>(resolve => { resume = resolve; });
    mocks.refresh.mockImplementation(async () => { if (stage === "exchange") await gate; return grant; });
    mocks.authMe.mockImplementation(async () => { await gate; return { userId: "first" }; });
    const pending = renew("old");
    await vi.waitFor(() => expect(stage === "exchange" ? mocks.refresh : mocks.authMe).toHaveBeenCalledOnce());
    const ended = login.end();
    expect(ended?.refreshToken).toBe(stage === "exchange" ? "old" : "rotated");
    await auth.revokeHostedSession(ended?.refreshToken);
    await auth.saveHostedRefresh();
    const replacement = begin("new");
    await auth.saveHostedRefresh("new");
    resume();
    if (stage === "exchange") await expect(pending).rejects.toMatchObject({ status: 401 });
    else expect(login.rotate((await pending).refreshToken)).toBeNull();
    await expect(renew("old")).rejects.toMatchObject({ status: 401 });
    expect(mocks.remember).toHaveBeenCalledExactlyOnceWith(storageKey, JSON.stringify({ issuer, token: "new" }));
    expect(mocks.forget).toHaveBeenCalledTimes(2);
    expect(replacement.isCurrent()).toBe(true);
    const targets = vi.mocked(fetch).mock.calls.map(([, options]) => new URLSearchParams(String(options?.body)).get("refresh_token"));
    expect(targets).toEqual(stage === "exchange" ? ["old", "rotated"] : ["rotated"]);
  });

  it("TC-SES-007-A coalesces cold starts and consumes a saved token before a lost grant reply", async () => {
    const auth = await import("./hosted-auth");
    let saved: string | null = JSON.stringify({ issuer, token: "old" });
    mocks.read.mockImplementation(async () => saved);
    mocks.forget.mockImplementation(async () => { saved = null; });
    mocks.refresh.mockRejectedValue(new Error("Interrupted"));
    const first = auth.restoreHostedSession();
    expect(auth.restoreHostedSession()).toBe(first);
    await expect(first).rejects.toMatchObject({ status: 503, code: "REFRESH_UNCONFIRMED" });
    expect(mocks.remember).not.toHaveBeenCalled();
    await expect(auth.restoreHostedSession()).resolves.toBeNull();
    expect(mocks.refresh).toHaveBeenCalledOnce();
    expect(mocks.authMe).not.toHaveBeenCalled();
  });

  it.each(["startup", "renewal"].flatMap(stage =>
    ["unchanged", "logout", "replacement"].map(action => ({ stage, action }))))(
    "TC-SES-007-A preserves only the current credential across a refused $stage ($action)",
    async ({ stage, action }) => {
      const auth = await import("./hosted-auth");
      let saved: string | null = JSON.stringify({ issuer, token: "old" });
      mocks.read.mockImplementation(async () => saved);
      mocks.forget.mockImplementation(async () => { saved = null; });
      mocks.remember.mockImplementation(async (_, value: string) => { saved = value; });
      let refuse!: () => void;
      mocks.refresh.mockReturnValueOnce(new Promise((_, reject) => {
        refuse = () => reject({ code: "temporarily_unavailable" });
      })).mockResolvedValueOnce(grant);
      mocks.authMe.mockResolvedValue({ userId: "member" });

      const first = stage === "startup" ? auth.restoreHostedSession()
        : auth.createHostedRenewal(createSessionTracker()("old"))("old");
      await vi.waitFor(() => expect(mocks.refresh).toHaveBeenCalledOnce());
      expect(saved).toBeNull();
      if (action === "logout") await auth.saveHostedRefresh();
      if (action === "replacement") await auth.saveHostedRefresh("new");
      refuse();
      await expect(first).rejects.toMatchObject({ status: 503, code: "SERVICE_BUSY" });
      expect(mocks.refresh).toHaveBeenCalledOnce();

      vi.resetModules();
      const restarted = await import("./hosted-auth");
      if (action === "logout") {
        await expect(restarted.restoreHostedSession()).resolves.toBeNull();
        expect(mocks.refresh).toHaveBeenCalledOnce();
        expect(mocks.remember).not.toHaveBeenCalled();
      } else {
        const expected = action === "replacement" ? "new" : "old";
        expect(mocks.remember).toHaveBeenCalledExactlyOnceWith(storageKey, JSON.stringify({ issuer, token: expected }));
        await expect(restarted.restoreHostedSession()).resolves.toMatchObject({ refreshToken: "rotated" });
        expect(mocks.refresh.mock.calls.map(([request]) => request.refreshToken)).toEqual(["old", expected]);
      }
    }
  );

  it("TC-SES-007-A bounds a stalled exchange and revokes only its late rotation", async () => {
    const auth = await import("./hosted-auth");
    vi.useFakeTimers();
    let resume!: () => void;
    mocks.refresh.mockReturnValueOnce(new Promise(resolve => { resume = () => resolve(grant); }));
    const login = createSessionTracker()("old");
    const attempt = auth.createHostedRenewal(login)("old");
    const outcome = expect(attempt).rejects.toMatchObject({ status: 503, code: "REFRESH_UNCONFIRMED" });
    await vi.advanceTimersByTimeAsync(15_000);
    await outcome;
    login.end();
    await auth.saveHostedRefresh("replacement");
    resume();
    await vi.advanceTimersByTimeAsync(0);
    expect(mocks.authMe).not.toHaveBeenCalled();
    expect(mocks.refresh).toHaveBeenCalledOnce();
    expect(mocks.remember).toHaveBeenCalledExactlyOnceWith(storageKey, JSON.stringify({ issuer, token: "replacement" }));
    expect(fetch).toHaveBeenCalledExactlyOnceWith(issuer + "/protocol/openid-connect/logout",
      expect.objectContaining({ body: expect.stringContaining("refresh_token=rotated") }));
  });

  it("TC-SES-007-A waits for queued removal and overwrites a credential if deletion fails", async () => {
    const auth = await import("./hosted-auth");
    let finish!: () => void;
    const delayed = new Promise<void>(resolve => { finish = resolve; });
    let saved = "";
    mocks.read.mockImplementation(async () => saved);
    mocks.remember.mockImplementation(async (_, value: string) => { await delayed; saved = value; });
    mocks.forget.mockRejectedValueOnce(new Error("Delete failed"));
    const initial = auth.saveHostedRefresh("old");
    const removal = auth.saveHostedRefresh();
    const restart = auth.restoreHostedSession();
    await vi.waitFor(() => expect(mocks.remember).toHaveBeenCalledOnce());
    expect(mocks.read).not.toHaveBeenCalled();
    finish();
    await Promise.all([initial, removal]);
    await expect(restart).resolves.toBeNull();
    expect(saved).toBe("");
    expect(mocks.refresh).not.toHaveBeenCalled();
  });
});
