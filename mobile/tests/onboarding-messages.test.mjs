// @vitest-environment jsdom
import { CURRENT_LEGAL_VERSIONS } from "@illamhelp/shared-types";
import { onboarding } from "@illamhelp/shared-types/messages/onboarding";
import { onboardingRecovery } from "@illamhelp/shared-types/messages/onboardingRecovery";
import React, { act, createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MemberOnboardingScreen } from "../src/screens/MemberOnboardingScreen";

vi.mock("react-native", () => ({
  Modal: ({ visible, children }) => visible ? children : null,
  Text: "span", ScrollView: ({ children }) => h("section", null, children), View: "div"
}));
vi.mock("react-native-safe-area-context", () => ({ SafeAreaView: "main" }));
vi.mock("react-native-paper", () => ({
  Checkbox: { Item: ({ label, status, onPress, disabled, mode }) =>
    h("button", { role: "checkbox", "data-mode": mode, "aria-checked": status === "checked", disabled, onClick: onPress }, label) }
}));
vi.mock("../src/components", () => ({
  SectionCard: ({ title, subtitle, children }) => h("section", null, title, subtitle, children),
  AppButton: ({ label, disabled, onPress }) => h("button", { disabled, onClick: onPress }, label),
  Banner: ({ message }) => h("span", null, message),
  InputField: ({ label, value, maxLength, onChangeText }) => h("input", {
    "aria-label": label, value, maxLength, onChange: event => onChangeText(event.target.value)
  })
}));
vi.mock("../src/theme-context", () => ({ useAppStyles: () => ({}) }));
vi.mock("../src/AccountDeletionCard", () => ({ AccountDeletionCard: () => "Deletion available" }));
vi.mock("../src/AnalyticsConsentBanner", () => ({ AnalyticsConsentBanner: () => "Analytics available" }));
vi.mock("../src/screens/LegalHelpScreen", () => ({ LegalHelpContent: ({ initialTab }) => "Review " + initialTab }));

const original = { ...onboarding };
const status = {
  complete: false, termsVersion: CURRENT_LEGAL_VERSIONS.terms, privacyPolicyVersion: CURRENT_LEGAL_VERSIONS.privacyPolicy
};
const onSubmit = vi.fn(), onCancel = vi.fn();
const { document } = globalThis;
let root;
const show = (props = {}) => act(async () => root.render(h(MemberOnboardingScreen, {
  busy: false, error: null, status, onSubmit, onCancel, accessToken: "inert", ...props
})));
const press = text => act(async () => {
  [...document.querySelectorAll("button")].find(el => el.textContent === text).click();
});
const enter = (label, text) => act(async () => {
  const el = document.querySelector('input[aria-label="' + label + '"]');
  Object.getOwnPropertyDescriptor(globalThis.HTMLInputElement.prototype, "value").set.call(el, text);
  el.dispatchEvent(new globalThis.Event("input", { bubbles: true }));
});
function unavailable() {
  for (const label of [onboardingRecovery.nativeDetails, "Deletion available", "Analytics available"]) {
    expect(document.body.textContent).toContain(label);
  }
  expect(document.querySelector("input,[role=checkbox]")).toBeNull();
  expect(document.body.textContent).not.toContain("private-marker");
  expect(document.body.textContent).not.toContain(original.finish);
  expect(onSubmit).not.toHaveBeenCalled();
}

beforeEach(() => {
  vi.stubGlobal("React", React);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  root = createRoot(document.body);
});
afterEach(async () => {
  await act(async () => root.unmount());
  Object.assign(onboarding, original);
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it.each(["missing", "blank", "stale", "policy"])("TC-LNG-004-E guards %s native setup while retaining account controls", async state => {
  if (state === "missing") Reflect.deleteProperty(onboarding, "accept");
  if (state === "blank") onboarding.readPrivacy = " ";
  if (state === "stale") onboarding.usernameHint = "private-marker";
  await show(state === "policy" ? { status: { ...status, termsVersion: "" } } : {});
  unavailable();
  await press(onboardingRecovery.signOut);
  expect(onCancel).toHaveBeenCalledOnce();
});

it("TC-LNG-004-E rechecks the reviewed wording immediately before submission and clears confirmation", async () => {
  await show();
  await enter(original.firstName, "Test");
  await enter(original.username, "example");
  await press(original.accept);
  onboarding.accept = "private-marker";
  await press(original.finish);
  unavailable();
  Object.assign(onboarding, original);
  await show();
  unavailable();
  await act(async () => root.render(null));
  await show();
  expect(document.querySelector("input").value).toBe("");
  expect(document.querySelector("[role=checkbox]").getAttribute("aria-checked")).toBe("false");
});

it("TC-LNG-004-E resets consent if policy data is lost and restored during review", async () => {
  await show();
  await press(original.accept);
  await show({ status: { ...status, privacyPolicyVersion: "other" } });
  unavailable();
  await show();
  expect(document.querySelector("[role=checkbox]").getAttribute("aria-checked")).toBe("false");
});

it.each([3, 40, 41, 64])("TC-IDN-004-A sends all %i characters of a hosted member ID in lowercase", async length => {
  await show();
  const username = "." + "A".repeat(length - 2) + "-";
  expect(document.querySelector('input[aria-label="' + original.username + '"]').hasAttribute("maxlength")).toBe(false);
  await enter(original.firstName, "Test");
  await enter(original.username, " " + username + " ");
  await press(original.accept);
  await press(original.finish);
  expect(onSubmit).toHaveBeenCalledExactlyOnceWith({ firstName: "Test", lastName: undefined, username: username.toLowerCase() });
});

it.each(["ab", "a".repeat(65), "abK", "a/b", "a b"])("TC-IDN-004-A rejects an invalid hosted ID before saving (%#)", async username => {
  await show();
  await enter(original.firstName, "Test");
  await enter(original.username, username);
  await press(original.accept);
  await press(original.finish);
  expect(document.body.textContent).toContain(original.usernameError);
  expect(onSubmit).not.toHaveBeenCalled();
});

it("TC-LNG-004-E opens both policies, validates the profile and submits only the confirmed fields", async () => {
  await show();
  expect(document.body.textContent).toContain(original.usernameHint);
  expect(document.querySelector("[role=checkbox]").dataset.mode).toBe("android");
  for (const [button, tab] of [[original.readTerms, "terms"], [original.readPrivacy, "privacy"]]) {
    await press(button);
    expect(document.body.textContent).toContain("Review " + tab);
    await press(original.close);
  }
  await press(original.finish);
  expect(document.body.textContent).toContain(original.firstNameError);
  await enter(original.firstName, "  Test  ");
  await press(original.finish);
  expect(document.body.textContent).toContain(original.usernameError);
  await enter(original.username, "  example  ");
  await press(original.finish);
  expect(document.body.textContent).toContain(original.acceptError);
  expect(onSubmit).not.toHaveBeenCalled();
  await press(original.accept);
  await press(original.finish);
  expect(onSubmit).toHaveBeenCalledExactlyOnceWith({ firstName: "Test", lastName: undefined, username: "example" });
  await show({ busy: true });
  await press(original.saving);
  expect(onSubmit).toHaveBeenCalledOnce();
});
