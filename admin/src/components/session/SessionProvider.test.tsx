// @vitest-environment jsdom
import { act, useEffect, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiRequestError, authMe, logoutStaff, refreshStaff, type AuthenticatedUser, type AuthSessionResponse } from "@/lib/api";
import { SessionProvider, useSession } from "./SessionProvider";
import { RequireAdminSession } from "./RequireAdminSession";
import { currentSession, endSession, readSession, saveSession, STAFF_SESSION_KEY } from "./session-storage";

vi.mock("@/components/ui/LinkButton", () => ({ LinkButton: "a" }));
vi.mock("@/components/ui/primitives", () => ({ Card: "section", Button: "button" }));
vi.mock("@/lib/api", async (original) => ({
  ...await original<typeof import("@/lib/api")>(),
  authMe: vi.fn(), refreshStaff: vi.fn(), logoutStaff: vi.fn()
}));

const loginA = { accessToken: "token-a", refreshToken: "refresh-a", expiresIn: 600 } as AuthSessionResponse;
const loginB = { ...loginA, accessToken: "token-b", refreshToken: "refresh-b" };
const staffA: AuthenticatedUser = {
  userId: "a", publicUserId: "reviewer-a", userType: "both", roles: ["admin"], tokenSubject: "subject-a"
};
const staffB = { ...staffA, userId: "b", publicUserId: "reviewer-b", tokenSubject: "subject-b" };

let root: Root;
let host: HTMLDivElement;
let session: ReturnType<typeof useSession>;
const decision = vi.fn<() => Promise<string>>();

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((ok, fail) => { resolve = ok; reject = fail; });
  return { promise, resolve, reject };
}

function Review() {
  const { user } = useSession();
  const [note, setNote] = useState("");
  return <div>
    {user?.publicUserId}
    <button onClick={() => setNote("private draft")}>Open preview</button>
    <button onClick={() => { void decision().then(setNote); }}>Decide</button>
    {note}
  </div>;
}

function Screen() {
  const value = useSession();
  useEffect(() => { session = value; }, [value]);
  return <RequireAdminSession><Review /></RequireAdminSession>;
}

async function mountReview() {
  saveSession(loginA);
  vi.mocked(authMe).mockResolvedValue(staffA);
  await act(async () => { root.render(<SessionProvider><Screen /></SessionProvider>); });
  await act(async () => { host.querySelector("button")!.click(); });
  expect(host.textContent).toContain("private draft");
}

describe("staff account boundaries", () => {
  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.mocked(logoutStaff).mockResolvedValue({});
    host = document.createElement("div");
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    sessionStorage.clear();
    vi.resetAllMocks();
    vi.unstubAllGlobals();
  });

  it("TC-SCR-039-A clears evidence before a history snapshot and checks access before restoring", async () => {
    await mountReview();
    act(() => { window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true })); });
    expect(host.textContent).toBe("Checking staff access…");
    const pending = deferred<AuthenticatedUser>();
    vi.mocked(authMe).mockReturnValueOnce(pending.promise);
    await act(async () => { window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })); });
    expect(host.textContent).toBe("Checking staff access…");
    await act(async () => { pending.resolve({ ...staffA, roles: ["provider"] }); });
    expect(host.textContent).toContain("Admin access required");
    expect(host.textContent).not.toContain("private draft");
  });

  it("TC-ADM-002-A cannot restore a signed-out view with Back or a delayed identity reply", async () => {
    await mountReview();
    const pending = deferred<AuthenticatedUser>();
    vi.mocked(authMe).mockReturnValueOnce(pending.promise);
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    act(() => { window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true })); });
    endSession();
    await act(async () => {
      window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
      pending.resolve(staffA);
    });
    expect(host.textContent).toContain("Sign in required");
    expect(host.textContent).not.toContain("reviewer-a");
    expect(readSession()).toBeNull();
  });

  it("discards an open review and pending receipt while a replacement login is being checked", async () => {
    await mountReview();
    const pending = deferred<AuthenticatedUser>();
    const receipt = deferred<string>();
    decision.mockReturnValueOnce(receipt.promise);
    await act(async () => { host.querySelectorAll("button")[1].click(); });
    expect(decision).toHaveBeenCalledTimes(1);
    vi.mocked(authMe).mockReturnValueOnce(pending.promise);
    saveSession(loginB);
    await act(async () => {
      window.dispatchEvent(new StorageEvent("storage", { key: STAFF_SESSION_KEY, storageArea: sessionStorage }));
    });
    expect(host.textContent).toBe("Checking staff access…");
    await act(async () => { pending.resolve(staffB); });
    await act(async () => { receipt.resolve("old decision"); });
    expect(host.textContent).toContain("reviewer-b");
    expect(host.textContent).not.toMatch(/reviewer-a|private draft|old decision/);
  });

  it("TC-SES-007-A ignores an older denial during sign-in and clears a draft on a role change", async () => {
    await mountReview();
    const stale = deferred<AuthenticatedUser>();
    const fresh = deferred<AuthenticatedUser>();
    vi.mocked(authMe).mockReturnValueOnce(stale.promise).mockReturnValueOnce(fresh.promise);
    await act(async () => { void session.refreshUser(); });
    await act(async () => { void session.applyAuthSession(loginB); });
    await act(async () => { stale.reject(new ApiRequestError("Denied", 403)); });
    expect(host.textContent).toBe("Checking staff access…");
    await act(async () => { fresh.resolve(staffB); });
    expect(host.textContent).toContain("reviewer-b");
    await act(async () => { host.querySelector("button")!.click(); });
    expect(host.textContent).toContain("private draft");
    vi.mocked(authMe).mockResolvedValueOnce({ ...staffB, roles: ["support"] });
    await act(async () => { await session.refreshUser(); });
    expect(host.textContent).toContain("reviewer-b");
    expect(host.textContent).not.toContain("private draft");
    expect(logoutStaff).not.toHaveBeenCalled();
  });

  it("keeps the current review on token rotation and ignores unrelated tab changes", async () => {
    await mountReview();
    const initial = readSession()!.loginId;
    vi.mocked(refreshStaff).mockResolvedValueOnce({ ...loginA, accessToken: "rotated", refreshToken: "new" });
    await act(async () => {
      await currentSession(true);
      window.dispatchEvent(new Event("focus"));
      window.dispatchEvent(new StorageEvent("storage", { key: STAFF_SESSION_KEY, storageArea: localStorage }));
    });
    expect(session.loginId).toBe(initial);
    expect(session.accessToken).toBe("rotated");
    expect(authMe).toHaveBeenCalledTimes(2);
    expect(host.textContent).toContain("private draft");
    act(() => session.signOut());
    expect(logoutStaff).toHaveBeenCalledExactlyOnceWith("new");
    expect(host.textContent).not.toContain("private draft");
  });

  it("TC-ADM-002-A hides the review during an outage and requires a fresh check to recover", async () => {
    await mountReview();
    vi.mocked(authMe).mockRejectedValueOnce(new ApiRequestError("Unavailable", 503));
    await act(async () => { await session.refreshUser(); });
    expect(host.textContent).toContain("Sign in required");
    expect(host.textContent).not.toContain("private draft");
    expect(readSession()?.accessToken).toBe(loginA.accessToken);
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    expect(host.textContent).toContain("reviewer-a");
    expect(host.textContent).not.toContain("private draft");
    vi.mocked(authMe).mockRejectedValueOnce(new ApiRequestError("Denied", 403));
    await act(async () => { await session.refreshUser(); });
    expect(readSession()).toBeNull();
    expect(host.textContent).toContain("Sign in required");
  });
});
