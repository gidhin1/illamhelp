// @vitest-environment jsdom
import { CURRENT_LEGAL_VERSIONS } from "@illamhelp/shared-types";
import { onboarding } from "@illamhelp/shared-types/messages/onboarding";
import { onboardingRecovery } from "@illamhelp/shared-types/messages/onboardingRecovery";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { CONFIRMED_LOGIN_HEADER, WEB_SESSION_MARKER } from "@/lib/member-session";
import MemberOnboardingPage from "./page";

vi.mock("@/components/analytics/AnalyticsConsentBanner", () => ({
  AnalyticsConsentBanner: ({ inline }: { inline?: boolean }) => inline && <aside aria-label="Analytics privacy choice" />
}));

const original = { ...onboarding };
const marker = "a".repeat(43);
const setupPath = "/api/member/auth/member-onboarding";
const status = {
  complete: false,
  termsVersion: CURRENT_LEGAL_VERSIONS.terms,
  privacyPolicyVersion: CURRENT_LEGAL_VERSIONS.privacyPolicy
};
const send = vi.fn();
const replace = vi.fn();

beforeEach(() => {
  document.cookie = WEB_SESSION_MARKER + "=" + marker;
  vi.stubGlobal("fetch", send);
  vi.stubGlobal("window", Object.create(window, {
    location: { value: { replace, reload: vi.fn() } }
  }));
});

afterEach(() => {
  cleanup();
  Object.assign(onboarding, original);
  document.cookie = WEB_SESSION_MARKER + "=; max-age=0";
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.resetAllMocks();
});

function checkRecovery() {
  expect(screen.getByRole("heading", { name: onboardingRecovery.title })).toBeDefined();
  expect(screen.getByRole("alert").textContent).toBe(onboardingRecovery.webDetails);
  expect(screen.getByRole("button", { name: onboardingRecovery.reload })).toBeDefined();
  expect(screen.getByRole("button", { name: onboardingRecovery.signOut })).toBeDefined();
  expect(screen.getByRole("link", { name: onboardingRecovery.reviewDeletion }).getAttribute("href")).toBe("/delete-account");
  expect(screen.getByRole("complementary", { name: "Analytics privacy choice" })).toBeDefined();
  expect(screen.queryByRole("checkbox")).toBeNull();
  expect(screen.queryByRole("button", { name: original.finish })).toBeNull();
  expect(screen.queryByText(/private-marker/)).toBeNull();
}

async function openSetup() {
  send.mockResolvedValueOnce(Response.json(status));
  const page = render(<MemberOnboardingPage />);
  const acceptance = await screen.findByRole<HTMLInputElement>("checkbox", { name: original.accept });
  const finish = screen.getByRole<HTMLButtonElement>("button", { name: original.finish });
  fireEvent.change(screen.getByLabelText(original.firstName), { target: { value: "Test" } });
  fireEvent.change(screen.getByLabelText(original.username), { target: { value: "test.member" } });
  return { page, acceptance, finish };
}

it.each(["missing", "blank", "stale"])("TC-LNG-004-E blocks setup before any read with %s wording", state => {
  if (state === "missing") Reflect.deleteProperty(onboarding, "accept");
  else Object.assign(onboarding, { readPrivacy: state === "blank" ? " " : "private-marker" });
  render(<MemberOnboardingPage />);
  checkRecovery();
  expect(send).not.toHaveBeenCalled();
});

it("TC-LNG-004-E discards a checked acceptance when wording changes before submit", async () => {
  const { page, acceptance, finish } = await openSetup();
  fireEvent.click(acceptance);
  expect(finish.disabled).toBe(false);
  Object.assign(onboarding, { accept: "private-marker" });
  fireEvent.click(finish);
  checkRecovery();
  expect(send).toHaveBeenCalledTimes(1);
  expect(replace).not.toHaveBeenCalled();
  Object.assign(onboarding, original);
  page.rerender(<MemberOnboardingPage />);
  checkRecovery();
  page.unmount();
  const fresh = await openSetup();
  expect(fresh.acceptance.checked).toBe(false);
  expect(fresh.finish.disabled).toBe(true);
  expect(send).toHaveBeenCalledTimes(2);
});

it.each([null, {}, { ...status, complete: "false" }, { ...status, termsVersion: "" },
  { ...status, privacyPolicyVersion: "outdated" }])(
  "TC-LNG-004-E suppresses acceptance for missing or mismatched policy references (%#)", async payload => {
    send.mockResolvedValueOnce(Response.json(payload));
    render(<MemberOnboardingPage />);
    expect((await screen.findByRole("alert")).textContent).toBe(original.loadError);
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.getByRole("button", { name: onboardingRecovery.reload })).toBeDefined();
    expect(send).toHaveBeenCalledTimes(1);
    expect(replace).not.toHaveBeenCalled();
  }
);

it.each([3, 40, 41, 64])("TC-IDN-004-A submits the full lowercased %i-character member ID", async length => {
  const { acceptance, finish } = await openSetup();
  const username = "." + "A".repeat(length - 2) + "-";
  const input = screen.getByLabelText(original.username);
  expect(input.hasAttribute("maxlength")).toBe(false);
  fireEvent.change(input, { target: { value: " " + username + " " } });
  send.mockResolvedValueOnce(Response.json({ ...status, complete: true }));
  fireEvent.click(acceptance);
  fireEvent.click(finish);
  await waitFor(() => expect(replace).toHaveBeenCalledExactlyOnceWith("/jobs/discover"));
  expect(JSON.parse(send.mock.calls[1][1].body).username).toBe(username.toLowerCase());
});

it.each(["ab", "a".repeat(65), "abK", "a/b", "a b"])("TC-IDN-004-A rejects an invalid hosted ID before saving (%#)", async username => {
  const { acceptance, finish } = await openSetup();
  fireEvent.change(screen.getByLabelText(original.username), { target: { value: username } });
  fireEvent.click(acceptance);
  fireEvent.click(finish);
  expect(screen.getByRole("alert").textContent).toBe(original.usernameError);
  expect(send).toHaveBeenCalledTimes(1);
  expect(replace).not.toHaveBeenCalled();
});

it("requires explicit acceptance and sends only the displayed policy references for this login", async () => {
  const { acceptance, finish } = await openSetup();
  expect(screen.getByRole("link", { name: original.readTerms }).getAttribute("href")).toBe("/terms");
  expect(screen.getByRole("link", { name: original.readPrivacy }).getAttribute("href")).toBe("/privacy-policy");
  expect(finish.disabled).toBe(true);
  fireEvent.submit(finish.form!);
  expect(send).toHaveBeenCalledTimes(1);
  send.mockResolvedValueOnce(Response.json({ ...status, complete: true }));
  fireEvent.click(acceptance);
  fireEvent.click(finish);
  await waitFor(() => expect(replace).toHaveBeenCalledExactlyOnceWith("/jobs/discover"));
  expect(send).toHaveBeenCalledTimes(2);
  expect(send).toHaveBeenLastCalledWith(setupPath, {
    method: "POST",
    headers: { "Content-Type": "application/json", [CONFIRMED_LOGIN_HEADER]: marker },
    body: JSON.stringify({
      username: "test.member", firstName: "Test", lastName: "",
      acceptedTermsVersion: status.termsVersion, acceptedPrivacyPolicyVersion: status.privacyPolicyVersion
    })
  });
});

it.each(["GET", "POST"])("blocks profile setup and deletion after an unverified %s without resending", async method => {
  const controls = method === "POST" ? await openSetup() : null;
  send.mockResolvedValueOnce(Response.json({ code: "EMAIL_VERIFICATION_REQUIRED" }, { status: 403 }));
  if (controls) {
    fireEvent.click(controls.acceptance);
    fireEvent.click(controls.finish);
  } else render(<MemberOnboardingPage />);
  expect((await screen.findByRole("alert")).textContent).toBe(original.verifyEmail);
  expect(screen.queryByRole("checkbox")).toBeNull();
  expect(screen.queryByRole("link", { name: onboardingRecovery.reviewDeletion })).toBeNull();
  expect(screen.getByRole("button", { name: onboardingRecovery.signOut })).toBeDefined();
  expect(send).toHaveBeenCalledTimes(controls ? 2 : 1);
  expect(replace).not.toHaveBeenCalled();
});

it.each([
  [403, { code: "ACCESS_DENIED", message: "private-marker" }, original.accessDenied],
  [409, {}, original.usernameTaken],
  [400, {}, original.checkDetails],
  [500, {}, original.saveError],
  [200, status, original.saveError],
  [200, { ...status, complete: true, termsVersion: "stale" }, original.saveError]
] as const)("shows approved copy for a denied, failed or unconfirmed setup (%#)", async (http, body, message) => {
  const { acceptance, finish } = await openSetup();
  send.mockResolvedValueOnce(Response.json(body, { status: http }));
  fireEvent.click(acceptance);
  fireEvent.click(finish);
  expect((await screen.findByRole("alert")).textContent).toBe(message);
  expect(screen.queryByText(/private-marker/)).toBeNull();
  expect(replace).not.toHaveBeenCalled();
});

it("TC-SES-005-B does not send the previous account's profile or consent after a login change", async () => {
  const { acceptance, finish } = await openSetup();
  fireEvent.click(acceptance);
  document.cookie = WEB_SESSION_MARKER + "=" + "b".repeat(43);
  fireEvent.click(finish);
  expect(replace).toHaveBeenCalledExactlyOnceWith("/auth/login?signin=retry");
  expect(send).toHaveBeenCalledTimes(1);
});

it("TC-SES-005-B recovery after a wording change cannot sign out a replacement login", async () => {
  const { acceptance, finish } = await openSetup();
  fireEvent.click(acceptance);
  // The new cookie is visible before the other tab's storage event arrives.
  const replacement = "b".repeat(43);
  document.cookie = WEB_SESSION_MARKER + "=" + replacement;
  Object.assign(onboarding, { accept: "private-marker" });
  fireEvent.click(finish);
  checkRecovery();
  fireEvent.click(screen.getByRole("button", { name: onboardingRecovery.signOut }));
  expect(send).toHaveBeenCalledTimes(1);
  expect(replace).toHaveBeenCalledExactlyOnceWith("/auth/login");
  expect(document.cookie).toContain(WEB_SESSION_MARKER + "=" + replacement);
});
