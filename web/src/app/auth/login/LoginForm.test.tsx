// @vitest-environment jsdom
import { identity } from "@illamhelp/shared-types/messages/identity";
import { identityRecovery } from "@illamhelp/shared-types/messages/identityRecovery";
import { memberCommands } from "@illamhelp/shared-types";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";

import { SessionProvider } from "@/components/session/SessionProvider";
import {
  clearAccessToken, clearRefreshToken, readAccessToken, readRefreshToken, SESSION_CHANGE, writeAccessToken
} from "@/components/session/session-storage";
import LoginForm from "./LoginForm";

const nav = vi.hoisted(() => ({ push: vi.fn(), path: "/auth/login" }));
vi.mock("next/navigation", () => ({ usePathname: () => nav.path, useRouter: () => ({ push: nav.push }) }));
vi.mock("@/components/PageShell", () => ({ PageShell: ({ children }: { children: ReactNode }) => children }));
vi.mock("@/lib/analytics", () => ({ resetAnalytics: vi.fn(), captureAnalytics: () => vi.fn() }));

const copy = { ...identity };
const direct = { hosted: false, google: false, facebook: false, reset: false, initialFailure: null, returnTo: "/jobs/discover" } as const;
const hosted = { ...direct, hosted: true, google: true, facebook: true, reset: true, returnTo: "/delete-account" } as const;
const profile = { userId: "Member", publicUserId: "worker", tokenSubject: "Member", userType: "both", roles: ["both"] };
const session = { ...profile, accessToken: "access", refreshToken: "refresh" };
const password = () => screen.getByLabelText<HTMLInputElement>(copy.password);
const user = () => screen.getByLabelText<HTMLInputElement>(copy.username);
const submit = () => screen.getByRole<HTMLButtonElement>("button", { name: copy.signIn });

function enter() {
  fireEvent.change(user(), { target: { value: "worker" } });
  fireEvent.change(password(), { target: { value: " fake password " } });
}

function recovery() {
  expect(screen.getByRole("heading", { name: identityRecovery.title })).toBeDefined();
  expect(screen.getByRole("alert").textContent).toBe(identityRecovery.webDetails);
  expect(screen.getByRole("button", { name: identityRecovery.reload })).toBeDefined();
  expect(screen.queryByLabelText(copy.password)).toBeNull();
  expect(screen.queryByRole("link")).toBeNull();
  expect(screen.queryByText(/private-marker/)).toBeNull();
  expect(nav.push).not.toHaveBeenCalled();
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  nav.path = "/auth/login";
  nav.push.mockClear();
  localStorage.clear();
  clearAccessToken();
  clearRefreshToken();
  memberCommands.clear();
  Object.assign(identity, copy);
});

it("TC-LNG-004-A keeps password manager support and focuses each missing field before any request", () => {
  vi.stubGlobal("fetch", vi.fn());
  render(<LoginForm {...direct} />, { wrapper: SessionProvider });
  expect(user().required && password().required).toBe(true);
  expect(user().autocomplete).toBe("username");
  expect(password().autocomplete).toBe("current-password");
  expect(password().type).toBe("password");
  fireEvent.change(user(), { target: { value: "  " } });
  fireEvent.click(submit());
  expect(document.activeElement).toBe(user());
  expect(screen.getByRole("textbox", { description: copy.missingUser })).toBe(user());
  fireEvent.change(user(), { target: { value: "member" } });
  fireEvent.click(submit());
  expect(document.activeElement).toBe(password());
  expect(screen.getByRole("alert").textContent).toBe(copy.missingPassword);
  expect(password().getAttribute("aria-describedby")).toBe(screen.getByRole("alert").id);
  expect(fetch).not.toHaveBeenCalled();
});

it.each([
  [401, "WRONG_USER", copy.invalidCredentials],
  [403, "REGISTRATION_INCOMPLETE", copy.incomplete],
  [403, "EMAIL_VERIFICATION_REQUIRED", copy.verifyEmail],
  [503, "EMAIL_VERIFICATION_UNAVAILABLE", copy.emailUnavailable],
  [503, "EMAIL_VERIFICATION_REQUIRED", copy.signInError],
  [403, "EMAIL_VERIFICATION_UNAVAILABLE", copy.signInError],
  [403, "unknown", copy.signInError],
  [429, "RATE_LIMITED", copy.rateLimited],
  [503, "REGISTRATION_INCOMPLETE", copy.signInError]
] as const)("TC-LNG-004-A gives actionable guidance for %i %s and never echoes private data", async (status, code, message) => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(Response.json({ code, message: "private-marker" }, { status })));
  render(<LoginForm {...direct} />, { wrapper: SessionProvider });
  enter();
  fireEvent.click(submit());
  expect((await screen.findByRole("alert")).textContent).toBe(message);
  expect(screen.queryByText(/private-marker/)).toBeNull();
  expect(user().value).toBe("worker");
  expect(password().value).toBe("");
  expect(submit().disabled).toBe(false);
  expect(nav.push).not.toHaveBeenCalled();
  expect(readAccessToken()).toBeNull();
  expect(readRefreshToken()).toBeNull();
  expect(fetch).toHaveBeenCalledOnce();
});

it("retires a candidate if the email check fails during identity confirmation", async () => {
  const send = vi.fn().mockResolvedValueOnce(Response.json(session))
    .mockResolvedValueOnce(Response.json({ code: "EMAIL_VERIFICATION_REQUIRED" }, { status: 403 }))
    .mockResolvedValueOnce(Response.json({ success: true }));
  vi.stubGlobal("fetch", send);
  render(<LoginForm {...direct} />, { wrapper: SessionProvider });
  enter();
  fireEvent.click(submit());
  expect((await screen.findByRole("alert")).textContent).toBe(copy.verifyEmail);
  expect(password().value).toBe("");
  expect(send.mock.calls[2][0]).toMatch(/\/auth\/logout$/);
  expect(readAccessToken()).toBeNull();
  expect(readRefreshToken()).toBeNull();
  expect(nav.push).not.toHaveBeenCalled();
});

it.each(["/jobs/discover", "/delete-account"] as const)("TC-LNG-004-A submits once and navigates to %s only after confirmation", async returnTo => {
  let finish!: (response: Response) => void;
  const fetcher = vi.fn().mockResolvedValueOnce(Response.json(session)).mockReturnValueOnce(
    new Promise<Response>(resolve => { finish = resolve; })
  );
  vi.stubGlobal("fetch", fetcher);
  render(<LoginForm {...direct} returnTo={returnTo} />, { wrapper: SessionProvider });
  enter();
  const form = submit().form!;
  fireEvent.submit(form);
  fireEvent.submit(form);
  await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
  expect(fetcher.mock.calls[0][0]).toMatch(/\/auth\/login$/);
  expect(JSON.parse(fetcher.mock.calls[0][1].body)).toEqual({ username: "worker", password: " fake password " });
  expect(fetcher.mock.calls[1][0]).toMatch(/\/auth\/me$/);
  expect(screen.getByRole<HTMLButtonElement>("button", { name: copy.signingIn }).disabled).toBe(true);
  expect(nav.push).not.toHaveBeenCalled();
  await act(async () => finish(Response.json(profile)));
  expect(nav.push).toHaveBeenCalledExactlyOnceWith(returnTo);
  expect(password().value).toBe("");
  expect(readAccessToken()).toBe("access");
});

it("TC-LNG-004-A retains all configured hosted links, retry guidance and the deletion return path", () => {
  render(<LoginForm {...hosted} initialFailure="interrupted" />, { wrapper: SessionProvider });
  expect(screen.getByRole("alert").textContent).toBe(copy.interrupted);
  for (const [name, path] of [
    [copy.withPassword, "/auth/oidc/password?next=%2Fdelete-account"],
    [copy.google, "/auth/oidc/google?next=%2Fdelete-account"],
    [copy.facebook, "/auth/oidc/facebook?next=%2Fdelete-account"],
    [copy.reset, "/auth/oidc/reset"], [copy.hostedCreate, "/auth/register"]
  ]) expect(screen.getByRole("link", { name }).getAttribute("href")).toBe(path);
  expect(screen.queryByLabelText(copy.password)).toBeNull();
});

it.each(["absent", "blank", "changed"])("TC-LNG-004-E blocks sign-in with %s wording", state => {
  vi.stubGlobal("fetch", vi.fn());
  if (state === "absent") Reflect.deleteProperty(identity, "signIn");
  else Object.assign(identity, { password: state === "blank" ? " " : "private-marker" });
  render(<LoginForm {...direct} initialFailure="interrupted" />, { wrapper: SessionProvider });
  recovery();
  expect(fetch).not.toHaveBeenCalled();
});

it("TC-LNG-004-E drops the password and keeps recovery after a resource change before submit", () => {
  vi.stubGlobal("fetch", vi.fn());
  const page = render(<LoginForm {...direct} />, { wrapper: SessionProvider });
  enter();
  Object.assign(identity, { verificationError: "private-marker" });
  fireEvent.click(submit());
  recovery();
  Object.assign(identity, copy);
  page.rerender(<LoginForm {...direct} />);
  recovery();
  page.unmount();
  render(<LoginForm {...direct} />, { wrapper: SessionProvider });
  expect(password().value).toBe("");
  expect(fetch).not.toHaveBeenCalled();
});

it.each([copy.withPassword, copy.google, copy.facebook, copy.reset])(
  "TC-LNG-004-E cancels stale hosted navigation for %s", label => {
    vi.stubGlobal("fetch", vi.fn());
    render(<LoginForm {...hosted} />, { wrapper: SessionProvider });
    const link = screen.getByRole("link", { name: label });
    Object.assign(identity, { reset: "private-marker" });
    expect(fireEvent.click(link)).toBe(false);
    recovery();
    expect(fetch).not.toHaveBeenCalled();
  }
);

it.each(["login", "confirmation", "restored wording", "left page"])("TC-LNG-004-E retires late grants after a change during %s", async stage => {
  let finish!: (value: Response) => void;
  const fetcher = vi.fn();
  if (stage !== "login") fetcher.mockResolvedValueOnce(Response.json(session));
  fetcher.mockReturnValueOnce(new Promise<Response>(resolve => { finish = resolve; }))
    .mockResolvedValueOnce(Response.json({ success: true }));
  vi.stubGlobal("fetch", fetcher);
  const page = render(<LoginForm {...direct} />, { wrapper: SessionProvider });
  enter();
  fireEvent.click(submit());
  await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(stage === "login" ? 1 : 2));
  if (stage === "left page") {
    nav.path = "/help";
    page.rerender(<div />);
  } else {
    Object.assign(identity, { signIn: "private-marker" });
    if (stage === "restored wording") {
      page.rerender(<LoginForm {...direct} />);
      recovery();
      Object.assign(identity, copy);
    }
  }
  await act(async () => finish(Response.json(stage === "login" ? session : profile)));
  if (stage !== "left page") recovery();
  expect(nav.push).not.toHaveBeenCalled();
  expect(readAccessToken()).toBeNull();
  expect(readRefreshToken()).toBeNull();
  expect(localStorage.getItem(SESSION_CHANGE)).toBeNull();
  expect(fetcher.mock.calls.at(-1)?.[0]).toMatch(/\/auth\/logout$/);
});

it("TC-LNG-004-E retains sign-out if the sign-in resource is unavailable", async () => {
  writeAccessToken("current");
  vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(Response.json(profile)));
  Reflect.deleteProperty(identity, "expired");
  render(<LoginForm {...hosted} />, { wrapper: SessionProvider });
  recovery();
  fireEvent.click(await screen.findByRole("button", { name: identityRecovery.signOut }));
  expect(readAccessToken()).toBeNull();
  expect(screen.queryByRole("button", { name: identityRecovery.signOut })).toBeNull();
});
