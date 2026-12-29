// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { identity } from "@illamhelp/shared-types/messages/identity";
import { identityRecovery } from "@illamhelp/shared-types/messages/identityRecovery";
import { staff } from "@illamhelp/shared-types/messages/staff";
import { staffRecovery } from "@illamhelp/shared-types/messages/staffRecovery";
import { SessionProvider } from "@/components/session/SessionProvider";
import { readSession } from "@/components/session/session-storage";
import { ApiRequestError, authMe, getReviewAccess, login, logoutStaff, type AuthenticatedUser, type AuthSessionResponse } from "@/lib/api";
import AdminLoginPage from "./page";

const router = vi.hoisted(() => ({ replace: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/auth/login" }));
vi.mock("@/lib/api", async original => ({
  ...await original<typeof import("@/lib/api")>(), login: vi.fn(), authMe: vi.fn(), getReviewAccess: vi.fn(), logoutStaff: vi.fn()
}));

const original = { shared: { ...identity }, staff: { ...staff } };
const operator = {
  userId: "operator", publicUserId: "operator-public", userType: "both", roles: ["support"]
} as const;
const confirmed: AuthenticatedUser = { ...operator, roles: ["support"], tokenSubject: operator.userId };
const grant: AuthSessionResponse = {
  ...operator, roles: ["support"], username: "operator", accessToken: "candidate",
  refreshToken: "candidate-refresh", expiresIn: 3600, tokenType: "Bearer"
};
const privateMessage = "private-marker 012345 private-password";
let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  vi.mocked(getReviewAccess).mockResolvedValue({ safety: false, safetyLead: false, badge: false, moderation: true, verification: true, assignment: false });
  vi.mocked(logoutStaff).mockResolvedValue({});
  vi.mocked(authMe).mockResolvedValue(confirmed);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  sessionStorage.clear();
  Object.assign(identity, original.shared);
  Object.assign(staff, original.staff);
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

async function openPage() {
  await act(async () => root.render(<SessionProvider><AdminLoginPage /></SessionProvider>));
}

function fill(code = "012345") {
  const [username, password, otp] = host.querySelectorAll("input");
  username.value = " operator ";
  password.value = " private-password ";
  otp.value = code;
  return { username, password, otp };
}

function submit() {
  host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
}

const message = () => host.querySelector('[role="alert"]')?.textContent;

it.each(["", "12345", "1234567", "123 56", "12345a", "०१२३४५", "１２３４５６"])(
  "TC-LNG-004-A explains malformed MFA input (%s) without sending credentials", async code => {
    await openPage();
    const { otp } = fill(code);
    expect(host.querySelector("form")?.noValidate).toBe(true);
    await act(submit);
    expect(message()).toBe(staff.invalidCode);
    expect(document.activeElement).toBe(otp);
    expect(otp.getAttribute("aria-invalid")).toBe("true");
    expect(login).not.toHaveBeenCalled();
  }
);

it("TC-LNG-004-A focuses each missing credential and reports the specific correction", async () => {
  await openPage();
  const { username, password } = fill();
  username.value = " ";
  password.value = "";
  await act(submit);
  expect(message()).toBe(identity.missingUser);
  expect(document.activeElement).toBe(username);
  username.value = "operator";
  await act(submit);
  expect(message()).toBe(identity.missingPassword);
  expect(document.activeElement).toBe(password);
  expect(login).not.toHaveBeenCalled();
});

it.each([
  [401, undefined, staff.invalidCredentials],
  [400, undefined, staff.invalidCredentials],
  [429, undefined, identity.rateLimited],
  [403, "STAFF_ACCESS_UNAVAILABLE", staff.contactAdmin],
  [503, "STAFF_ACCESS_UNAVAILABLE", identity.signInError],
  [503, "private-marker", identity.signInError]
] as const)("TC-ADM-002-A maps an MFA refusal safely (%i, %s)", async (status, code, expected) => {
  vi.mocked(login).mockRejectedValueOnce(new ApiRequestError(privateMessage, status, code));
  await openPage();
  const { username, password, otp } = fill();
  await act(async () => { submit(); });
  expect(message()).toBe(expected);
  expect(host.textContent).not.toMatch(/private-marker|012345|private-password/);
  expect(username.value).toBe(" operator ");
  expect(password.value).toBe("");
  expect(otp.value).toBe("");
  expect(authMe).not.toHaveBeenCalled();
  expect(router.replace).not.toHaveBeenCalled();
});

it("TC-SES-007-A sends one MFA request and enters only after access is confirmed", async () => {
  let resolve!: (value: AuthSessionResponse) => void;
  vi.mocked(login).mockReturnValueOnce(new Promise(done => { resolve = done; }));
  await openPage();
  const { otp, password } = fill();
  await act(async () => { submit(); submit(); });
  expect(login).toHaveBeenCalledExactlyOnceWith({
    username: "operator", password: " private-password ", otp: "012345"
  });
  expect(otp.disabled).toBe(true);
  expect(password.value).toBe("");
  expect(otp.value).toBe("");
  expect(router.replace).not.toHaveBeenCalled();
  await act(async () => { resolve(grant); });
  expect(authMe).toHaveBeenCalledExactlyOnceWith(grant.accessToken);
  expect(getReviewAccess).toHaveBeenCalledExactlyOnceWith(grant.accessToken);
  expect(router.replace).toHaveBeenCalledExactlyOnceWith("/");
});

it("TC-ADM-003-A refuses to persist staff credentials if the review duties cannot be verified", async () => {
  vi.mocked(login).mockResolvedValueOnce(grant);
  vi.mocked(getReviewAccess).mockRejectedValueOnce(new Error(privateMessage));
  await openPage();
  fill();
  await act(async () => { submit(); });
  expect(readSession()).toBeNull();
  expect(logoutStaff).toHaveBeenCalledExactlyOnceWith(grant.refreshToken);
  expect(router.replace).not.toHaveBeenCalled();
  expect(host.textContent).not.toContain(privateMessage);
});

it("TC-ADM-002-A explains withdrawn access and never enters a rejected workspace", async () => {
  vi.mocked(login).mockResolvedValueOnce(grant);
  vi.mocked(authMe).mockRejectedValueOnce(new ApiRequestError(privateMessage, 403, "STAFF_ACCESS_UNAVAILABLE"));
  await openPage();
  fill();
  await act(async () => { submit(); });
  expect(message()).toBe(staff.contactAdmin);
  expect(readSession()).toBeNull();
  expect(logoutStaff).toHaveBeenCalledExactlyOnceWith(grant.refreshToken);
  expect(router.replace).not.toHaveBeenCalled();
});

async function holdAccessCheck() {
  let resolve!: (value: AuthenticatedUser) => void;
  vi.mocked(login).mockResolvedValueOnce(grant);
  vi.mocked(authMe).mockReturnValueOnce(new Promise(done => { resolve = done; }));
  await openPage();
  const { otp } = fill();
  await act(async () => { submit(); });
  expect(authMe).toHaveBeenCalledExactlyOnceWith(grant.accessToken);
  expect(readSession()).toBeNull();
  expect(document.contains(otp)).toBe(true);
  expect(otp.disabled).toBe(true);
  expect(router.replace).not.toHaveBeenCalled();
  return resolve;
}

it("TC-ADM-002-A commits only after a delayed access check succeeds", async () => {
  const resolve = await holdAccessCheck();
  await act(async () => { submit(); resolve(confirmed); });
  expect(login).toHaveBeenCalledOnce();
  expect(readSession()?.accessToken).toBe(grant.accessToken);
  expect(router.replace).toHaveBeenCalledExactlyOnceWith("/");
  expect(logoutStaff).not.toHaveBeenCalled();
});

it.each([{ userId: 12 }, { accessToken: "" }, { publicUserId: " " }, { expiresIn: 0 }])(
  "TC-ADM-002-A rejects an incomplete grant before checking access (%j)", async change => {
    vi.mocked(login).mockResolvedValueOnce({ ...grant, ...change } as AuthSessionResponse);
    await openPage();
    fill();
    await act(async () => { submit(); });
    expect(message()).toBe(staff.verifyFailed);
    expect(authMe).not.toHaveBeenCalled();
    expect(readSession()).toBeNull();
    expect(logoutStaff).toHaveBeenCalledExactlyOnceWith(grant.refreshToken);
  }
);

it("TC-ADM-002-A never extends a credential that expires during verification", async () => {
  const resolve = await holdAccessCheck();
  const now = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 3_601_000);
  try {
    await act(async () => { resolve(confirmed); });
    expect(message()).toBe(identity.expired);
    expect(readSession()).toBeNull();
    expect(logoutStaff).toHaveBeenCalledExactlyOnceWith(grant.refreshToken);
    expect(router.replace).not.toHaveBeenCalled();
  } finally {
    now.mockRestore();
  }
});

it.each(["stale", "missing", "restored", "history", "unmounted"])(
  "TC-LNG-004-E discards a pending access check after the form becomes invalid (%s)", async reason => {
    const resolve = await holdAccessCheck();
    if (reason === "history") {
      act(() => { window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true })); });
      await act(async () => { window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })); });
    } else if (reason === "unmounted") {
      await act(async () => root.render(<SessionProvider><div /></SessionProvider>));
    } else if (reason === "missing") {
      Reflect.deleteProperty(identity, "password");
    } else {
      Object.assign(staff, { authenticator: "private-marker" });
      if (reason === "restored") {
        await openPage();
        expect(message()).toBe(staffRecovery.details);
        Object.assign(staff, original.staff);
        await openPage();
      }
    }
    await act(async () => { resolve(confirmed); });
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    if (reason === "stale" || reason === "restored") expect(message()).toBe(staffRecovery.details);
    if (reason === "missing") expect(message()).toBe(identityRecovery.webDetails);
    expect(host.textContent).not.toContain("private-marker");
    expect(readSession()).toBeNull();
    expect(router.replace).not.toHaveBeenCalled();
    expect(logoutStaff).toHaveBeenCalledExactlyOnceWith(grant.refreshToken);
    expect(authMe).toHaveBeenCalledOnce();
  }
);

it.each([
  { userId: "private-marker" }, { publicUserId: "private-marker" }, { tokenSubject: "private-marker" }
])("TC-ADM-002-A refuses an inconsistent identity (%j)", async change => {
  const resolve = await holdAccessCheck();
  await act(async () => { resolve({ ...confirmed, ...change }); });
  expect(message()).toBe(staff.verifyFailed);
  expect(readSession()).toBeNull();
  expect(router.replace).not.toHaveBeenCalled();
  expect(logoutStaff).toHaveBeenCalledExactlyOnceWith(grant.refreshToken);
});

it("TC-ADM-002-A requires a staff role even when the original MFA grant advertised support", async () => {
  const resolve = await holdAccessCheck();
  await act(async () => { resolve({ ...confirmed, roles: ["provider"] }); });
  expect(message()).toBe(staff.contactAdmin);
  expect(readSession()).toBeNull();
  expect(router.replace).not.toHaveBeenCalled();
  expect(logoutStaff).toHaveBeenCalledExactlyOnceWith(grant.refreshToken);
});

it("TC-ADM-002-A requires a fresh sign-in after an unavailable access check", async () => {
  vi.mocked(login).mockResolvedValueOnce(grant);
  vi.mocked(authMe).mockRejectedValueOnce(new TypeError(privateMessage));
  await openPage();
  fill();
  await act(async () => { submit(); });
  expect(message()).toBe(staff.verifyFailed);
  expect(readSession()).toBeNull();
  expect(logoutStaff).toHaveBeenCalledExactlyOnceWith(grant.refreshToken);
  vi.mocked(login).mockResolvedValueOnce({ ...grant, accessToken: "fresh", refreshToken: "fresh-refresh" });
  fill("123456");
  await act(async () => { submit(); });
  expect(readSession()?.accessToken).toBe("fresh");
  expect(router.replace).toHaveBeenCalledExactlyOnceWith("/");
});

it.each(["missing", "blank", "changed"])("TC-LNG-004-E suppresses %s staff wording and any previous draft", async state => {
  if (state === "missing") Reflect.deleteProperty(staff, "authenticator");
  else Object.assign(staff, { authenticator: state === "blank" ? " " : "private-marker" });
  await openPage();
  expect(host.textContent).toContain(staffRecovery.title);
  expect(host.textContent).not.toContain("private-marker");
  expect(message()).toBe(staffRecovery.details);
  expect(host.querySelector("input")).toBeNull();
  expect(login).not.toHaveBeenCalled();
});

it("TC-LNG-004-E rechecks shared instructions at submit and drops the draft until reload", async () => {
  await openPage();
  fill();
  Object.assign(identity, { password: "private-marker" });
  await act(submit);
  expect(message()).toBe(identityRecovery.webDetails);
  expect(host.textContent).not.toContain("private-marker");
  expect(host.querySelector("form")).toBeNull();
  Object.assign(identity, original.shared);
  await openPage();
  expect(host.querySelector("form")).toBeNull();
  expect(login).not.toHaveBeenCalled();
});

it.each(["wording", "history"])("TC-LNG-004-E retires a late MFA reply after a change to %s", async reason => {
  let resolve!: (value: AuthSessionResponse) => void;
  vi.mocked(login).mockReturnValueOnce(new Promise(done => { resolve = done; }));
  await openPage();
  fill();
  await act(async () => { submit(); });
  if (reason === "wording") Object.assign(staff, { signOut: "private-marker" });
  else act(() => { window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true })); });
  await act(async () => { resolve(grant); });
  expect(host.textContent).not.toContain("private-marker");
  expect(authMe).not.toHaveBeenCalled();
  expect(logoutStaff).toHaveBeenCalledExactlyOnceWith(grant.refreshToken);
  expect(readSession()).toBeNull();
  expect(router.replace).not.toHaveBeenCalled();
});
