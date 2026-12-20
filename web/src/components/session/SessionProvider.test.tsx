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
  const { user, loading, signOut } = useSession();
  const [draft, setDraft] = useState("");
  if (loading) return <p>Checking</p>;
  if (!user) return <p>Visitor</p>;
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
  writeAccessToken("one");
  vi.stubGlobal("fetch", vi.fn(async () => member("First")));
  renderAccount();
  await screen.findByText("First");
  enterDraft();
  writeAccessToken("renewed");
  await act(async () => { window.dispatchEvent(new StorageEvent("storage", { key: SESSION_RENEWED })); });
  expect(screen.queryByDisplayValue("private")).not.toBeNull();
  localStorage.setItem(SESSION_CHANGE, "replacement");
  writeAccessToken("new");
  changeSignal();
  await screen.findByText("First");
  expect(screen.queryByDisplayValue("private")).toBeNull();
});

it.each([400, 401, 403, 503])("TC-SES-007-A handles renewal status %i without confusing refusal and outage", async status => {
  writeAccessToken("expired");
  writeRefreshToken("refresh");
  const fetcher = vi.fn()
    .mockResolvedValueOnce(new Response(null, { status: 401 }))
    .mockResolvedValueOnce(new Response(null, { status }));
  vi.stubGlobal("fetch", fetcher);
  renderAccount();
  await screen.findByText("Visitor");
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(readAccessToken()).toBe(status === 503 ? "expired" : null);
  expect(readRefreshToken()).toBe(status === 503 ? "refresh" : null);
  if (status === 503) {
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
