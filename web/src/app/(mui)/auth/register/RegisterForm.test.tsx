// @vitest-environment jsdom
import { CURRENT_LEGAL_VERSIONS } from "@illamhelp/shared-types";
import { identity } from "@illamhelp/shared-types/messages/identity";
import { identityRecovery } from "@illamhelp/shared-types/messages/identityRecovery";
import { registration } from "@illamhelp/shared-types/messages/registration";
import { registrationRecovery } from "@illamhelp/shared-types/messages/registrationRecovery";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";

import { ApiRequestError, register } from "@/lib/api";
import { trackEvent } from "@/lib/analytics";
import RegisterForm from "./RegisterForm";

const session = vi.hoisted(() => ({ apply: vi.fn(), push: vi.fn(), error: "" }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: session.push }) }));
vi.mock("@/components/PageShell", () => ({ PageShell: ({ children }: { children: ReactNode }) => children }));
vi.mock("@/components/session/SessionProvider", () => ({
  useSession: () => ({ applyAuthSession: session.apply, error: session.error })
}));
vi.mock("@/lib/api", async original => ({ ...await original<typeof import("@/lib/api")>(), register: vi.fn() }));
vi.mock("@/lib/analytics", () => ({ trackEvent: vi.fn() }));
vi.mock("@/components/analytics/AnalyticsConsentBanner", () => ({
  AnalyticsConsentBanner: ({ inline }: { inline?: boolean }) => inline && <aside aria-label="Analytics privacy choice" />
}));

const copy = { ...registration };
const signInCopy = { ...identity };
const direct = <RegisterForm google={false} facebook={false} />;
const draft = {
  firstName: "Test", lastName: "Member", email: "test@example.test",
  username: "test.member", phone: "+919876543210", password: "Secret9! "
};
const submit = () => screen.getByRole<HTMLButtonElement>("button", { name: copy.title });
const acceptance = () => screen.getByRole<HTMLInputElement>("checkbox", { name: copy.accept });

afterEach(() => {
  cleanup();
  Object.assign(identity, signInCopy);
  Object.assign(registration, copy);
  session.error = "";
  vi.restoreAllMocks();
  vi.resetAllMocks();
});

function fillDraft(values = draft) {
  for (const key of Object.keys(values) as (keyof typeof draft)[]) {
    const label = key === "username" ? copy.memberId : copy[key];
    fireEvent.change(screen.getByLabelText(label), { target: { value: values[key] } });
  }
}

function checkRecovery() {
  expect(screen.getByRole("complementary", { name: "Analytics privacy choice" })).toBeDefined();
  expect(screen.getByRole("heading", { name: registrationRecovery.title })).toBeDefined();
  expect(screen.getByRole("alert").textContent).toBe(registrationRecovery.webDetails);
  expect(screen.getByRole("button", { name: registrationRecovery.reload })).toBeDefined();
  expect(screen.getByRole("link", { name: registrationRecovery.signIn }).getAttribute("href")).toBe("/auth/login");
  expect(screen.queryByRole("checkbox")).toBeNull();
  expect(screen.queryByRole("button", { name: copy.title })).toBeNull();
  expect(screen.queryByText(/private-marker/)).toBeNull();
  expect(session.apply).not.toHaveBeenCalled();
  expect(register).not.toHaveBeenCalled();
  expect(session.push).not.toHaveBeenCalled();
}

it.each(["absent", "blank", "stale"])("TC-LNG-004-E blocks registration with %s consent text", state => {
  if (state === "absent") Reflect.deleteProperty(registration, "accept");
  else Object.assign(registration, { accept: state === "blank" ? " " : "private-marker" });
  render(direct);
  checkRecovery();
  expect(trackEvent).not.toHaveBeenCalled();
});

it("TC-LNG-004-E drops credentials and consent if the policy links change after confirmation", () => {
  const page = render(direct);
  expect(screen.getByRole("complementary", { name: "Analytics privacy choice" })).toBeDefined();
  fillDraft();
  fireEvent.click(acceptance());
  const button = submit();
  Object.assign(registration, { privacy: "private-marker" });
  fireEvent.click(button);
  checkRecovery();
  Object.assign(registration, copy);
  page.rerender(<RegisterForm google={false} facebook={false} />);
  checkRecovery();
  page.unmount();
  render(direct);
  expect(screen.getByLabelText<HTMLInputElement>(copy.password).value).toBe("");
  expect(acceptance().checked).toBe(false);
  expect(submit().disabled).toBe(true);
});

it("keeps policy links separate from consent and connects the ID and password hints", () => {
  render(direct);
  const checkbox = acceptance();
  expect(checkbox.checked).toBe(false);
  for (const [name, path] of [[copy.terms, "/terms"], [copy.privacy, "/privacy-policy"], [copy.help, "/help"], [copy.faq, "/faq"]]) {
    const link = screen.getByRole("link", { name });
    expect(link.closest("label")).toBeNull();
    expect(link.getAttribute("href")).toBe(path);
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toContain("noopener");
  }
  expect(screen.getByRole("textbox", { name: copy.memberId, description: copy.memberIdHint })).toBeDefined();
  expect(screen.getByLabelText(copy.password).getAttribute("aria-describedby")).toBe(screen.getByText(copy.passwordHint).id);
  expect(screen.queryByRole("link", { name: "Sign in with Google" })).toBeNull();
  expect(screen.queryByRole("link", { name: "Continue with Facebook" })).toBeNull();
  fillDraft();
  fireEvent.submit(submit().form!);
  expect(screen.getByRole("alert").textContent).toBe(copy.acceptError);
  expect(register).not.toHaveBeenCalled();
});

it("TC-LNG-004-E disables stale provider links independently of direct registration", () => {
  render(<RegisterForm google facebook />);
  const google = screen.getByRole("link", { name: signInCopy.google });
  Reflect.deleteProperty(identity, "facebook");
  expect(fireEvent.click(google)).toBe(false);
  expect(screen.getByRole("alert").textContent).toBe(identityRecovery.webDetails);
  expect(screen.queryByRole("link", { name: signInCopy.google })).toBeNull();
  expect(screen.queryByRole("link", { name: signInCopy.facebook })).toBeNull();
  expect(acceptance().checked).toBe(false);
  expect(screen.getByLabelText(copy.password)).toBeDefined();
  expect(register).not.toHaveBeenCalled();
});

it("keeps configured provider entry points and the existing sign-in route", () => {
  render(<RegisterForm google facebook />);
  for (const [name, path] of [["Sign in with Google", "/auth/oidc/google"], ["Continue with Facebook", "/auth/oidc/facebook"],
    [copy.signInInstead, "/auth/login"]]) {
    expect(screen.getByRole("link", { name }).getAttribute("href")).toBe(path);
  }
});

it.each([
  ["firstName", "x", copy.firstNameError], ["lastName", "x".repeat(81), copy.lastNameError],
  ["email", "x", copy.emailError], ["phone", "x", copy.phoneError], ["username", "x", copy.memberIdError],
  ["username", "a".repeat(65), copy.memberIdError], ["username", "abK", copy.memberIdError],
  ["password", "alllowercase", copy.passwordError]
])("rejects invalid %s on the client before starting a login", (key, value, message) => {
  render(direct);
  fillDraft({ ...draft, [key]: value });
  fireEvent.click(acceptance());
  fireEvent.click(submit());
  expect(screen.getByRole("alert").textContent).toBe(message);
  expect(document.activeElement?.getAttribute("name")).toBe(key);
  expect(session.apply).not.toHaveBeenCalled();
  expect(register).not.toHaveBeenCalled();
});

it("sends one registration with the current receipts, timestamp and exact password", async () => {
  let resolve!: () => void;
  const pending = new Promise<void>(done => { resolve = done; });
  vi.mocked(register).mockImplementationOnce(async () => {
    await pending;
    return { code: "EMAIL_VERIFICATION_REQUIRED" };
  });
  render(direct);
  fillDraft({ ...draft, firstName: " Test ", username: " Test.Member " });
  fireEvent.click(acceptance());
  const form = submit().form!;
  const start = Date.now();
  fireEvent.submit(form);
  fireEvent.submit(form);
  expect(session.apply).not.toHaveBeenCalled();
  expect(register).toHaveBeenCalledTimes(1);
  const payload = vi.mocked(register).mock.calls[0][0];
  expect(payload).toEqual({
    ...draft, acceptanceSource: "web", acceptedLegalAt: expect.any(String),
    acceptedTermsVersion: CURRENT_LEGAL_VERSIONS.terms,
    acceptedPrivacyPolicyVersion: CURRENT_LEGAL_VERSIONS.privacyPolicy
  });
  expect(Date.parse(payload.acceptedLegalAt)).toBeGreaterThanOrEqual(start);
  expect(Date.parse(payload.acceptedLegalAt)).toBeLessThanOrEqual(Date.now());
  expect(screen.getByRole<HTMLButtonElement>("button", { name: copy.creating }).disabled).toBe(true);
  expect(trackEvent).toHaveBeenCalledExactlyOnceWith("signup_started", { surface: "web", source: "register_page" });
  resolve();
  expect((await screen.findByRole("status")).textContent).toBe(identity.verifyEmail);
  expect(screen.getByRole("link", { name: identity.signIn }).getAttribute("href")).toBe("/auth/login");
  expect(screen.queryByLabelText(copy.password)).toBeNull();
  expect(screen.queryByRole("checkbox")).toBeNull();
  expect(session.apply).not.toHaveBeenCalled();
  expect(session.push).not.toHaveBeenCalled();
});

it.each([
  [409, undefined, copy.conflict], [400, undefined, copy.checkDetails], [429, undefined, copy.rateLimited],
  [409, "REGISTRATION_UNCONFIRMED", copy.unconfirmed], [503, undefined, copy.unconfirmed]
] as const)("uses safe registration error copy and resets confirmation (%#)", async (status, code, text) => {
  vi.mocked(register).mockRejectedValueOnce(new ApiRequestError("private-marker", status, code));
  render(direct);
  fillDraft();
  fireEvent.click(acceptance());
  fireEvent.click(submit());
  expect((await screen.findByRole("alert")).textContent).toBe(text);
  expect(screen.queryByText(/private-marker/)).toBeNull();
  expect(screen.getByLabelText<HTMLInputElement>(copy.password).value).toBe("");
  expect(acceptance().checked).toBe(false);
  expect(session.push).not.toHaveBeenCalled();
});

it("offers sign-in after a delivery failure without exposing session errors or resubmitting registration", async () => {
  session.error = "private-marker";
  vi.mocked(register).mockRejectedValueOnce(new ApiRequestError("private-marker", 503, "EMAIL_VERIFICATION_UNAVAILABLE"));
  render(direct);
  expect(screen.queryByRole("alert")).toBeNull();
  fillDraft();
  fireEvent.click(acceptance());
  fireEvent.click(submit());
  await waitFor(() => expect(screen.getByRole("alert").textContent).toBe(identity.emailUnavailable));
  expect(screen.getByRole("link", { name: identity.signIn }).getAttribute("href")).toBe("/auth/login");
  expect(screen.queryByLabelText(copy.password)).toBeNull();
  expect(screen.queryByRole("checkbox")).toBeNull();
  expect(session.apply).not.toHaveBeenCalled();
  expect(register).toHaveBeenCalledOnce();
  expect(screen.queryByText(/private-marker/)).toBeNull();
  expect(session.push).not.toHaveBeenCalled();
});

it("omits empty optional fields and treats a lost reply as an unconfirmed registration", async () => {
  vi.mocked(register).mockRejectedValueOnce(new Error("private-marker"));
  render(direct);
  fillDraft({ ...draft, lastName: " ", phone: "" });
  fireEvent.click(acceptance());
  fireEvent.click(submit());
  expect((await screen.findByRole("alert")).textContent).toBe(copy.unconfirmed);
  expect(vi.mocked(register).mock.calls[0][0]).toMatchObject({ lastName: undefined, phone: undefined });
  expect(screen.queryByText(/private-marker/)).toBeNull();
  expect(session.push).not.toHaveBeenCalled();
});
