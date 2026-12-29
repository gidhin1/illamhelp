// @vitest-environment jsdom
import React, { act, createElement as h, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { registration } from "@illamhelp/shared-types/messages/registration";
import { registrationRecovery } from "@illamhelp/shared-types/messages/registrationRecovery";
import { identity } from "@illamhelp/shared-types/messages/identity";
import { AuthScreen } from "../src/screens/AuthScreen";

const host = vi.hoisted(() => ({
  fontScale: 1,
  wrap: ({ children }) => children,
  button: ({ testID, label, children, onPress, disabled, accessibilityLabel }) =>
    h("button", { id: testID, disabled, onClick: onPress, "aria-label": accessibilityLabel }, label ?? children)
}));
vi.mock("react-native", () => ({
  StyleSheet: { create: styles => styles }, ScrollView: host.wrap,
  useWindowDimensions: () => ({ width: 320, fontScale: host.fontScale }),
  View: ({ children }) => h("div", null, children),
  Text: ({ children, numberOfLines }) => h("span", { "data-lines": numberOfLines }, children),
  Pressable: host.button, Modal: ({ visible, children }) => visible ? children : null
}));
vi.mock("react-native-reanimated", () => ({ default: { View: host.wrap } }));
vi.mock("react-native-safe-area-context", () => ({ SafeAreaView: host.wrap }));
vi.mock("lucide-react-native", () => ({ House: () => null, LockKeyhole: () => null }));
vi.mock("react-native-paper", () => ({
  TouchableRipple: host.button,
  TextInput: ({ label, placeholder, value, testID, editable, accessibilityLabel, maxLength }) =>
    h("input", { "aria-label": accessibilityLabel, id: testID, value, disabled: !editable, readOnly: true,
      placeholder, maxLength, "data-floating": label }),
  Checkbox: { Item: ({ label, status, onPress, disabled, testID, mode }) =>
    h("button", { id: testID, role: "checkbox", "aria-checked": status === "checked",
      "data-mode": mode, disabled, onClick: onPress }, label) }
}));
vi.mock("../src/theme-context", () => ({
  useAppStyles: () => ({}), useAppTheme: () => ({ colors: {}, radii: { pill: 32 }, typography: { sm: 14, md: 16 } })
}));
// Exercise the actual input and action components at the boundary with Paper.
vi.mock("../src/components", async importOriginal => ({
  ...await importOriginal(),
  SectionCard: ({ title, subtitle, children }) => h("section", null, title, subtitle, children),
  Banner: ({ message, tone, testID }) => h("span", { id: testID, role: tone === "error" ? "alert" : "status" }, message)
}));
vi.mock("../src/screens/HostedAuthButtons", () => ({ HostedAuthButtons: () => "Provider options" }));
vi.mock("../src/AnalyticsConsentBanner", () => ({ AnalyticsConsentBanner: () => "Analytics choice" }));
vi.mock("../src/screens/LegalHelpScreen", () => ({ LegalHelpContent: ({ initialTab }) => "Reading " + initialTab }));

const original = { ...registration };
const { document } = globalThis;
const submit = vi.fn();
const field = id => document.getElementById(id);
const press = id => act(async () => field(id).click());
const checked = () => field("auth-register-legal-acceptance").getAttribute("aria-checked");
let root;

function Form(props) {
  const [mode, setMode] = useState("register");
  const [draft, update] = useState({
    firstName: "Test", lastName: "", email: "test@example.test", username: "test",
    password: "DraftPass1", phone: "", legalAccepted: false
  });
  return h(AuthScreen, { mode, setMode, loginForm: { username: "", password: "" }, registerForm: draft,
    setRegisterForm: update, busy: false, error: null, onRegister: () => submit(draft), ...props });
}

const show = (props = {}) => act(async () => root.render(h(Form, props)));
beforeEach(() => {
  host.fontScale = 1;
  vi.stubGlobal("React", React);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  root = createRoot(document.body);
});
afterEach(async () => {
  await act(async () => root.unmount());
  Object.assign(registration, original);
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function unavailable() {
  expect(document.body.textContent).toContain(registrationRecovery.nativeDetails);
  expect(document.body.textContent).toContain("Analytics choice");
  expect(document.body.textContent).not.toContain("private-marker");
  expect(document.querySelector("input,[role=checkbox],#auth-register-submit")).toBeNull();
  expect(submit).not.toHaveBeenCalled();
}

it("TC-IDN-007-A shows the verification instructions with an empty password sign-in form", async () => {
  await show({ mode: "login", checkEmail: true });
  expect(field("auth-verification-banner").textContent).toBe(identity.verifyEmail);
  expect(field("auth-login-password").value).toBe("");
  expect(field("auth-login-submit").textContent).toBe(identity.signIn);
  expect(field("auth-register-submit")).toBeNull();
  expect(field("auth-register-legal-acceptance")).toBeNull();
});

it.each(["missing", "blank", "stale"])("TC-LNG-004-E blocks %s registration copy and keeps login available", async kind => {
  if (kind === "missing") Reflect.deleteProperty(registration, "accept");
  if (kind === "blank") registration.passwordHint = " ";
  if (kind === "stale") registration.terms = "private-marker";
  await show();
  unavailable();
  await press("auth-register-recovery-sign-in");
  expect(field("auth-login-submit")).not.toBeNull();
  expect(field("auth-login-username").getAttribute("aria-label")).toBe(identity.username);
  await show({ onHosted: vi.fn() });
  expect(document.body.textContent).toContain("Provider options");
});

it("TC-LNG-004-E rechecks before sending, then requires a fresh review and acceptance", async () => {
  await show();
  await press("auth-register-legal-acceptance");
  registration.accept = "private-marker";
  await press("auth-register-submit");
  unavailable();
  Object.assign(registration, original);
  await show();
  unavailable();
  await press("auth-register-recovery-sign-in");
  await press("auth-mode-register");
  expect(checked()).toBe("false");
  expect(field("auth-register-password").value).toBe("");
});

it.each([1, 1.5])("TC-LNG-004-C keeps complete entry labels outside single-line controls at scale %s", async scale => {
  host.fontScale = scale;
  const checkInput = (id, label) => {
    const input = field(id);
    expect(input.getAttribute("aria-label")).toBe(label);
    expect(input.hasAttribute("data-floating")).toBe(false);
    expect(input.hasAttribute("placeholder")).toBe(false);
    expect(input.previousElementSibling.textContent).toBe(label);
    expect(input.previousElementSibling.hasAttribute("data-lines")).toBe(false);
  };
  await show();
  for (const [key, label] of [
    ["first-name", registration.firstName], ["last-name", registration.lastName], ["email", registration.email],
    ["username", registration.memberId], ["phone", registration.phone], ["password", registration.password]
  ]) checkInput("auth-register-" + key, label);
  expect(field("auth-register-username").hasAttribute("maxlength")).toBe(false);
  for (const [id, label] of [
    ["auth-register-submit", registration.title], ["auth-open-terms", registration.terms],
    ["auth-open-privacy-policy", registration.privacy], ["auth-open-faq", registration.faq]
  ]) {
    const text = field(id).querySelector("span");
    expect(text.textContent).toBe(label);
    expect(text.hasAttribute("data-lines")).toBe(false);
  }
  await press("auth-mode-login");
  checkInput("auth-login-username", identity.username);
  checkInput("auth-login-password", identity.password);
  expect(field("auth-login-submit").textContent).toBe(identity.signIn);
});

it("TC-LNG-004-E keeps each policy separate from consent and disables changes while creating", async () => {
  await show({ onHosted: vi.fn() });
  for (const label of [original.memberIdHint, original.passwordHint, "Analytics choice", "Provider options"]) {
    expect(document.body.textContent).toContain(label);
  }
  expect(field("auth-register-legal-acceptance").dataset.mode).toBe("android");
  for (const [id, tab] of [["terms", "terms"], ["privacy-policy", "privacy"], ["faq", "faq"]]) {
    await press("auth-open-" + id);
    expect(document.body.textContent).toContain("Reading " + tab);
    await press("auth-register-help-close");
    expect(checked()).toBe("false");
    expect(field("auth-register-first-name").value).toBe("Test");
  }
  await press("auth-register-legal-acceptance");
  await press("auth-register-submit");
  expect(submit).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ legalAccepted: true }));
  await show({ busy: true });
  for (const id of ["auth-register-submit", "auth-register-legal-acceptance", "auth-open-terms",
    "auth-register-password", "auth-mode-login"]) expect(field(id).disabled).toBe(true);
  expect(field("auth-register-submit").textContent).toBe(original.creating);
});
