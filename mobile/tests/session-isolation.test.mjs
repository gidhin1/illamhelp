// @vitest-environment jsdom
import { act, createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import App from "../App";
import { CURRENT_LEGAL_VERSIONS } from "@illamhelp/shared-types";
import { onboarding } from "@illamhelp/shared-types/messages/onboarding";
import { ApiRequestError, authMe, completeMemberOnboarding, login, logoutSession, memberOnboarding, refreshSession, register } from "../src/api";
import { nativeSession, restoreHostedSession, revokeHostedSession, saveHostedRefresh, startHostedAuth } from "../src/hosted-auth";

// Render the real session owner. Host stubs expose the same screen callbacks
// that the native controls call, including callbacks retained after logout.
const host = vi.hoisted(() => ({
  wrap: ({ children }) => children,
  platform: { OS: "ios" },
  auth: vi.fn(() => null),
  setup: vi.fn(() => null),
  signedIn: vi.fn(() => null),
  appState: vi.fn(),
  initialUrl: vi.fn()
}));
vi.mock("react-native", () => ({
  Platform: host.platform, Keyboard: { dismiss: vi.fn() }, View: host.wrap, SafeAreaView: host.wrap, Text: host.wrap,
  AppState: { addEventListener: host.appState, currentState: "active" },
  Linking: { addEventListener: () => ({ remove: vi.fn() }), getInitialURL: host.initialUrl }
}));
vi.mock("react-native-gesture-handler", () => ({ GestureHandlerRootView: host.wrap }));
vi.mock("react-native-safe-area-context", () => ({ SafeAreaProvider: host.wrap }));
vi.mock("expo-status-bar", () => ({ StatusBar: () => null }));
vi.mock("expo-crypto", () => ({}));
vi.mock("expo-secure-store", () => ({ getItemAsync: vi.fn(), setItemAsync: vi.fn(), deleteItemAsync: vi.fn() }));
vi.mock("../src/navigation/AppNavigator", () => ({ AppNavigator: host.signedIn }));
vi.mock("../src/screens/AuthScreen", () => ({ AuthScreen: host.auth }));
vi.mock("../src/screens/MemberOnboardingScreen", () => ({ MemberOnboardingScreen: host.setup }));
vi.mock("../src/theme-context", () => ({
  AppThemeProvider: host.wrap, useThemePreference: () => ({}),
  useAppTheme: () => ({ mode: "light", colors: { surface: "#ffffff" } })
}));
vi.mock("../src/AnalyticsConsentBanner", () => ({ AnalyticsConsentBanner: () => null }));
vi.mock("../src/analytics", () => ({ resetAnalytics: vi.fn(), trackEvent: vi.fn(), identifyAnalyticsUser: vi.fn() }));
vi.mock("../src/hosted-auth", () => ({
  get hostedAndroidAuth() { return host.platform.OS === "android" ? {} : null; },
  nativeSession: vi.fn(), restoreHostedSession: vi.fn(), revokeHostedSession: vi.fn(), saveHostedRefresh: vi.fn(), startHostedAuth: vi.fn()
}));
vi.mock("../src/api", () => ({
  ApiRequestError: class extends Error {
    constructor(message, status, code) { super(message); this.status = status; this.code = code; }
  },
  authMe: vi.fn(), login: vi.fn(), register: vi.fn(), logoutSession: vi.fn(), refreshSession: vi.fn(),
  completeMemberOnboarding: vi.fn(), memberOnboarding: vi.fn()
}));

const auth = () => host.auth.mock.lastCall[0];
const member = () => host.signedIn.mock.lastCall[0];
const credentials = id => ({ userId: id, accessToken: id, refreshToken: id + "-refresh", expiresIn: 3600 });
const job = "eaa127d1-c2ad-41fb-b57f-a729473c101a";
let root;
let deliverInitialUrl;

beforeEach(async () => {
  vi.clearAllMocks();
  host.platform.OS = "ios";
  host.appState.mockReturnValue({ remove: vi.fn() });
  refreshSession.mockReset();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host.initialUrl.mockReturnValue(new Promise(resolve => { deliverInitialUrl = resolve; }));
  login.mockImplementation(async form => credentials(form.username));
  register.mockImplementation(async form => credentials(form.username));
  authMe.mockImplementation(async userId => ({ userId }));
  logoutSession.mockResolvedValue(undefined);
  root = createRoot(globalThis.document.body);
  await act(async () => root.render(h(App)));
  await act(async () => {
    auth().setLoginForm({ username: "first", password: "draft" });
    auth().setRegisterForm({ ...auth().registerForm, username: "second", legalAccepted: true, password: "other" });
  });
});

afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it.each(["onLogin", "onRegister"])("TC-SES-005-B clears both form drafts and acceptance after %s", async action => {
  await act(() => auth()[action]());
  await act(async () => { member().signOut(); });
  expect(auth().loginForm).toEqual({ username: "", password: "" });
  expect(auth().registerForm).toEqual({
    firstName: "", lastName: "", email: "", phone: "", username: "", password: "", legalAccepted: false
  });
});

it("TC-SES-005-B keeps late navigation, initial links and sign-outs out of the next login", async () => {
  await act(() => auth().onLogin());
  const first = member();
  await act(async () => first.setFocusedJobId(job));
  expect(member().focusedJobId).toBe(job);
  await act(async () => { first.signOut(); });
  await act(async () => auth().setLoginForm({ username: "second", password: "other" }));
  await act(() => auth().onLogin());
  await act(async () => {
    first.setFocusedJobId(job);
    deliverInitialUrl("illamhelp://jobs/" + job);
    first.onSessionInvalid();
    expect(first.signOut()).toBe(false);
  });
  expect(member().user.userId).toBe("second");
  expect(member().focusedJobId).toBeNull();
  expect(logoutSession).toHaveBeenCalledExactlyOnceWith("first-refresh");
});

it("TC-SES-005-B accepts an initial job link for the first login and clears it on logout", async () => {
  await act(async () => deliverInitialUrl("illamhelp://jobs/" + job));
  await act(() => auth().onLogin());
  expect(member().focusedJobId).toBe(job);
  await act(async () => { member().signOut(); });
  await act(async () => auth().setLoginForm({ username: "second", password: "other" }));
  await act(() => auth().onLogin());
  expect(member().focusedJobId).toBeNull();
});

it("TC-SES-007-A admits one entry action before busy controls have rendered", async () => {
  await act(async () => { await Promise.all([auth().onLogin(), auth().onRegister()]); });
  expect(register).not.toHaveBeenCalled();
  expect(member().user.userId).toBe("first");
});

it("TC-SES-007-A rejects a session when the authenticated member differs from the login reply", async () => {
  authMe.mockResolvedValueOnce({ userId: "wrong-member" });
  await act(() => auth().onLogin());
  expect(host.signedIn).not.toHaveBeenCalled();
  expect(logoutSession).toHaveBeenCalledExactlyOnceWith("first-refresh");
  expect(auth().busy).toBe(false);
  await act(() => auth().onLogin());
  expect(member().user.userId).toBe("first");
});

async function afterRefusedAndroidRestore() {
  host.platform.OS = "android";
  restoreHostedSession.mockRejectedValueOnce(new ApiRequestError("Busy", 503, "SERVICE_BUSY"));
  startHostedAuth.mockResolvedValue(credentials("second"));
  memberOnboarding.mockResolvedValue({ complete: false });
  await act(async () => root.render(h(App, { key: "android" })));
  expect(auth().error).toContain("restore");
  await act(async () => {
    auth().setRegisterForm({ ...auth().registerForm, username: "second", legalAccepted: true });
  });
}

it.each(["registration", "onboarding"])(
  "TC-SES-007-A clears the earlier Android login before showing %s for a new account", async path => {
    await afterRefusedAndroidRestore();
    let finish;
    saveHostedRefresh.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    let pending;
    await act(async () => {
      pending = path === "registration" ? auth().onRegister() : auth().onHosted("google");
    });
    expect(saveHostedRefresh).toHaveBeenCalledExactlyOnceWith();
    expect(host.signedIn).not.toHaveBeenCalled();
    expect(host.setup).not.toHaveBeenCalled();
    await act(async () => { finish(); await pending; });
    if (path === "registration") expect(member().user.userId).toBe("second");
    else expect(host.setup.mock.lastCall[0].accessToken).toBe("second");
    expect(saveHostedRefresh).toHaveBeenCalledOnce();
  }
);

it.each(["registration", "onboarding"])(
  "TC-SES-007-A abandons %s if Android cannot clear the previous login", async path => {
    await afterRefusedAndroidRestore();
    saveHostedRefresh.mockRejectedValueOnce(new Error("Storage unavailable"));
    await act(() => path === "registration" ? auth().onRegister() : auth().onHosted("google"));
    expect(host.signedIn).not.toHaveBeenCalled();
    expect(host.setup).not.toHaveBeenCalled();
    expect(auth().busy).toBe(false);
    expect(path === "registration" ? logoutSession : revokeHostedSession).toHaveBeenCalledExactlyOnceWith("second-refresh");
  }
);

const rotated = { ...credentials("first"), accessToken: "next-access", refreshToken: "next-refresh" };
const advance = ms => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

async function expiringLogin() {
  vi.useFakeTimers();
  login.mockResolvedValueOnce({ ...credentials("first"), expiresIn: 60 });
  await act(() => auth().onLogin());
  await act(async () => member().setFocusedJobId(job));
  return member();
}

it.each(["first", "second"])("TC-SES-006-B logout during renewal isolates a fresh login by %s", async id => {
  const first = await expiringLogin();
  const change = host.appState.mock.lastCall[1];
  let finish;
  refreshSession.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  logoutSession.mockRejectedValueOnce(new Error("Offline"));
  change("background");
  await advance(65_000);
  expect(refreshSession).not.toHaveBeenCalled();
  change("active");
  change("background");
  change("active");
  expect(refreshSession).toHaveBeenCalledExactlyOnceWith("first-refresh");
  await act(async () => {
    expect(first.signOut()).toBe(true);
    expect(first.signOut()).toBe(false);
  });
  expect(logoutSession).toHaveBeenCalledExactlyOnceWith("first-refresh");
  const replacement = { ...credentials(id), accessToken: "replacement", refreshToken: "replacement-refresh" };
  login.mockResolvedValueOnce(replacement);
  authMe.mockResolvedValueOnce({ userId: id });
  await act(async () => auth().setLoginForm({ username: id, password: "new" }));
  await act(() => auth().onLogin());
  await act(async () => { finish(rotated); });
  change("active");
  await advance(65_000);
  expect(member().accessToken).toBe("replacement");
  expect(member().user.userId).toBe(id);
  expect(member().focusedJobId).toBeNull();
  expect(logoutSession.mock.calls).toEqual([["first-refresh"], ["next-refresh"]]);
  expect(refreshSession).toHaveBeenCalledOnce();
});

it.each([[503, "SERVICE_BUSY"], [429, "RATE_LIMITED"]])(
  "TC-SES-007-A retries a pre-grant %s and signs out the rotated credential", async (status, code) => {
    const original = await expiringLogin();
    refreshSession.mockRejectedValueOnce(new ApiRequestError("Busy", status, code)).mockResolvedValueOnce(rotated);
    await advance(34_999);
    expect(refreshSession).toHaveBeenCalledOnce();
    expect(member().focusedJobId).toBe(job);
    await advance(1);
    expect(refreshSession).toHaveBeenCalledTimes(2);
    expect(member().accessToken).toBe("next-access");
    expect(member().focusedJobId).toBe(job);
    await act(async () => { expect(original.signOut()).toBe(true); });
    expect(logoutSession).toHaveBeenCalledExactlyOnceWith("next-refresh");
  }
);

it.each([
  ["unconfirmed exchange", new ApiRequestError("Lost", 503, "REFRESH_UNCONFIRMED")],
  ["interrupted body", new Error("Lost reply")],
  ["rejected credential", new ApiRequestError("Denied", 401)]
])("TC-SES-007-A stops on %s without repeating a potentially spent grant", async (_, error) => {
  await expiringLogin();
  refreshSession.mockRejectedValue(error);
  await advance(90_000);
  expect(refreshSession).toHaveBeenCalledOnce();
  expect(logoutSession).toHaveBeenCalledExactlyOnceWith("first-refresh");
  expect(auth().error).toContain("Sign in again");
});

const setupStatus = {
  complete: false, termsVersion: CURRENT_LEGAL_VERSIONS.terms, privacyPolicyVersion: CURRENT_LEGAL_VERSIONS.privacyPolicy
};
const profile = { firstName: "Synthetic", username: "example" };
const setup = () => host.setup.mock.lastCall[0];
async function startSetup(status = setupStatus) {
  await afterRefusedAndroidRestore();
  saveHostedRefresh.mockResolvedValue(undefined);
  memberOnboarding.mockResolvedValueOnce(status);
  await act(() => auth().onHosted("google"));
  expect(setup().accessToken).toBe("second");
}

it.each([
  {}, { ...setupStatus, complete: "false" }, { ...setupStatus, termsVersion: "" },
  { ...setupStatus, privacyPolicyVersion: "stale" }, { ...setupStatus, complete: true, termsVersion: "old" }
])("TC-LNG-004-E refuses incomplete or wrong policy data before any native setup request", async status => {
  await startSetup(status);
  await act(() => setup().onSubmit(profile));
  expect(completeMemberOnboarding).not.toHaveBeenCalled();
  expect(nativeSession).not.toHaveBeenCalled();
  expect(host.signedIn).not.toHaveBeenCalled();
});

it.each([
  undefined, { complete: true }, setupStatus, { ...setupStatus, complete: true, privacyPolicyVersion: "" },
  { ...setupStatus, complete: 1 }, { ...setupStatus, complete: true, termsVersion: "old" }
])("TC-LNG-004-E checks the response receipt before creating a native session", async receipt => {
  await startSetup();
  completeMemberOnboarding.mockResolvedValueOnce(receipt);
  await act(() => setup().onSubmit(profile));
  expect(setup().error).toBe(onboarding.checkDetails);
  expect(nativeSession).not.toHaveBeenCalled();
  expect(host.signedIn).not.toHaveBeenCalled();
});

it.each([
  [400, null, "checkDetails"], [401, null, "expired"], [403, "EMAIL_VERIFICATION_REQUIRED", "verifyEmail"],
  [403, "OTHER_DENIAL", "accessDenied"], [403, undefined, "accessDenied"], [409, null, "usernameTaken"],
  [500, "EMAIL_VERIFICATION_REQUIRED", "saveError"], [0, undefined, "saveError"]
])("TC-LNG-004-E maps native setup failures (%i, %s) to safe %s wording", async (status, code, key) => {
  await startSetup();
  completeMemberOnboarding.mockRejectedValueOnce(
    status ? new ApiRequestError("private-marker", status, code) : new Error("private-marker"));
  await act(() => setup().onSubmit(profile));
  expect((status === 401 ? auth() : setup()).error).toBe(onboarding[key]);
  if (status === 401) expect(revokeHostedSession).toHaveBeenCalledExactlyOnceWith("second-refresh");
  expect(nativeSession).not.toHaveBeenCalled();
  expect(host.signedIn).not.toHaveBeenCalled();
});

it("TC-LNG-004-E permits a single native setup with a current response receipt", async () => {
  await startSetup();
  completeMemberOnboarding.mockResolvedValueOnce({ ...setupStatus, complete: true });
  nativeSession.mockResolvedValueOnce(credentials("second"));
  const submit = setup().onSubmit;
  await act(async () => { await Promise.all([submit(profile), submit(profile)]); });
  expect(completeMemberOnboarding).toHaveBeenCalledExactlyOnceWith("second", profile, setupStatus);
  expect(nativeSession).toHaveBeenCalledOnce();
  expect(member().user.userId).toBe("second");
});
