// @vitest-environment jsdom
import React, { act, createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ConsentScreen } from "../src/screens/ConsentScreen";
import { ApiRequestError, grantConsent, listConsentRequestsPage, requestConsentAccess } from "../src/api";

vi.mock("react-native", () => ({
  Platform: { OS: "ios" }, AppState: { addEventListener: () => ({ remove() {} }) },
  ScrollView: ({ children }) => children,
  Text: ({ children }) => h("span", null, children), View: ({ children }) => h("div", null, children),
  Pressable: ({ children, disabled, onPress, testID, accessibilityLabel }) =>
    h("button", { disabled, onClick: onPress, "data-testid": testID, "aria-label": accessibilityLabel }, children)
}));
vi.mock("../src/theme-context", () => ({ useAppStyles: () => ({}) }));
vi.mock("../src/components", () => ({
  AppButton: ({ label, disabled, onPress, testID }) =>
    h("button", { disabled, onClick: onPress, "data-testid": testID }, label),
  Banner: ({ message, testID }) => h("span", { "data-testid": testID }, message),
  InputField: ({ value, onChangeText, testID }) =>
    h("input", { value, "data-testid": testID, onChange: event => onChangeText(event.target.value) }),
  CardSurface: ({ children }) => h("article", null, children),
  SectionCard: ({ children }) => children, SkeletonCard: () => null
}));
vi.mock("../src/analytics", () => ({ captureAnalytics: () => vi.fn() }));
vi.mock("expo-crypto", () => ({ randomUUID: () => globalThis.crypto.randomUUID() }));
vi.mock("../src/api", async importOriginal => ({
  ...await importOriginal(),
  listConsentRequestsPage: vi.fn(), grantConsent: vi.fn(), requestConsentAccess: vi.fn(),
  listConsentGrantsPage: async () => ({ items: [], nextCursor: null }),
  relationshipPage: async () => ({
    items: [{ id: "pair", status: "accepted", userAId: "me", userBId: "sam", displayName: "Sam" }],
    nextCursor: null
  })
}));

const { document } = globalThis;
const control = id => document.querySelector('[data-testid="' + id + '"]');
const press = id => act(async () => control(id).click());
const edit = (id, text) => act(async () => {
  const el = control(id);
  Object.getOwnPropertyDescriptor(globalThis.HTMLInputElement.prototype, "value").set.call(el, text);
  el.dispatchEvent(new globalThis.Event("input", { bubbles: true }));
});
const first = {
  id: "one", connectionId: "pair", ownerUserId: "me", requesterUserId: "sam", status: "pending",
  purpose: "Plan a visit", requestedFields: ["phone"], createdAt: "2026-12-01T00:00:00Z"
};
const purpose = "Deliver  to Cafe\u0301";
const second = {
  ...first, id: "two", connectionId: "other", requesterUserId: "ada",
  purpose: "\uFEFF " + purpose + "\u00a0", requestedFields: ["phone", "email"]
};
let root;
const show = async (items, tab = "requests") => {
  listConsentRequestsPage.mockResolvedValueOnce({ items, nextCursor: null });
  await act(async () => root.render(h(ConsentScreen, {
    accessToken: "access", user: { publicUserId: "me" }, onSessionInvalid: vi.fn()
  })));
  await press("consent-view-" + tab);
};
beforeEach(() => {
  vi.stubGlobal("React", React);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  root = createRoot(document.body);
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

it("TC-CON-002-A binds the read-only reason to the selected request and clears the previous expiry", async () => {
  await show([first, second]);
  await press("consent-grant-request-one");
  await edit("consent-grant-expires-at", "2090-05-01 18:31");
  await press("consent-grant-request-two");
  expect(document.querySelectorAll("input")).toHaveLength(1);
  expect(control("consent-grant-expires-at").value).toBe("");
  const card = control("consent-grant-submit").closest("article");
  expect(card.textContent).toContain(purpose);
  expect(card.textContent).toContain("ask them to send a new request");
  await act(async () => card.querySelector('[aria-label="Share Phone number"]').click());
  grantConsent.mockResolvedValueOnce({ id: "share", accessRequestId: "two", status: "active", purpose });
  await press("consent-grant-submit");
  expect(grantConsent).toHaveBeenCalledExactlyOnceWith("two", { grantedFields: ["email"], purpose }, "access");
  expect(control("consent-success-banner").textContent).toBe("Contact details shared.");
  expect(control("consent-grant-submit")).toBeNull();
});

it.each([
  [409, "CONSENT_PURPOSE_MISMATCH", /purpose didn’t match.*send a new request/],
  [409, "COMMAND_SUPERSEDED", /This request has changed/],
  [403, "ACCESS_DENIED", /This request has changed/]
])("TC-CON-002-A clears stale approval on %s %s before showing new requests", async (status, code, message) => {
  await show([first]);
  await press("consent-grant-request-one");
  grantConsent.mockRejectedValueOnce(new ApiRequestError("private detail", status, code));
  listConsentRequestsPage.mockResolvedValueOnce({ items: [second], nextCursor: null });
  await press("consent-grant-submit");
  expect(control("consent-error-banner").textContent).toMatch(message);
  expect(document.body.textContent).not.toMatch(/private detail|Plan a visit/);
  expect(control("consent-success-banner")).toBeNull();
  expect(control("consent-grant-submit")).toBeNull();
  expect(control("consent-grant-request-two")).toBeTruthy();
  expect(grantConsent).toHaveBeenCalledOnce();
});

it("TC-CON-002-A disables approval without the original purpose", async () => {
  await show([{ ...first, purpose: null }]);
  await press("consent-grant-request-one");
  expect(document.body.textContent).toContain("Purpose unavailable.");
  expect(control("consent-grant-submit").disabled).toBe(true);
  await press("consent-grant-submit");
  expect(grantConsent).not.toHaveBeenCalled();
});

it("TC-CON-001-A allows a member to write a reason on a new request", async () => {
  await show([], "ask");
  await press("consent-request-owner-sam");
  await edit("consent-request-purpose", " " + purpose + " ");
  requestConsentAccess.mockResolvedValueOnce({ ...first, ownerUserId: "sam", requesterUserId: "me", purpose });
  await press("consent-request-submit");
  expect(requestConsentAccess).toHaveBeenCalledExactlyOnceWith({
    ownerUserId: "sam", connectionId: "pair", requestedFields: ["phone"], purpose
  }, "access");
  expect(control("consent-request-purpose").value).toBe("");
});
