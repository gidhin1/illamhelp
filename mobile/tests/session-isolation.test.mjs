// @vitest-environment jsdom
import { act, createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import App from "../App";
import { CURRENT_LEGAL_VERSIONS } from "@illamhelp/shared-types";
import { identity as signInCopy } from "@illamhelp/shared-types/messages/identity";
import { nativeIdentity } from "@illamhelp/shared-types/messages/nativeIdentity";
import { onboarding } from "@illamhelp/shared-types/messages/onboarding";
import { registration } from "@illamhelp/shared-types/messages/registration";
import { registrationRecovery } from "@illamhelp/shared-types/messages/registrationRecovery";
import { trackEvent } from "../src/analytics";
import { ApiRequestError, authMe, completeMemberOnboarding, login, logoutSession, memberOnboarding, refreshSession, register, sendMemberVerification } from "../src/api";
import { createHostedRenewal, nativeSession, restoreHostedSession, revokeHostedSession, saveHostedRefresh, startHostedAuth } from "../src/hosted-auth";

// Render the real session owner. Host stubs expose the same screen callbacks
// that the native controls call, including callbacks retained after logout.
const host = vi.hoisted(() => ({
  wrap: ({ children }) => children,
  platform: { OS: "ios" },
  auth: vi.fn(() => null),
  recovery: vi.fn(() => null),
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
vi.mock("../src/screens/AuthScreen", () => ({ AuthScreen: host.auth, SignInRecovery: host.recovery }));
vi.mock("../src/screens/MemberOnboardingScreen", () => ({ MemberOnboardingScreen: host.setup }));
vi.mock("../src/theme-context", () => ({
  AppThemeProvider: host.wrap, useThemePreference: () => ({}),
  useAppTheme: () => ({ mode: "light", colors: { surface: "#ffffff" } })
}));
vi.mock("../src/AnalyticsConsentBanner", () => ({ AnalyticsConsentBanner: () => null }));
vi.mock("../src/analytics", () => ({ resetAnalytics: vi.fn(), trackEvent: vi.fn(), identifyAnalyticsUser: vi.fn() }));
vi.mock("../src/hosted-auth", () => ({
  get hostedAndroidAuth() { return host.platform.OS === "android" ? {} : null; },
  createHostedRenewal: vi.fn(() => vi.fn()),
  nativeSession: vi.fn(), restoreHostedSession: vi.fn(), revokeHostedSession: vi.fn(), saveHostedRefresh: vi.fn(), startHostedAuth: vi.fn()
}));
vi.mock("../src/api", () => ({
  ApiRequestError: class extends Error {
    constructor(message, status, code) { super(message); this.status = status; this.code = code; }
  },
  authMe: vi.fn(), login: vi.fn(), register: vi.fn(), logoutSession: vi.fn(), refreshSession: vi.fn(),
  completeMemberOnboarding: vi.fn(), memberOnboarding: vi.fn(), sendMemberVerification: vi.fn()
}));

const auth = () => host.auth.mock.lastCall[0];
const member = () => host.signedIn.mock.lastCall[0];
const identity = id => ({ userId: id, publicUserId: "public-" + id, tokenSubject: id });
const credentials = id => ({ userId: id, publicUserId: "public-" + id, accessToken: id, refreshToken: id + "-refresh", expiresIn: 3600 });
const draft = {
  firstName: "Test", lastName: "", email: "test@example.test", username: "second", phone: "",
  password: "Example7Value", legalAccepted: true
};
const original = { ...registration };
const originalSignIn = { ...signInCopy };
const originalNative = { ...nativeIdentity };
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
  register.mockResolvedValue({ code: "EMAIL_VERIFICATION_REQUIRED" });
  sendMemberVerification.mockResolvedValue(undefined);
  authMe.mockImplementation(async userId => identity(userId));
  logoutSession.mockResolvedValue(undefined);
  root = createRoot(globalThis.document.body);
  await act(async () => root.render(h(App)));
  await act(async () => {
    auth().setLoginForm({ username: "first", password: "draft" });
    auth().setRegisterForm({ ...draft });
  });
});

afterEach(async () => {
  await act(async () => root.unmount());
  Object.assign(registration, original);
  Object.assign(signInCopy, originalSignIn);
  Object.assign(nativeIdentity, originalNative);
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it.each([
  [401, undefined, "invalidCredentials"],
  [429, "RATE_LIMITED", "rateLimited"],
  [403, "REGISTRATION_INCOMPLETE", "incomplete"],
  [403, "EMAIL_VERIFICATION_REQUIRED", "verifyEmail"],
  [503, "EMAIL_VERIFICATION_UNAVAILABLE", "emailUnavailable"],
  [503, "EMAIL_VERIFICATION_REQUIRED", "signInError"],
  [403, "EMAIL_VERIFICATION_UNAVAILABLE", "signInError"],
  [503, "REGISTRATION_INCOMPLETE", "signInError"]
])("TC-LNG-004-E selects safe sign-in guidance for %i", async (status, code, key) => {
  login.mockRejectedValueOnce(new ApiRequestError("private-marker", status, code));
  await act(() => auth().onLogin());
  expect(auth().error).toBe(originalSignIn[key]);
  expect(auth().loginForm).toEqual({ username: "first", password: "" });
  expect(authMe).not.toHaveBeenCalled();
  expect(saveHostedRefresh).not.toHaveBeenCalled();
  expect(host.signedIn).not.toHaveBeenCalled();
});

it.each(["missing", "blank", "changed"])("TC-LNG-004-E blocks %s sign-in instructions at submission", async (state) => {
  const submit = auth().onLogin;
  if (state === "missing") Reflect.deleteProperty(signInCopy, "password");
  else nativeIdentity.instructions = state === "blank" ? " " : "private-marker";
  await act(submit);
  expect(login).not.toHaveBeenCalled();
  const recovery = host.recovery.mock.lastCall[0];
  expect(recovery.busy).toBe(false);
  await act(async () => recovery.onRetry());
  expect(login).not.toHaveBeenCalled();
  Object.assign(signInCopy, originalSignIn);
  Object.assign(nativeIdentity, originalNative);
  await act(async () => recovery.onRetry());
  expect(auth().loginForm).toEqual({ username: "", password: "" });
  expect(auth().registerForm.legalAccepted).toBe(false);
  await act(submit);
  expect(login).not.toHaveBeenCalled();
});

it("TC-LNG-004-E recovers from a failed Android restore without exposing altered instructions", async () => {
  host.platform.OS = "android";
  nativeIdentity.restoreError = "private-marker";
  restoreHostedSession.mockRejectedValueOnce(new Error("private-marker"));
  await act(async () => root.render(h(App, { key: "restore" })));
  const recovery = host.recovery.mock.lastCall[0];
  expect(recovery.busy).toBe(false);
  Object.assign(nativeIdentity, originalNative);
  await act(async () => recovery.onRetry());
  expect(auth().error).toBeNull();
  expect(auth().loginForm).toEqual({ username: "", password: "" });
  expect(host.signedIn).not.toHaveBeenCalled();
  expect(restoreHostedSession).toHaveBeenCalledOnce();
});

it("TC-IDN-007-A refuses an unverified Android restore without sending email", async () => {
  host.platform.OS = "android";
  restoreHostedSession.mockRejectedValueOnce(new ApiRequestError("private", 403, "EMAIL_VERIFICATION_REQUIRED"));
  await act(async () => root.render(h(App, { key: "restore" })));
  expect(auth().error).toBe(signInCopy.verifyEmail);
  expect(sendMemberVerification).not.toHaveBeenCalled();
  expect(saveHostedRefresh).not.toHaveBeenCalled();
  expect(host.setup).not.toHaveBeenCalled();
  expect(host.signedIn).not.toHaveBeenCalled();
});

it("TC-LNG-004-E cannot activate a delayed login after instructions disappear and return", async () => {
  let confirm;
  authMe.mockImplementationOnce(() => new Promise(resolve => { confirm = resolve; }));
  let request;
  await act(async () => { request = auth().onLogin(); });
  signInCopy.password = "private-marker";
  await act(async () => root.render(h(App)));
  expect(host.recovery.mock.lastCall[0].busy).toBe(true);
  Object.assign(signInCopy, originalSignIn);
  await act(async () => {
    confirm(identity("first"));
    await request;
  });
  expect(host.signedIn).not.toHaveBeenCalled();
  expect(logoutSession).toHaveBeenCalledExactlyOnceWith("first-refresh");
  expect(host.recovery.mock.lastCall[0].busy).toBe(false);
});

it.each(["onLogin", "onRegister"])("TC-SES-005-B clears both form drafts and acceptance after %s", async action => {
  if (action === "onRegister") await act(async () => auth().setMode("register"));
  await act(() => auth()[action]());
  if (action === "onLogin") await act(async () => { member().signOut(); });
  else {
    expect(host.signedIn).not.toHaveBeenCalled();
    expect(auth().mode).toBe("login");
    expect(auth().checkEmail).toBe(true);
  }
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
  await act(async () => { await Promise.all([auth().onLogin(), auth().onLogin(), auth().onRegister()]); });
  expect(login).toHaveBeenCalledOnce();
  expect(register).not.toHaveBeenCalled();
  expect(member().user.userId).toBe("first");
});

it("TC-SES-007-A rejects a session when the authenticated member differs from the login reply", async () => {
  authMe.mockResolvedValueOnce(identity("wrong-member"));
  await act(() => auth().onLogin());
  expect(host.signedIn).not.toHaveBeenCalled();
  expect(auth().error).toBe("We couldn’t verify your sign-in. Try again.");
  expect(logoutSession).toHaveBeenCalledExactlyOnceWith("first-refresh");
  expect(auth().busy).toBe(false);
  expect(auth().loginForm.password).toBe("");
  await act(async () => auth().setLoginForm({ username: "first", password: "retyped" }));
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
    auth().setMode("register");
    auth().setRegisterForm({ ...draft });
  });
}

it.each(["registration", "hosted"])(
  "TC-LNG-004-E requires fresh instructions before starting Android %s", async path => {
    await afterRefusedAndroidRestore();
    const entry = auth();
    const submit = () => path === "registration" ? entry.onRegister() : entry.onHosted("google");
    nativeIdentity.instructions = "private-marker";
    await act(submit);
    const recovery = host.recovery.mock.lastCall[0];
    expect(recovery.busy).toBe(false);
    Object.assign(nativeIdentity, originalNative);
    await act(async () => recovery.onRetry());
    expect(auth().registerForm.legalAccepted).toBe(false);
    await act(submit);
    expect(register).not.toHaveBeenCalled();
    expect(startHostedAuth).not.toHaveBeenCalled();
    expect(host.signedIn).not.toHaveBeenCalled();
    expect(host.setup).not.toHaveBeenCalled();
  }
);

it("TC-LNG-004-E submits one normalized registration with the current mobile receipts", async () => {
  await act(async () => {
    auth().setMode("register");
    auth().setRegisterForm({ ...draft, username: "  SECOND ", firstName: " Test ", email: " test@example.test " });
  });
  const start = Date.now();
  await act(async () => { await Promise.all([auth().onRegister(), auth().onRegister()]); });
  const { acceptedLegalAt } = register.mock.calls[0][0];
  expect(Date.parse(acceptedLegalAt)).toBeGreaterThanOrEqual(start);
  expect(Date.parse(acceptedLegalAt)).toBeLessThanOrEqual(Date.now());
  expect(register).toHaveBeenCalledExactlyOnceWith({
    firstName: "Test", lastName: undefined, username: "second", email: draft.email,
    password: draft.password, phone: undefined, acceptanceSource: "mobile", acceptedLegalAt,
    acceptedTermsVersion: CURRENT_LEGAL_VERSIONS.terms, acceptedPrivacyPolicyVersion: CURRENT_LEGAL_VERSIONS.privacyPolicy
  });
  expect(trackEvent).toHaveBeenCalledExactlyOnceWith("signup_started", { surface: "mobile", source: "register_form" });
  expect(auth().mode).toBe("login");
  expect(auth().checkEmail).toBe(true);
  expect(authMe).not.toHaveBeenCalled();
  expect(host.signedIn).not.toHaveBeenCalled();
  expect(host.setup).not.toHaveBeenCalled();
  expect(saveHostedRefresh).not.toHaveBeenCalled();
  await act(async () => auth().setLoginForm({ username: "second", password: "retyped" }));
  await act(() => auth().onLogin());
  expect(member().user.userId).toBe("second");
});

it.each([
  ["empty", null],
  ["incomplete", { userId: "second" }],
  ["different subject", { ...identity("second"), tokenSubject: "another" }],
  ["different public ID", { ...identity("second"), publicUserId: "another" }]
])("TC-LNG-004-E discards the new grant after an %s identity reply", async (_label, reply) => {
  await act(async () => auth().setLoginForm({ username: "second", password: "retyped" }));
  authMe.mockResolvedValueOnce(reply);
  await act(() => auth().onLogin());
  expect(logoutSession).toHaveBeenCalledExactlyOnceWith("second-refresh");
  expect(auth().error).toBe(originalSignIn.verificationError);
  expect(auth().loginForm.password).toBe("");
  expect(host.signedIn).not.toHaveBeenCalled();
});

it("TC-LNG-004-E rejects an incomplete sign-in grant before requesting the member", async () => {
  login.mockResolvedValueOnce({ ...credentials("second"), publicUserId: " " });
  await act(() => auth().onLogin());
  expect(authMe).not.toHaveBeenCalled();
  expect(logoutSession).toHaveBeenCalledExactlyOnceWith("second-refresh");
  expect(auth().error).toBe(originalSignIn.verificationError);
  expect(host.signedIn).not.toHaveBeenCalled();
});

it("TC-IDN-007-A directs members to sign in after a verification delivery failure", async () => {
  await act(async () => auth().setMode("register"));
  register.mockRejectedValueOnce(new ApiRequestError("private-marker", 503, "EMAIL_VERIFICATION_UNAVAILABLE"));
  const submit = auth().onRegister;
  await act(submit);
  await act(submit);
  expect(register).toHaveBeenCalledOnce();
  expect(authMe).not.toHaveBeenCalled();
  expect(auth().mode).toBe("login");
  expect(auth().error).toBe(originalSignIn.emailUnavailable);
  expect(auth().registerForm.password).toBe("");
  expect(auth().registerForm.legalAccepted).toBe(false);
  expect(auth().checkEmail).toBe(false);
  expect(host.signedIn).not.toHaveBeenCalled();
});

it("TC-IDN-007-A discards a login that loses verification during identity confirmation", async () => {
  authMe.mockRejectedValueOnce(new ApiRequestError("private-marker", 403, "EMAIL_VERIFICATION_REQUIRED"));
  await act(() => auth().onLogin());
  expect(logoutSession).toHaveBeenCalledExactlyOnceWith("first-refresh");
  expect(auth().error).toBe(originalSignIn.verifyEmail);
  expect(auth().loginForm.password).toBe("");
  expect(host.signedIn).not.toHaveBeenCalled();
});

it("TC-LNG-004-E refuses changed consent at the request boundary and invalidates old callbacks", async () => {
  await act(async () => auth().setMode("register"));
  const submit = auth().onRegister;
  registration.accept = "private-marker";
  await act(submit);
  expect(auth().error).toBe(registrationRecovery.nativeDetails);
  expect(auth().registerForm.legalAccepted).toBe(false);
  expect(auth().registerForm.password).toBe("");
  Object.assign(registration, original);
  await act(submit);
  expect(register).not.toHaveBeenCalled();
  expect(trackEvent).not.toHaveBeenCalled();
});

it("TC-LNG-004-E clears both passwords on tab changes and invalidates earlier submissions", async () => {
  const previousLogin = auth().onLogin;
  await act(async () => auth().setMode("register"));
  const submit = auth().onRegister;
  await act(previousLogin);
  await act(() => auth().onLogin());
  await act(async () => auth().setMode("login"));
  await act(submit);
  await act(previousLogin);
  expect(login).not.toHaveBeenCalled();
  expect(auth().loginForm).toEqual({ username: "first", password: "" });
  expect(register).not.toHaveBeenCalled();
  expect(auth().registerForm).toEqual({ ...draft, password: "", legalAccepted: false });
  await act(async () => auth().setLoginForm({ username: "first", password: "retyped" }));
  await act(() => auth().onLogin());
  expect(login).toHaveBeenCalledExactlyOnceWith({ username: "first", password: "retyped" });
  expect(member().user.userId).toBe("first");
});

it.each([
  [{ username: "ab" }, "memberIdError"], [{ password: "lowercase" }, "passwordError"],
  [{ username: "a".repeat(65) }, "memberIdError"], [{ username: "abK" }, "memberIdError"],
  [{ legalAccepted: false }, "acceptError"]
])("TC-LNG-004-E validates direct registration before a request (%s)", async (change, key) => {
  await act(async () => {
    auth().setMode("register");
    auth().setRegisterForm({ ...draft, ...change });
  });
  await act(() => auth().onRegister());
  expect(auth().error).toBe(original[key]);
  expect(register).not.toHaveBeenCalled();
  expect(auth().busy).toBe(false);
});

it.each([
  [400, undefined, "checkDetails"], [409, undefined, "conflict"], [429, undefined, "rateLimited"],
  [409, "REGISTRATION_UNCONFIRMED", "unconfirmed"], [503, undefined, "unconfirmed"]
])("TC-LNG-004-E keeps issuer details private and requires new consent after %i", async (status, code, key) => {
  await act(async () => auth().setMode("register"));
  register.mockRejectedValueOnce(new ApiRequestError("private-marker", status, code));
  const submit = auth().onRegister;
  await act(submit);
  expect(auth().error).toBe(original[key]);
  expect(auth().registerForm).toEqual({ ...draft, password: "", legalAccepted: false });
  await act(submit);
  await act(async () => auth().setRegisterForm({ ...auth().registerForm, password: draft.password }));
  await act(() => auth().onRegister());
  expect(auth().error).toBe(original.acceptError);
  expect(register).toHaveBeenCalledOnce();
  expect(host.signedIn).not.toHaveBeenCalled();
});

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
    if (path === "registration") {
      expect(auth().checkEmail).toBe(true);
      expect(host.signedIn).not.toHaveBeenCalled();
    }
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
    if (path === "registration") expect(register).not.toHaveBeenCalled();
    else expect(revokeHostedSession).toHaveBeenCalledExactlyOnceWith("second-refresh");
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
  authMe.mockResolvedValueOnce(identity(id));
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

it("TC-IDN-007-A ends renewal and returns to verification without sending another email", async () => {
  await expiringLogin();
  refreshSession.mockRejectedValueOnce(new ApiRequestError("private", 403, "EMAIL_VERIFICATION_REQUIRED"));
  await advance(90_000);
  expect(refreshSession).toHaveBeenCalledOnce();
  expect(logoutSession).toHaveBeenCalledExactlyOnceWith("first-refresh");
  expect(sendMemberVerification).not.toHaveBeenCalled();
  expect(auth().error).toBe(signInCopy.verifyEmail);
  expect(auth().loginForm.password).toBe("");
});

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
  [403, "EMAIL_VERIFICATION_REQUIRED", 202, "verifyEmail"],
  [403, "EMAIL_VERIFICATION_REQUIRED", 503, "emailUnavailable"],
  [403, "EMAIL_VERIFICATION_REQUIRED", 429, "rateLimited"],
  [500, "EMAIL_VERIFICATION_REQUIRED", 0, null],
  [403, "OTHER_DENIAL", 0, null]
])("TC-IDN-007-A stops hosted setup at a denied status and resends only for unverified email (%#)", async (status, code, delivery, key) => {
  await afterRefusedAndroidRestore();
  memberOnboarding.mockRejectedValueOnce(new ApiRequestError("private", status, code));
  if (delivery >= 400) sendMemberVerification.mockRejectedValueOnce(
    new ApiRequestError("private", delivery, "EMAIL_VERIFICATION_UNAVAILABLE"));
  await act(async () => { await Promise.all([auth().onHosted("password"), auth().onHosted("password")]); });
  if (delivery) expect(sendMemberVerification).toHaveBeenCalledExactlyOnceWith("second");
  else expect(sendMemberVerification).not.toHaveBeenCalled();
  expect(revokeHostedSession).toHaveBeenCalledExactlyOnceWith("second-refresh");
  expect(saveHostedRefresh).not.toHaveBeenCalled();
  expect(auth().error).toBe(key ? signInCopy[key] : nativeIdentity.hostedError);
  expect(nativeSession).not.toHaveBeenCalled();
  expect(host.setup).not.toHaveBeenCalled();
  expect(host.signedIn).not.toHaveBeenCalled();
});

it("TC-IDN-007-A drops setup and credentials if verification is lost before submission", async () => {
  await startSetup();
  completeMemberOnboarding.mockRejectedValueOnce(new ApiRequestError("private", 403, "EMAIL_VERIFICATION_REQUIRED"));
  const submit = setup().onSubmit;
  await act(() => submit(profile));
  await act(() => submit(profile));
  expect(completeMemberOnboarding).toHaveBeenCalledOnce();
  expect(auth().error).toBe(signInCopy.verifyEmail);
  expect(revokeHostedSession).toHaveBeenCalledExactlyOnceWith("second-refresh");
  expect(sendMemberVerification).not.toHaveBeenCalled();
  expect(nativeSession).not.toHaveBeenCalled();
  expect(host.signedIn).not.toHaveBeenCalled();
});

it.each([
  [400, null, "checkDetails"], [401, null, "expired"],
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
  expect(createHostedRenewal).toHaveBeenCalledOnce();
  expect(createHostedRenewal.mock.calls[0][0].isCurrent()).toBe(true);
  expect(member().user.userId).toBe("second");
});
