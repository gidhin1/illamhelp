// @vitest-environment jsdom
import { act, useEffect, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { identity } from "@illamhelp/shared-types/messages/identity";
import { staff } from "@illamhelp/shared-types/messages/staff";
import { staffRecovery } from "@illamhelp/shared-types/messages/staffRecovery";
import { staffTools } from "@illamhelp/shared-types/messages/staffTools";
import { staffToolsRecovery } from "@illamhelp/shared-types/messages/staffToolsRecovery";
import { staffDashboard } from "@illamhelp/shared-types/messages/staffDashboard";
import { staffAudit } from "@illamhelp/shared-types/messages/staffAudit";
import { staffModeration } from "@illamhelp/shared-types/messages/staffModeration";
import { staffVerification } from "@illamhelp/shared-types/messages/staffVerification";
import { ApiRequestError, authMe, getReviewAccess, listModerationQueue, listVerifications, logoutStaff, refreshStaff, staffExpiry, type AuthenticatedUser, type AuthSessionResponse } from "@/lib/api";
import { rpcResponse } from "../../../../packages/media-client/test/fixture";
import { SessionProvider, useSession } from "./SessionProvider";
import { RequireAdminSession } from "./RequireAdminSession";
import { currentSession, endSession, readSession, saveSession, STAFF_SESSION_KEY } from "./session-storage";

vi.mock("@/components/ui/LinkButton", () => ({ LinkButton: "a" }));
vi.mock("@/components/ui/primitives", () => ({ Card: "section", Button: "button" }));
vi.mock("@/lib/api", async (original) => ({
  ...await original<typeof import("@/lib/api")>(),
  authMe: vi.fn(), getReviewAccess: vi.fn(), refreshStaff: vi.fn(), logoutStaff: vi.fn()
}));

const staffA: AuthenticatedUser = {
  userId: "a", publicUserId: "reviewer-a", userType: "both", roles: ["admin"], tokenSubject: "a"
};
const staffB = { ...staffA, userId: "b", publicUserId: "reviewer-b", tokenSubject: "b" };
const loginA: AuthSessionResponse = {
  ...staffA, username: staffA.publicUserId, tokenType: "Bearer", accessToken: "token-a", refreshToken: "refresh-a", expiresIn: 600
};
const loginB = { ...loginA, ...staffB, username: staffB.publicUserId, accessToken: "token-b", refreshToken: "refresh-b" };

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
    vi.mocked(getReviewAccess).mockResolvedValue({ safety: false, safetyLead: false, badge: false, moderation: true, verification: true, assignment: false });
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

  it("TC-ADM-003-A rechecks duties on focus, clears a changed workspace and blocks a failed validation", async () => {
    await mountReview();
    expect(getReviewAccess).toHaveBeenCalledExactlyOnceWith(loginA.accessToken);
    const restricted = { safety: false, safetyLead: false, badge: false, moderation: false, verification: false, assignment: true };
    vi.mocked(getReviewAccess).mockResolvedValueOnce(restricted);
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    expect(session.reviewAccess).toEqual(restricted);
    expect(host.textContent).not.toContain("private draft");
    vi.mocked(getReviewAccess).mockRejectedValueOnce(new TypeError("private-marker"));
    await act(async () => { await session.refreshUser(); });
    expect(session.reviewAccess).toBeNull();
    expect(session.hasAdminAccess).toBe(false);
    expect(host.textContent).not.toMatch(/private-marker|reviewer-a/);
    expect(host.textContent).toContain("Retry access check");
    expect(getReviewAccess).toHaveBeenCalledTimes(3);
  });

  it("TC-ADM-003-A rejects a late review grant after sign-out", async () => {
    await mountReview();
    const pending = deferred<Awaited<ReturnType<typeof getReviewAccess>>>();
    vi.mocked(getReviewAccess).mockReturnValueOnce(pending.promise);
    await act(async () => { void session.refreshUser(); });
    expect(getReviewAccess).toHaveBeenCalledTimes(2);
    act(() => session.signOut());
    await act(async () => { pending.resolve({ safety: false, safetyLead: false, badge: false, moderation: true, verification: true, assignment: true }); });
    expect(session.reviewAccess).toBeNull();
    expect(session.hasAdminAccess).toBe(false);
    expect(host.textContent).toContain("Sign in required");
    expect(readSession()).toBeNull();
  });

  it("TC-ADM-003-A drops stale workspace actions when just badge authority is withdrawn", async () => {
    vi.mocked(getReviewAccess).mockResolvedValueOnce({ moderation: true, verification: true, assignment: false, badge: true, safety: false, safetyLead: false });
    await mountReview();
    expect(session.reviewAccess?.badge).toBe(true);
    await act(async () => { await session.refreshUser(); });
    expect(session.reviewAccess?.badge).toBe(false);
    expect(session.hasAdminAccess).toBe(true);
    expect(host.textContent).not.toContain("private draft");
  });

  it.each([401, 403])("TC-SES-002-B handles a dashboard request started on first access (status %i)", async status => {
    const rejected = vi.fn();
    function Dashboard() {
      const { accessToken } = useSession();
      useEffect(() => {
        if (accessToken) void listModerationQueue(accessToken).catch(rejected);
      }, [accessToken]);
      return <div>Private queue</div>;
    }
    saveSession(loginA);
    vi.mocked(authMe).mockResolvedValue(staffA);
    vi.stubGlobal("fetch", vi.fn(async () => rpcResponse([], status === 401 ? "16" : "7")));
    await act(async () => {
      root.render(<SessionProvider><RequireAdminSession><Dashboard /></RequireAdminSession></SessionProvider>);
    });
    expect(rejected).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ statusCode: status }));
    expect(host.textContent).not.toContain("Private queue");
    expect(host.textContent).toContain(status === 401 ? "Sign in required" : "Retry access check");
    expect(logoutStaff).toHaveBeenCalledTimes(status === 401 ? 1 : 0);
  });

  it("TC-LNG-004-E keeps a verified review open but preserves sign-out on an unreadable retry", async () => {
    await mountReview();
    const signOut = staff.signOut;
    try {
      Object.assign(staff, { signOut: "private-marker" });
      await act(async () => { await session.refreshUser(); });
      expect(host.textContent).toContain("private draft");
      vi.mocked(authMe).mockRejectedValueOnce(new TypeError("private-marker"));
      await act(async () => { await session.refreshUser(); });
      expect(host.textContent).toContain(staffRecovery.title);
      expect(host.textContent).not.toMatch(/private-marker|private draft|reviewer-a/);
      expect(host.querySelector("a")).toBeNull();
      const button = [...host.querySelectorAll("button")].find(item => item.textContent === staffRecovery.signOut);
      expect(button).toBeDefined();
      act(() => button!.click());
      expect(readSession()).toBeNull();
      expect(logoutStaff).toHaveBeenCalledExactlyOnceWith(loginA.refreshToken);
      expect(host.textContent).not.toContain(staffRecovery.signOut);
    } finally {
      Object.assign(staff, { signOut });
    }
  });

  it.each([
    { name: "tools", messages: staffTools, change: { approve: "private-marker" } },
    { name: "dashboard", messages: staffDashboard, change: { instructions: "" } },
    { name: "audit", messages: staffAudit, change: { search: undefined } },
    { name: "uploads", messages: staffModeration, change: { queueCount: () => "private-marker" } },
    { name: "verification", messages: staffVerification, change: { approveEffect: "private-marker" } },
  ])("TC-LNG-004-C refuses to open the staff workspace with altered $name wording but allows sign-out", async ({ messages, change }) => {
    const original = { ...messages };
    try {
      Object.assign(messages, change);
      saveSession(loginA);
      vi.mocked(authMe).mockResolvedValue(staffA);
      await act(async () => root.render(<SessionProvider><Screen /></SessionProvider>));
      expect(host.textContent).toContain(staffToolsRecovery.title);
      expect(host.querySelector('[role="alert"]')?.textContent).toBe(staffToolsRecovery.details);
      expect(host.textContent).not.toMatch(/private-marker|reviewer-a|Open preview|Decide/);
      const buttons = [...host.querySelectorAll("button")];
      expect(buttons.map(item => item.textContent)).toEqual([staffToolsRecovery.reload, staffToolsRecovery.signOut]);
      act(() => buttons[1].click());
      expect(readSession()).toBeNull();
      expect(logoutStaff).toHaveBeenCalledExactlyOnceWith(loginA.refreshToken);
    } finally {
      Object.assign(messages, original);
    }
  });

  it.each(["click", "submit"])("TC-LNG-004-C blocks a %s after a formatter changes and discards the draft", async action => {
    const submit = vi.fn();
    const { visible } = staffTools;
    saveSession(loginA);
    vi.mocked(authMe).mockResolvedValue(staffA);
    const screen = () => <SessionProvider><RequireAdminSession>
      <div><Review /><form onSubmit={submit} /></div>
    </RequireAdminSession></SessionProvider>;
    await act(async () => root.render(screen()));
    act(() => host.querySelector("button")!.click());
    expect(host.textContent).toContain("private draft");
    try {
      Object.assign(staffTools, { visible: () => "private-marker" });
      act(() => {
        if (action === "click") host.querySelectorAll("button")[1].click();
        else host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      });
      expect(submit).not.toHaveBeenCalled();
      expect(decision).not.toHaveBeenCalled();
      expect(host.textContent).not.toMatch(/private draft|reviewer-a|private-marker/);
      expect(host.textContent).toContain(staffToolsRecovery.title);
    } finally {
      Object.assign(staffTools, { visible });
    }
    // Restoring a module in place cannot revive a confirmation or a draft.
    await act(async () => root.render(screen()));
    expect(host.textContent).toContain(staffToolsRecovery.reload);
    expect(host.textContent).not.toMatch(/private draft|reviewer-a/);
    expect(logoutStaff).not.toHaveBeenCalled();
  });

  it("TC-SES-002-B explains staff role withdrawal during renewal without exposing private details", async () => {
    await mountReview();
    saveSession({ ...loginA, expiresIn: 1 }, session.loginId!);
    vi.mocked(refreshStaff).mockRejectedValueOnce(new ApiRequestError("private assignment", 403, "STAFF_ACCESS_UNAVAILABLE"));
    await act(async () => { await session.refreshUser(); });
    expect(readSession()).toBeNull();
    expect(host.textContent).not.toMatch(/private draft|private assignment|reviewer-a/);
    expect(host.textContent).toContain("Contact your administrator to check your staff access.");
    expect(logoutStaff).toHaveBeenCalledExactlyOnceWith("refresh-a");
  });

  it.each([true, false])("TC-SES-002-B hides an open review on denial until access is checked (revoked = %s)", async revoked => {
    await mountReview();
    const pending = deferred<AuthenticatedUser>();
    vi.mocked(authMe).mockReturnValueOnce(pending.promise);
    await act(async () => { void session.refreshUser(); });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(null, { status: 403 })));
    await act(async () => {
      await expect(listVerifications({}, loginA.accessToken)).rejects.toMatchObject({ statusCode: 403 });
    });
    await act(async () => { pending.resolve(staffA); });
    expect(host.textContent).not.toMatch(/private draft|reviewer-a/);
    expect(host.textContent).toContain("Staff access unavailable");
    expect(logoutStaff).not.toHaveBeenCalled();
    if (revoked) vi.mocked(authMe).mockRejectedValueOnce(new ApiRequestError("Denied", 403));
    const retry = [...host.querySelectorAll("button")].find(button => button.textContent === "Retry access check")!;
    await act(async () => { retry.click(); });
    expect(host.textContent).not.toContain("private draft");
    if (revoked) {
      expect(readSession()).toBeNull();
      expect(host.textContent).toContain("Sign in required");
      expect(logoutStaff).toHaveBeenCalledExactlyOnceWith("refresh-a");
    } else {
      expect(host.textContent).toContain("reviewer-a");
      expect(logoutStaff).not.toHaveBeenCalled();
    }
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
    await act(async () => { void session.applyAuthSession(async () => loginB); });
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

  it("TC-ADM-002-A ignores a late MFA result and a prior logout after another operator signs in", async () => {
    await mountReview();
    const pending = deferred<AuthSessionResponse>();
    const staleLogout = session.signOut;
    vi.mocked(authMe).mockResolvedValue(staffB);
    await act(async () => {
      void session.applyAuthSession(() => pending.promise);
      await session.applyAuthSession(async () => loginB);
    });
    const replacement = readSession();
    await act(async () => {
      staleLogout();
      pending.resolve({ ...loginA, refreshToken: "obsolete" });
    });
    expect(readSession()).toEqual(replacement);
    expect(host.textContent).toContain("reviewer-b");
    expect(host.textContent).not.toContain("private draft");
    expect(logoutStaff).toHaveBeenCalledExactlyOnceWith("obsolete");
  });

  it("TC-ADM-002-A preserves the verified session if the replacement fails its identity check", async () => {
    await mountReview();
    const original = readSession();
    const pending = deferred<AuthenticatedUser>();
    vi.mocked(authMe).mockReturnValueOnce(pending.promise);
    await act(async () => { void session.applyAuthSession(async () => loginB); });
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    expect(host.textContent).toBe(staff.checking);
    expect(readSession()).toEqual(original);
    expect(session.accessToken).toBeNull();
    await act(async () => { pending.reject(new ApiRequestError("private-marker", 403)); });
    expect(readSession()).toEqual(original);
    expect(host.textContent).toContain(staffA.publicUserId);
    expect(host.textContent).not.toMatch(/private draft|private-marker|reviewer-b/);
    expect(logoutStaff).toHaveBeenCalledExactlyOnceWith(loginB.refreshToken);
  });

  it("TC-ADM-002-A cannot replace a newer operator with a stale positive identity check", async () => {
    await mountReview();
    const pending = deferred<AuthenticatedUser>();
    vi.mocked(authMe).mockReturnValueOnce(pending.promise);
    await act(async () => { void session.applyAuthSession(async () => loginB); });
    await act(async () => {
      await session.applyAuthSession(async () => ({ ...loginA, accessToken: "fresh", refreshToken: "fresh-refresh" }));
    });
    const winner = readSession();
    expect(winner?.accessToken).toBe("fresh");
    await act(async () => { pending.resolve(staffB); });
    expect(readSession()).toEqual(winner);
    expect(host.textContent).toContain(staffA.publicUserId);
    expect(host.textContent).not.toContain(staffB.publicUserId);
    expect(logoutStaff).toHaveBeenCalledExactlyOnceWith(loginB.refreshToken);
  });

  it("TC-ADM-002-A cancels outstanding MFA even if there was no session before sign-out", async () => {
    await act(async () => { root.render(<SessionProvider><Screen /></SessionProvider>); });
    const pending = deferred<AuthSessionResponse>();
    await act(async () => {
      void session.applyAuthSession(() => pending.promise);
      session.signOut();
      pending.resolve(loginA);
    });
    expect(readSession()).toBeNull();
    expect(host.textContent).toContain("Sign in required");
    expect(authMe).not.toHaveBeenCalled();
    expect(logoutStaff).toHaveBeenCalledExactlyOnceWith("refresh-a");
  });

  it("TC-ADM-002-A revokes credentials arriving after the staff sign-in page closes", async () => {
    await act(async () => { root.render(<SessionProvider><Screen /></SessionProvider>); });
    const abandoned = deferred<AuthSessionResponse>();
    const page = new AbortController();
    await act(async () => {
      const submitted = session.applyAuthSession(() => abandoned.promise, page.signal);
      page.abort();
      abandoned.resolve(loginA);
      await expect(submitted).resolves.toBe(false);
    });
    expect(readSession()).toBeNull();
    expect(authMe).not.toHaveBeenCalled();
    expect(logoutStaff).toHaveBeenCalledExactlyOnceWith("refresh-a");
  });

  it("TC-ADM-002-A signs out the operator and retires a replacement while its access check is pending", async () => {
    await mountReview();
    const identity = deferred<AuthenticatedUser>();
    vi.mocked(authMe).mockReturnValueOnce(identity.promise);
    await act(async () => { void session.applyAuthSession(async () => loginB); });
    expect(host.textContent).toContain("Checking staff access");
    expect(host.textContent).not.toMatch(/private draft|reviewer-a|reviewer-b/);
    expect(readSession()?.accessToken).toBe(loginA.accessToken);
    act(session.signOut);
    expect(readSession()).toBeNull();
    await act(async () => { identity.resolve(staffB); });
    expect(host.textContent).toContain("Sign in required");
    expect(logoutStaff).toHaveBeenCalledTimes(2);
    expect(logoutStaff).toHaveBeenNthCalledWith(1, "refresh-a");
    expect(logoutStaff).toHaveBeenNthCalledWith(2, "refresh-b");
  });

  it("TC-SES-007-A ignores a delayed denial even if a fresh MFA sign-in returns the same token", async () => {
    await mountReview();
    const denied = staffExpiry.capture(loginA.accessToken);
    const initial = session.loginId;
    await act(async () => { await session.applyAuthSession(async () => loginA); });
    act(denied);
    expect(session.loginId).not.toBe(initial);
    expect(readSession()?.loginId).toBe(session.loginId);
    expect(host.textContent).toContain("reviewer-a");
    expect(host.textContent).not.toContain("private draft");
    expect(logoutStaff).not.toHaveBeenCalled();
  });

  it("TC-ADM-002-A discards the one pending rotation after offline logout and another sign-in", async () => {
    await mountReview();
    const pending = deferred<AuthSessionResponse>();
    vi.mocked(refreshStaff).mockReturnValueOnce(pending.promise);
    vi.mocked(logoutStaff).mockRejectedValue(new TypeError("Offline"));
    saveSession({ ...loginA, expiresIn: 1 }, session.loginId!);
    await act(async () => {
      void session.refreshUser();
      void session.refreshUser();
      void session.refreshUser();
    });
    expect(refreshStaff).toHaveBeenCalledExactlyOnceWith("refresh-a");
    act(session.signOut);
    expect(readSession()).toBeNull();
    expect(host.textContent).not.toContain("private draft");
    vi.mocked(authMe).mockResolvedValue(staffB);
    await act(async () => { await session.applyAuthSession(async () => loginB); });
    await act(async () => { pending.resolve({ ...loginA, refreshToken: "rotation-a" }); });
    expect(logoutStaff).toHaveBeenCalledTimes(2);
    expect(logoutStaff).toHaveBeenNthCalledWith(1, "refresh-a");
    expect(logoutStaff).toHaveBeenNthCalledWith(2, "rotation-a");
    expect(readSession()?.refreshToken).toBe("refresh-b");
    expect(host.textContent).toContain("reviewer-b");
  });

  it("TC-ADM-002-A does not clear a replacement login after a lost renewal reply", async () => {
    await mountReview();
    const pending = deferred<AuthSessionResponse>();
    vi.mocked(refreshStaff).mockReturnValueOnce(pending.promise);
    saveSession({ ...loginA, expiresIn: 1 }, session.loginId!);
    await act(async () => { void session.refreshUser(); });
    vi.mocked(authMe).mockResolvedValue(staffB);
    await act(async () => { await session.applyAuthSession(async () => loginB); });
    await act(async () => { pending.reject(new ApiRequestError("Lost response", 503, "REFRESH_UNCONFIRMED")); });
    expect(host.textContent).toContain("reviewer-b");
    expect(readSession()?.refreshToken).toBe("refresh-b");
    expect(logoutStaff).not.toHaveBeenCalled();
  });

  it("TC-ADM-002-A clears drafts and requires sign-in after an unconfirmed renewal, even on focus", async () => {
    await mountReview();
    saveSession({ ...loginA, expiresIn: 1 }, session.loginId!);
    vi.mocked(refreshStaff).mockRejectedValueOnce(new ApiRequestError("Unconfirmed", 503, "REFRESH_UNCONFIRMED"));
    await act(async () => { await session.refreshUser(); });
    expect(host.textContent).toContain(identity.unconfirmed);
    expect(host.textContent).not.toContain("private draft");
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    expect(host.textContent).toContain("Sign in required");
    expect(readSession()).toBeNull();
    expect(refreshStaff).toHaveBeenCalledExactlyOnceWith("refresh-a");
    expect(logoutStaff).toHaveBeenCalledExactlyOnceWith("refresh-a");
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

  it.each([
    [new ApiRequestError("private-marker", 401), identity.expired],
    [new TypeError("private-marker"), identity.renewalError],
    [new ApiRequestError("private-marker", 503, "STAFF_ACCESS_UNAVAILABLE"), identity.renewalError]
  ] as const)("TC-ADM-002-A distinguishes expired and failed renewals (%s)", async (error, expected) => {
    await mountReview();
    saveSession({ ...loginA, expiresIn: 1 }, session.loginId!);
    vi.mocked(refreshStaff).mockRejectedValueOnce(error);
    await act(async () => { await session.refreshUser(); });
    expect(host.textContent).toContain(expected);
    expect(host.textContent).not.toMatch(/private-marker|private draft|reviewer-a/);
    expect(readSession()).toBeNull();
    expect(logoutStaff).toHaveBeenCalledExactlyOnceWith(loginA.refreshToken);
  });

  it("TC-ADM-002-A hides the review during an outage and requires a fresh check to recover", async () => {
    await mountReview();
    vi.mocked(authMe).mockRejectedValueOnce(new ApiRequestError("Unavailable", 503));
    await act(async () => { await session.refreshUser(); });
    expect(host.textContent).toContain("Staff access unavailable");
    expect(host.textContent).toContain("Retry access check");
    expect(host.textContent).toContain(staff.tryLater);
    expect(host.textContent).not.toContain("private draft");
    expect(readSession()?.accessToken).toBe(loginA.accessToken);
    await act(async () => { host.querySelector("button")!.click(); });
    expect(host.textContent).toContain("reviewer-a");
    expect(host.textContent).not.toContain("private draft");
    vi.mocked(authMe).mockRejectedValueOnce(new ApiRequestError("Denied", 403));
    await act(async () => { await session.refreshUser(); });
    expect(readSession()).toBeNull();
    expect(host.textContent).toContain("Sign in required");
    expect(host.textContent).toContain(staff.verifyFailed);
  });

  it("TC-ADM-002-A lets a staffer sign out during an outage without trusting the network", async () => {
    await mountReview();
    const pending = deferred<AuthenticatedUser>();
    vi.mocked(authMe).mockRejectedValueOnce(new TypeError("Offline")).mockReturnValueOnce(pending.promise);
    vi.mocked(logoutStaff).mockRejectedValueOnce(new TypeError("Offline"));
    await act(async () => { await session.refreshUser(); });
    expect(host.textContent).toContain("Staff access unavailable");
    expect(host.textContent).not.toMatch(/private draft|reviewer-a/);
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    const signOut = [...host.querySelectorAll("button")].find(button => button.textContent === "Sign out")!;
    act(() => signOut.click());
    expect(readSession()).toBeNull();
    expect(logoutStaff).toHaveBeenCalledExactlyOnceWith("refresh-a");
    await act(async () => {
      pending.resolve(staffA);
      window.dispatchEvent(new Event("focus"));
    });
    expect(host.textContent).toContain("Sign in required");
    expect(host.textContent).not.toMatch(/Sign out|Retry access check|private draft|reviewer-a/);
    expect(authMe).toHaveBeenCalledTimes(3);
  });
});
