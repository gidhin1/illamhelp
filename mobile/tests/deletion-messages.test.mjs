// @vitest-environment jsdom
import { deletion } from "@illamhelp/shared-types/messages/deletion";
import React, { act, createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AccountDeletionCard } from "../src/AccountDeletionCard";
import { requestAccountDeletion } from "../src/api";

// Exercise the real native card, with local test controls and no account service.
const receipt = vi.hoisted(() => vi.fn());
vi.mock("react-native", () => ({
  Alert: { alert: receipt }, Text: ({ children }) => h("span", null, children)
}));
vi.mock("../src/components", () => ({
  SectionCard: ({ title, children }) => h("section", null, title, children),
  AppButton: ({ label, disabled, onPress }) => h("button", { disabled, onClick: onPress }, label),
  Banner: ({ message }) => h("span", null, message),
  InputField: ({ value, onChangeText }) => h("input", { value, onChange: event => onChangeText(event.target.value) })
}));
vi.mock("../src/theme-context", () => ({ useAppStyles: () => ({}) }));
vi.mock("../src/api", () => ({ requestAccountDeletion: vi.fn() }));
vi.mock("../src/utils", () => ({ asError: (_, message) => message }));

const current = { ...deletion };
const { document } = globalThis;
const signOut = vi.fn(() => true);
let root;

const show = () => act(async () => root.render(h(AccountDeletionCard, { accessToken: "fixture", onSignOut: signOut })));
const press = label => act(async () => {
  [...document.querySelectorAll("button")].find(button => button.textContent === label).click();
});
const confirm = () => act(async () => {
  const input = document.querySelector("input");
  Object.getOwnPropertyDescriptor(globalThis.HTMLInputElement.prototype, "value").set.call(input, "DELETE");
  input.dispatchEvent(new globalThis.Event("input", { bubbles: true }));
});

beforeEach(() => {
  vi.stubGlobal("React", React);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  root = createRoot(document.body);
});
afterEach(async () => {
  await act(async () => root.unmount());
  Object.assign(deletion, current);
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it.each(["missing", "blank", "stale"])("TC-LNG-004-E blocks a %s native confirmation before review", async state => {
  if (state === "missing") Reflect.deleteProperty(deletion, "confirm");
  else deletion.confirm = state === "blank" ? " " : "private-marker";
  await show();
  expect(document.body.textContent).toContain("Account deletion unavailable");
  expect(document.body.textContent).not.toContain("private-marker");
  expect(document.querySelector("button, input")).toBeNull();
  expect(requestAccountDeletion).not.toHaveBeenCalled();
  expect(signOut).not.toHaveBeenCalled();
  expect(receipt).not.toHaveBeenCalled();
});

it("TC-LNG-004-E requires fresh native confirmation after a resource changes before submission", async () => {
  await show();
  await press("Review account deletion");
  await confirm();
  deletion.nativeSummary = "private-marker";
  await press("Permanently delete account");
  expect(document.body.textContent).toContain("Account deletion unavailable");
  expect(document.body.textContent).not.toContain("private-marker");
  expect(document.querySelector("button, input")).toBeNull();
  expect(requestAccountDeletion).not.toHaveBeenCalled();
  expect(signOut).not.toHaveBeenCalled();
  expect(receipt).not.toHaveBeenCalled();

  Object.assign(deletion, current);
  await show();
  expect(document.querySelector("button, input")).toBeNull();
  await act(async () => root.render(null));
  await show();
  await press("Review account deletion");
  expect(document.querySelector("input").value).toBe("");
  await confirm();
  await press("Permanently delete account");
  expect(requestAccountDeletion).toHaveBeenCalledExactlyOnceWith("DELETE", "fixture");
  expect(signOut).toHaveBeenCalledOnce();
  expect(receipt).toHaveBeenCalledExactlyOnceWith(current.nativeAccepted, current.nativeReceipt);
});

it("TC-LNG-004-E rechecks wording when switching from the native summary to confirmation", async () => {
  await show();
  deletion.confirm = "";
  await press("Review account deletion");
  expect(document.body.textContent).toContain("Account deletion unavailable");
  expect(document.querySelector("input")).toBeNull();
  expect(requestAccountDeletion).not.toHaveBeenCalled();
  expect(receipt).not.toHaveBeenCalled();
  expect(signOut).not.toHaveBeenCalled();
});
