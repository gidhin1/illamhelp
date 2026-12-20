// @vitest-environment jsdom
import { act, createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import App from "../App";
import { authMe, login, logoutSession, register } from "../src/api";

// Render the real session owner. Host stubs expose the same screen callbacks
// that the native controls call, including callbacks retained after logout.
const host = vi.hoisted(() => ({
  wrap: ({ children }) => children,
  auth: vi.fn(() => null),
  signedIn: vi.fn(() => null),
  initialUrl: vi.fn()
}));
vi.mock("react-native", () => ({
  Platform: { OS: "ios" }, Keyboard: { dismiss: vi.fn() }, View: host.wrap,
  AppState: { addEventListener: () => ({ remove: vi.fn() }), currentState: "active" },
  Linking: { addEventListener: () => ({ remove: vi.fn() }), getInitialURL: host.initialUrl }
}));
vi.mock("react-native-gesture-handler", () => ({ GestureHandlerRootView: host.wrap }));
vi.mock("react-native-safe-area-context", () => ({ SafeAreaProvider: host.wrap }));
vi.mock("expo-status-bar", () => ({ StatusBar: () => null }));
vi.mock("expo-crypto", () => ({}));
vi.mock("expo-secure-store", () => ({ getItemAsync: vi.fn(), setItemAsync: vi.fn(), deleteItemAsync: vi.fn() }));
vi.mock("../src/navigation/AppNavigator", () => ({ AppNavigator: host.signedIn }));
vi.mock("../src/screens/AuthScreen", () => ({ AuthScreen: host.auth }));
vi.mock("../src/screens/MemberOnboardingScreen", () => ({ MemberOnboardingScreen: () => null }));
vi.mock("../src/theme-context", () => ({
  AppThemeProvider: host.wrap, useThemePreference: () => ({}),
  useAppTheme: () => ({ mode: "light", colors: { surface: "#ffffff" } })
}));
vi.mock("../src/AnalyticsConsentBanner", () => ({ AnalyticsConsentBanner: () => null }));
vi.mock("../src/analytics", () => ({ resetAnalytics: vi.fn(), trackEvent: vi.fn(), identifyAnalyticsUser: vi.fn() }));
vi.mock("../src/hosted-auth", () => ({ hostedAndroidAuth: null }));
vi.mock("../src/api", () => ({
  ApiRequestError: class extends Error {}, authMe: vi.fn(), login: vi.fn(), register: vi.fn(), logoutSession: vi.fn()
}));

const auth = () => host.auth.mock.lastCall[0];
const member = () => host.signedIn.mock.lastCall[0];
const credentials = id => ({ userId: id, accessToken: id, refreshToken: id + "-refresh", expiresIn: 3600 });
const job = "eaa127d1-c2ad-41fb-b57f-a729473c101a";
let root;
let deliverInitialUrl;

beforeEach(async () => {
  vi.clearAllMocks();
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
