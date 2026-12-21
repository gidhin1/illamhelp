// @vitest-environment jsdom
import { useState } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { CONFIRMED_LOGIN_HEADER, WEB_SESSION_MARKER } from "@/lib/member-session";
import type { AuthSessionResponse } from "@/lib/api";
import { SessionProvider, useSession } from "./SessionProvider";
import {
  clearAccessToken, clearRefreshToken, readAccessToken, readRefreshToken,
  SESSION_CHANGE, SESSION_RENEWED, writeAccessToken, writeRefreshToken
} from "./session-storage";

vi.mock("next/navigation", () => ({ usePathname: () => "/profile" }));
vi.mock("@/lib/analytics", () => ({ resetAnalytics: vi.fn() }));

const first = "a".repeat(43);
const second = "b".repeat(43);
const member = (userId: string) => Response.json({ userId, publicUserId: userId, roles: [] });

function delayedResponse() {
  let resolve!: (value: Response) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<Response>((ok, fail) => { resolve = ok; reject = fail; });
  return { promise, resolve, reject };
}

function Screen() {
  const { user, loading, signOut, error } = useSession();
  const [draft, setDraft] = useState("");
  if (loading) return <p>Checking</p>;
  if (!user) return <><p>Visitor</p><p>{error}</p></>;
  return <>
    <p>{user.publicUserId}</p>
    <input aria-label="Draft" value={draft} onChange={e => setDraft(e.target.value)} />
    <button onClick={signOut}>Sign out</button>
  </>;
}

function renderAccount() {
  render(<SessionProvider><Screen /></SessionProvider>);
}

function changeSignal(key = SESSION_CHANGE) {
  act(() => { window.dispatchEvent(new StorageEvent("storage", { key })); });
}

function enterDraft() {
  fireEvent.change(screen.getByLabelText("Draft"), { target: { value: "private" } });
}

function hosted(marker: string) {
  document.cookie = WEB_SESSION_MARKER + "=" + marker + "; path=/";
}

afterEach(() => {
  cleanup();
  localStorage.clear();
  clearAccessToken();
  clearRefreshToken();
  document.cookie = WEB_SESSION_MARKER + "=; Max-Age=0; path=/";
  vi.unstubAllGlobals();
});

it("TC-SES-005-B removes the old view before checking a new login and ignores a superseded response", async () => {
  const delayed = delayedResponse();
  const next = delayedResponse();
  hosted(first);
  const fetcher = vi.fn().mockResolvedValueOnce(member("First"))
    .mockReturnValueOnce(delayed.promise).mockReturnValueOnce(next.promise);
  vi.stubGlobal("fetch", fetcher);
  renderAccount();
  await screen.findByText("First");
  enterDraft();
  changeSignal();
  hosted(second);
  changeSignal();
  expect(screen.queryByText("First")).toBeNull();
  expect(screen.queryByDisplayValue("private")).toBeNull();
  await act(async () => delayed.resolve(member("First")));
  expect(screen.queryByText("Checking")).not.toBeNull();
  await act(async () => next.resolve(member("Second")));
  await screen.findByText("Second");
  expect((screen.getByLabelText("Draft") as HTMLInputElement).value).toBe("");
  expect(fetcher.mock.calls.map(([, options]) => options.headers[CONFIRMED_LOGIN_HEADER]))
    .toEqual([first, first, second]);
});

it("TC-SES-005-B clears a cached document before restoration and verifies the current account", async () => {
  hosted(first);
  vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(member("First")).mockResolvedValueOnce(member("Second")));
  renderAccount();
  await screen.findByText("First");
  enterDraft();
  act(() => { window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true })); });
  expect(screen.queryByText("First")).toBeNull();
  expect(screen.queryByDisplayValue("private")).toBeNull();
  hosted(second);
  act(() => { window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })); });
  await screen.findByText("Second");
  expect((screen.getByLabelText("Draft") as HTMLInputElement).value).toBe("");
});

it("TC-SES-005-B clears a visitor draft and rejects an earlier sign-in that completes after a different login", async () => {
  const delayed = delayedResponse();
  const signedIn = vi.fn();
  function Entry() {
    const { user, loading, applyAuthSession } = useSession();
    const [name, setName] = useState("");
    if (loading) return <p>Checking</p>;
    return <>
      <p>{user?.userId ?? "Visitor"}</p>
      <input aria-label="Draft" value={name} onChange={e => setName(e.target.value)} />
      <button onClick={() => void applyAuthSession(async () =>
        (await delayed.promise).json() as Promise<AuthSessionResponse>).then(signedIn)}>Continue</button>
    </>;
  }
  const fetcher = vi.fn().mockResolvedValueOnce(member("Second"))
    .mockResolvedValueOnce(Response.json({ success: true }));
  vi.stubGlobal("fetch", fetcher);
  render(<SessionProvider><Entry /></SessionProvider>);
  await screen.findByText("Visitor");
  enterDraft();
  fireEvent.click(screen.getByText("Continue"));
  hosted(second);
  changeSignal();
  await screen.findByText("Second");
  expect(screen.queryByDisplayValue("private")).toBeNull();
  await act(async () => delayed.resolve(Response.json({ accessToken: "late", refreshToken: "old" })));
  expect(signedIn).toHaveBeenCalledExactlyOnceWith(false);
  expect(screen.queryByText("Second")).not.toBeNull();
  expect(document.cookie).toContain(second);
  expect(readAccessToken()).toBeNull();
  expect(fetcher.mock.calls[1][0]).toMatch(/\/auth\/logout$/);
});

it("TC-SES-007-A a late logout failure cannot sign out the new login or restore a private draft", async () => {
  const pending = delayedResponse();
  hosted(first);
  const fetcher = vi.fn().mockResolvedValueOnce(member("First")).mockReturnValueOnce(pending.promise)
    .mockResolvedValueOnce(member("Second"));
  vi.stubGlobal("fetch", fetcher);
  renderAccount();
  await screen.findByText("First");
  enterDraft();
  fireEvent.click(screen.getByText("Sign out"));
  expect(screen.queryByText("Visitor")).not.toBeNull();
  expect(document.cookie).not.toContain(first);
  expect(fetcher.mock.calls[1][1].headers[CONFIRMED_LOGIN_HEADER]).toBe(first);
  hosted(second);
  changeSignal();
  await screen.findByText("Second");
  await act(async () => pending.reject(new Error("offline")));
  expect(document.cookie).toContain(second);
  expect(screen.queryByText("Second")).not.toBeNull();
  expect(screen.queryByDisplayValue("private")).toBeNull();
});

it("TC-SES-007-A preserves drafts through renewal but clears them on a new login by the same member", async () => {
  localStorage.setItem(SESSION_CHANGE, "initial");
  writeAccessToken(directToken("first"));
  vi.stubGlobal("fetch", vi.fn(async () => member("First")));
  renderAccount();
  await screen.findByText("First");
  enterDraft();
  writeAccessToken(directToken("first", "First", "issuer", 2));
  await act(async () => { window.dispatchEvent(new StorageEvent("storage", { key: SESSION_RENEWED })); });
  expect(screen.queryByDisplayValue("private")).not.toBeNull();
  // Another tab can see a new cookie before it receives the sign-in signal.
  writeAccessToken(directToken("replacement"));
  changeSignal(SESSION_RENEWED);
  await screen.findByText("First");
  expect(screen.queryByDisplayValue("private")).toBeNull();
});

function directToken(sid: string, sub = "First", iss = "issuer", sequence = 1) {
  return `header.${btoa(JSON.stringify({ iss, sub, sid, sequence })).replace(/=+$/, "")}.signature`;
}

it("TC-SES-007-A signs out the rotated login before the other tab's identity check finishes", async () => {
  localStorage.setItem(SESSION_CHANGE, "original");
  writeAccessToken(directToken("session"));
  writeRefreshToken("original");
  const pending = delayedResponse();
  const fetcher = vi.fn().mockResolvedValueOnce(member("First")).mockReturnValueOnce(pending.promise)
    .mockResolvedValueOnce(Response.json({ success: true }));
  vi.stubGlobal("fetch", fetcher);
  renderAccount();
  await screen.findByText("First");
  writeAccessToken(directToken("session", "First", "issuer", 2));
  writeRefreshToken("rotated");
  changeSignal(SESSION_RENEWED);
  fireEvent.click(screen.getByText("Sign out"));
  expect(readAccessToken()).toBeNull();
  expect(readRefreshToken()).toBeNull();
  expect(fetcher.mock.calls[2][0]).toMatch(/\/auth\/logout$/);
  expect(JSON.parse(fetcher.mock.calls[2][1].body)).toEqual({ refreshToken: "rotated" });
  await act(async () => pending.resolve(member("First")));
  expect(screen.queryByText("Visitor")).not.toBeNull();
});

it.each([
  ["new sign-in by the same member", directToken("different")],
  ["different member", directToken("session", "Second")],
  ["different issuer", directToken("session", "First", "other")],
  ["missing session ID", directToken("")],
  ["malformed token", "invalid"]
])("TC-SES-007-A a stale sign-out cannot end a replacement login (%s)", async (_, replacement) => {
  localStorage.setItem(SESSION_CHANGE, "original");
  writeAccessToken(directToken("session"));
  const fetcher = vi.fn().mockResolvedValueOnce(member("First")).mockResolvedValueOnce(member("First"));
  vi.stubGlobal("fetch", fetcher);
  renderAccount();
  await screen.findByText("First");
  // The replacement cookie can be visible before the storage signal arrives.
  writeAccessToken(replacement);
  writeRefreshToken("replacement");
  await act(async () => { fireEvent.click(screen.getByText("Sign out")); });
  expect(readAccessToken()).toBe(replacement);
  expect(readRefreshToken()).toBe("replacement");
  expect(fetcher.mock.calls[1][0]).toMatch(/\/auth\/me$/);
});

it("TC-SES-007-A a delayed deletion callback cannot end a new sign-in by the same member", async () => {
  const original = directToken("session");
  const replacement = directToken("replacement");
  function Receipt() {
    const { user, finishAccountDeletion } = useSession();
    return user ? <button onClick={() => finishAccountDeletion(original)}>Confirm receipt</button> : null;
  }
  localStorage.setItem(SESSION_CHANGE, "original");
  writeAccessToken(original);
  vi.stubGlobal("fetch", vi.fn(async () => member("First")));
  render(<SessionProvider><Receipt /></SessionProvider>);
  const receipt = await screen.findByText("Confirm receipt");
  writeAccessToken(replacement);
  writeRefreshToken("replacement");
  await act(async () => { fireEvent.click(receipt); });
  expect(readAccessToken()).toBe(replacement);
  expect(readRefreshToken()).toBe("replacement");
});

it.each([400, 401, 403, 429, 503])("TC-SES-007-A handles renewal status %i without confusing refusal and outage", async status => {
  writeAccessToken("expired");
  writeRefreshToken("refresh");
  const fetcher = vi.fn()
    .mockResolvedValueOnce(new Response(null, { status: 401 }))
    .mockResolvedValueOnce(Response.json({ code: status === 503 ? "SERVICE_BUSY" : status === 429 ? "RATE_LIMITED" : undefined }, { status }));
  vi.stubGlobal("fetch", fetcher);
  renderAccount();
  await screen.findByText("Visitor");
  expect(fetcher).toHaveBeenCalledTimes(2);
  const temporary = status === 503 || status === 429;
  expect(readAccessToken()).toBe(temporary ? "expired" : null);
  expect(readRefreshToken()).toBe(temporary ? "refresh" : null);
  if (temporary) {
    fetcher.mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockResolvedValueOnce(Response.json({ accessToken: "renewed", refreshToken: "rotated" }))
      .mockResolvedValueOnce(member("First"));
    act(() => { window.dispatchEvent(new Event("focus")); });
    await screen.findByText("First");
    expect(readAccessToken()).toBe("renewed");
  }
});

it("TC-SES-007-A a late denial cannot clear the replacement login", async () => {
  writeAccessToken("expired");
  writeRefreshToken("refresh");
  const pending = delayedResponse();
  const fetcher = vi.fn().mockResolvedValueOnce(new Response(null, { status: 401 }))
    .mockReturnValueOnce(pending.promise).mockResolvedValueOnce(member("Second"));
  vi.stubGlobal("fetch", fetcher);
  renderAccount();
  await vi.waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2));
  writeAccessToken("new");
  writeRefreshToken("replacement");
  changeSignal();
  await screen.findByText("Second");
  await act(async () => pending.resolve(new Response(null, { status: 401 })));
  expect(readRefreshToken()).toBe("replacement");
  expect(screen.queryByText("Second")).not.toBeNull();
});

it("TC-SES-007-A refuses a renewal for a different member before writing the credentials", async () => {
  writeAccessToken("old");
  writeRefreshToken("refresh");
  const fetcher = vi.fn().mockResolvedValueOnce(member("First"))
    .mockResolvedValueOnce(new Response(null, { status: 401 }))
    .mockResolvedValueOnce(Response.json({ userId: "Second", accessToken: "wrong", refreshToken: "rotated" }))
    .mockResolvedValueOnce(Response.json({ success: true }));
  vi.stubGlobal("fetch", fetcher);
  renderAccount();
  await screen.findByText("First");
  enterDraft();
  changeSignal();
  await screen.findByText("Visitor");
  expect(screen.queryByDisplayValue("private")).toBeNull();
  expect(readAccessToken()).toBeNull();
  expect(readRefreshToken()).toBeNull();
  expect(fetcher.mock.calls[3][0]).toMatch(/\/auth\/logout$/);
});

it("TC-SES-006-A rechecks the winner of a competing renewal even without a storage event", async () => {
  writeAccessToken(directToken("first"));
  writeRefreshToken("original");
  const next = directToken("first", "First", "issuer", 2);
  const wait = delayedResponse();
  const fetcher = vi.fn().mockResolvedValueOnce(new Response(null, { status: 401 }))
    .mockReturnValueOnce(wait.promise).mockResolvedValueOnce(member("First"));
  vi.stubGlobal("fetch", fetcher);
  renderAccount();
  await vi.waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2));
  writeAccessToken(next);
  writeRefreshToken("sibling");
  await act(async () => wait.reject(new Error("lost reply")));
  await screen.findByText("First");
  expect(fetcher).toHaveBeenCalledTimes(3);
  expect(fetcher.mock.calls[2][0]).toMatch(/\/auth\/me$/);
  expect(fetcher.mock.calls[2][1].headers.get("Authorization")).toBe("Bearer " + next);
  expect(readRefreshToken()).toBe("sibling");
});

it.each(["lost reply", "unconfirmed grant", "empty grant", "unknown outage"])(
  "TC-SES-007-A requires a fresh sign-in before a queued tab can replay an uncertain renewal (%s)", async failure => {
    writeAccessToken("expired");
    writeRefreshToken("refresh");
    const fetcher = vi.fn().mockResolvedValueOnce(new Response(null, { status: 401 }));
    if (failure === "lost reply") fetcher.mockRejectedValueOnce(new Error("offline"));
    else if (failure === "empty grant") fetcher.mockResolvedValueOnce(Response.json({}));
    else if (failure === "unknown outage") fetcher.mockResolvedValueOnce(new Response(null, { status: 503 }));
    else fetcher.mockResolvedValueOnce(Response.json({ code: "REFRESH_UNCONFIRMED" }, { status: 503 }));
    let tokenAtRelease: string | null = "not released";
    vi.stubGlobal("navigator", { locks: { request: async (_name: string, renew: () => Promise<unknown>) => {
      try { return await renew(); } finally { tokenAtRelease = readRefreshToken(); }
    } } });
    vi.stubGlobal("fetch", fetcher);
    renderAccount();
    await screen.findByText("Visitor");
    expect(tokenAtRelease).toBeNull();
    expect(readAccessToken()).toBeNull();
    expect(readRefreshToken()).toBeNull();
    expect(screen.queryByText(/Sign in again/)).not.toBeNull();
    act(() => { window.dispatchEvent(new Event("focus")); });
    changeSignal(SESSION_RENEWED);
    expect(fetcher).toHaveBeenCalledTimes(2);
  }
);

it("TC-SES-007-A logout during renewal cannot restore the session or its draft", async () => {
  writeAccessToken("first");
  writeRefreshToken("original");
  const pending = delayedResponse();
  const fetcher = vi.fn().mockResolvedValueOnce(member("First"))
    .mockResolvedValueOnce(new Response(null, { status: 401 })).mockReturnValueOnce(pending.promise)
    .mockResolvedValueOnce(Response.json({ success: true })).mockResolvedValueOnce(Response.json({ success: true }));
  vi.stubGlobal("fetch", fetcher);
  renderAccount();
  await screen.findByText("First");
  enterDraft();
  changeSignal();
  await vi.waitFor(() => expect(fetcher).toHaveBeenCalledTimes(3));
  fireEvent.click(screen.getByText("Sign out"));
  await act(async () => pending.resolve(Response.json({ userId: "First", accessToken: "new", refreshToken: "rotated" })));
  expect(fetcher.mock.calls.slice(3).map(([url, init]) => [url.endsWith("/auth/logout"), JSON.parse(init.body).refreshToken]))
    .toEqual([[true, "original"], [true, "rotated"]]);
  expect(screen.queryByText("Visitor")).not.toBeNull();
  expect(screen.queryByDisplayValue("private")).toBeNull();
  expect(readAccessToken()).toBeNull();
  expect(readRefreshToken()).toBeNull();
});

it("TC-SES-007-A a changed login signal protects the latest refresh cookie before a storage event", async () => {
  localStorage.setItem(SESSION_CHANGE, "first");
  writeAccessToken("same");
  writeRefreshToken("old");
  const fetcher = vi.fn(async () => member("First"));
  vi.stubGlobal("fetch", fetcher);
  renderAccount();
  await screen.findByText("First");
  enterDraft();
  localStorage.setItem(SESSION_CHANGE, "second");
  writeRefreshToken("replacement");
  await act(async () => { fireEvent.click(screen.getByText("Sign out")); });
  await screen.findByText("First");
  expect(screen.queryByDisplayValue("private")).toBeNull();
  expect(readRefreshToken()).toBe("replacement");
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(fetcher).toHaveBeenLastCalledWith(expect.stringMatching(/\/auth\/me$/), expect.anything());
});

it("TC-SES-007-A a lost hosted logout acknowledgement explains local-only sign-out without restoring access", async () => {
  hosted(first);
  const fetcher = vi.fn().mockResolvedValueOnce(member("First"))
    .mockResolvedValueOnce(Response.json({ code: "LOGOUT_UNCONFIRMED" }, { status: 503 }));
  vi.stubGlobal("fetch", fetcher);
  renderAccount();
  await screen.findByText("First");
  enterDraft();
  fireEvent.click(screen.getByText("Sign out"));
  await screen.findByText(/signed out here/);
  expect(screen.queryByDisplayValue("private")).toBeNull();
  expect(document.cookie).not.toContain(first);
  act(() => { window.dispatchEvent(new Event("focus")); });
  expect(fetcher).toHaveBeenCalledTimes(2);
});
