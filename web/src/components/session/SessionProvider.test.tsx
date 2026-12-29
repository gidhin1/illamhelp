// @vitest-environment jsdom
import { useState } from "react";
import { act, cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { memberCommands } from "@illamhelp/shared-types";
import { identity as signInCopy } from "@illamhelp/shared-types/messages/identity";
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
const identity = (userId: string) => ({ userId, publicUserId: userId, tokenSubject: userId, roles: [], userType: "both" });
const member = (userId: string) => Response.json(identity(userId));
const direct = (userId: string): AuthSessionResponse => ({
  userId, publicUserId: userId, username: userId, roles: [], userType: "both",
  accessToken: userId + "-access", refreshToken: userId + "-refresh", expiresIn: 300, tokenType: "Bearer"
});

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
  vi.restoreAllMocks();
  memberCommands.clear();
  localStorage.clear();
  clearAccessToken();
  clearRefreshToken();
  document.cookie = WEB_SESSION_MARKER + "=; Max-Age=0; path=/";
  vi.unstubAllGlobals();
});

it("TC-IDN-007-A retires an unverified hosted login on restore without requesting another email", async () => {
  hosted(first);
  const send = vi.fn().mockResolvedValueOnce(Response.json({ code: "EMAIL_VERIFICATION_REQUIRED" }, { status: 403 }))
    .mockResolvedValueOnce(Response.json({ success: true }));
  vi.stubGlobal("fetch", send);
  renderAccount();
  await screen.findByText(signInCopy.verifyEmail);
  expect(screen.getByText("Visitor")).toBeDefined();
  expect(document.cookie).not.toContain(first);
  expect(send).toHaveBeenCalledTimes(2);
  expect(send.mock.calls[1][0]).toBe("/api/member/logout");
  expect(send.mock.calls[1][1].headers[CONFIRMED_LOGIN_HEADER]).toBe(first);
});

it("TC-LNG-004-E waits for the matching member before publishing a direct sign-in", async () => {
  const confirmation = delayedResponse();
  const fetcher = vi.fn().mockReturnValueOnce(confirmation.promise);
  vi.stubGlobal("fetch", fetcher);
  const bind = vi.spyOn(memberCommands, "bind");
  const { result } = renderHook(useSession, { wrapper: SessionProvider });
  const candidate = direct("First");
  const accepted = result.current.applyAuthSession(async () => candidate);
  await vi.waitFor(() => expect(fetcher).toHaveBeenCalledOnce());
  expect(fetcher.mock.calls[0][0]).toMatch(/\/auth\/me$/);
  expect(fetcher.mock.calls[0][1].headers.get("Authorization")).toBe("Bearer " + candidate.accessToken);
  expect(readAccessToken()).toBeNull();
  expect(readRefreshToken()).toBeNull();
  expect(result.current.user).toBeNull();
  expect(bind).not.toHaveBeenCalled();
  expect(localStorage.getItem(SESSION_CHANGE)).toBeNull();
  await act(async () => {
    confirmation.resolve(member("First"));
    expect(await accepted).toBe(true);
  });
  expect(fetcher).toHaveBeenCalledOnce();
  expect(result.current.user?.userId).toBe("First");
  expect(readAccessToken()).toBe(candidate.accessToken);
  expect(readRefreshToken()).toBe(candidate.refreshToken);
  expect(bind).toHaveBeenCalledExactlyOnceWith("First", expect.anything());
  expect(localStorage.getItem(SESSION_CHANGE)).toBeTruthy();
});

it.each([
  ["member mismatch", member("Other")],
  ["subject mismatch", Response.json({ ...identity("First"), tokenSubject: "Other" })],
  ["public ID mismatch", Response.json({ ...identity("First"), publicUserId: "Other" })],
  ["missing identity", Response.json({})],
  ["denial", new Response(null, { status: 401 })],
  ["outage", Response.json({ message: "private" }, { status: 503 })]
] as const)("TC-LNG-004-E refuses an unconfirmed sign-in without disturbing the existing login (%s)", async (_, response) => {
  hosted(first);
  localStorage.setItem(SESSION_CHANGE, "previous");
  const fetcher = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(async url =>
    url.endsWith("/auth/me") ? response : Response.json({ success: true })
  ).mockResolvedValueOnce(member("Previous"));
  vi.stubGlobal("fetch", fetcher);
  const bind = vi.spyOn(memberCommands, "bind");
  const { result } = renderHook(useSession, { wrapper: SessionProvider });
  await vi.waitFor(() => expect(result.current.user?.userId).toBe("Previous"));
  await act(async () => {
    expect(await result.current.applyAuthSession(async () => direct("First"))).toBe(false);
  });
  expect(result.current.error).toBe("We couldn’t verify your sign-in. Try again.");
  expect(result.current.user?.userId).toBe("Previous");
  expect(document.cookie).toContain(first);
  expect(readAccessToken()).toBeNull();
  expect(readRefreshToken()).toBeNull();
  expect(localStorage.getItem(SESSION_CHANGE)).toBe("previous");
  expect(bind).toHaveBeenCalledExactlyOnceWith("Previous", expect.anything());
  expect(fetcher).toHaveBeenCalledTimes(3);
  expect(fetcher.mock.calls[2][0]).toMatch(/\/auth\/logout$/);
  expect(JSON.parse(String(fetcher.mock.calls[2][1].body))).toEqual({ refreshToken: "First-refresh" });
});

it.each([
  { userId: "" }, { publicUserId: " " }, { accessToken: "" }, { accessToken: "web-session:" + first }
])("TC-LNG-004-E refuses an incomplete or hosted direct grant before looking up a member", async change => {
  const fetcher = vi.fn().mockResolvedValueOnce(Response.json({ success: true }));
  vi.stubGlobal("fetch", fetcher);
  const { result } = renderHook(useSession, { wrapper: SessionProvider });
  await act(async () => {
    expect(await result.current.applyAuthSession(async () => ({ ...direct("First"), ...change }))).toBe(false);
  });
  expect(fetcher).toHaveBeenCalledOnce();
  expect(fetcher.mock.calls[0][0]).toMatch(/\/auth\/logout$/);
  expect(result.current.user).toBeNull();
  expect(readAccessToken()).toBeNull();
  expect(readRefreshToken()).toBeNull();
  expect(localStorage.getItem(SESSION_CHANGE)).toBeNull();
});

function refuseCookie(key: string, mode: string) {
  const set = Object.getOwnPropertyDescriptor(Document.prototype, "cookie")!.set!;
  vi.spyOn(Document.prototype, "cookie", "set").mockImplementation(value => {
    if (!value.startsWith("illamhelp_" + key + "_token=")) return set.call(document, value);
    if (mode === "throws") throw new DOMException("Private storage failure", "SecurityError");
  });
}

it.each([
  ["visitor", "access", "ignored"], ["visitor", "refresh", "ignored"],
  ["direct", "access", "ignored"], ["direct", "refresh", "ignored"],
  ["hosted", "access", "ignored"], ["hosted", "refresh", "ignored"],
  ["visitor", "access", "throws"], ["direct", "refresh", "throws"]
] as const)("TC-SES-005-B keeps the %s form and login when the %s cookie is refused (%s)", async (previous, refused, mode) => {
  const fetcher = vi.fn();
  if (previous === "direct") {
    writeAccessToken("Previous-access");
    writeRefreshToken("Previous-refresh");
  } else if (previous === "hosted") {
    hosted(first);
  }
  if (previous !== "visitor") fetcher.mockResolvedValueOnce(member("Previous"));
  fetcher.mockResolvedValueOnce(member("Candidate")).mockResolvedValueOnce(Response.json({ success: true }));
  vi.stubGlobal("fetch", fetcher);
  const bind = vi.spyOn(memberCommands, "bind");
  localStorage.setItem(SESSION_CHANGE, "initial");
  const { result } = renderHook(() => ({ ...useSession(), form: useState(() => ({}))[0] }), { wrapper: SessionProvider });
  await vi.waitFor(() => expect(result.current.loading).toBe(false));
  const before = result.current;
  refuseCookie(refused, mode);
  await act(async () => {
    expect(await result.current.applyAuthSession(async () => direct("Candidate"))).toBe(false);
  });
  expect(result.current.user).toBe(before.user);
  expect(result.current.accessToken).toBe(before.accessToken);
  expect(result.current.form).toBe(before.form);
  expect(result.current.error).toBe("We couldn’t verify your sign-in. Try again.");
  expect(readAccessToken()).toBe(previous === "direct" ? "Previous-access" : null);
  expect(readRefreshToken()).toBe(previous === "direct" ? "Previous-refresh" : null);
  expect(document.cookie.includes(first)).toBe(previous === "hosted");
  expect(localStorage.getItem(SESSION_CHANGE)).toBe("initial");
  expect(bind.mock.calls.map(([id]) => id)).toEqual(previous === "visitor" ? [] : ["Previous"]);
  expect(fetcher).toHaveBeenCalledTimes(previous === "visitor" ? 2 : 3);
  expect(fetcher.mock.calls.at(-1)?.[0]).toMatch(/\/auth\/logout$/);
  expect(JSON.parse(fetcher.mock.calls.at(-1)?.[1].body)).toEqual({ refreshToken: "Candidate-refresh" });
});

it.each([true, false])("TC-SES-005-B a grant without refresh requires the old grant removed (refused %s)", async refused => {
  writeAccessToken("Previous-access");
  writeRefreshToken("Previous-refresh");
  const fetcher = vi.fn().mockResolvedValueOnce(member("Previous")).mockResolvedValueOnce(member("Candidate"));
  vi.stubGlobal("fetch", fetcher);
  const { result } = renderHook(useSession, { wrapper: SessionProvider });
  await vi.waitFor(() => expect(result.current.user?.userId).toBe("Previous"));
  if (refused) refuseCookie("refresh", "ignored");
  await act(async () => {
    const accepted = await result.current.applyAuthSession(async () => ({ ...direct("Candidate"), refreshToken: undefined }));
    expect(accepted).toBe(!refused);
  });
  expect(result.current.user?.userId).toBe(refused ? "Previous" : "Candidate");
  expect(readAccessToken()).toBe(refused ? "Previous-access" : "Candidate-access");
  expect(readRefreshToken()).toBe(refused ? "Previous-refresh" : null);
  expect(fetcher).toHaveBeenCalledTimes(2);
});

it.each(["logout", "new sign-in", "other tab"] as const)(
  "TC-SES-005-B ignores a late direct identity check after %s", async action => {
    const pending = delayedResponse();
    const fetcher = vi.fn().mockReturnValueOnce(pending.promise);
    vi.stubGlobal("fetch", fetcher);
    const bind = vi.spyOn(memberCommands, "bind");
    const { result } = renderHook(useSession, { wrapper: SessionProvider });
    const accepted = result.current.applyAuthSession(async () => direct("First"));
    await vi.waitFor(() => expect(fetcher).toHaveBeenCalledOnce());
    if (action === "logout") {
      act(() => result.current.signOut());
    } else if (action === "new sign-in") {
      fetcher.mockResolvedValueOnce(member("Second"));
      await act(async () => {
        expect(await result.current.applyAuthSession(async () => direct("Second"))).toBe(true);
      });
    } else {
      // The winning tab's cookie can arrive before its storage event.
      writeAccessToken("Second-access");
      writeRefreshToken("Second-refresh");
      localStorage.setItem(SESSION_CHANGE, "winner");
    }
    const signal = localStorage.getItem(SESSION_CHANGE);
    fetcher.mockResolvedValueOnce(Response.json({ success: true }));
    await act(async () => {
      pending.resolve(member("First"));
      expect(await accepted).toBe(false);
    });
    expect(fetcher.mock.calls.at(-1)?.[0]).toMatch(/\/auth\/logout$/);
    expect(JSON.parse(fetcher.mock.calls.at(-1)?.[1].body)).toEqual({ refreshToken: "First-refresh" });
    expect(localStorage.getItem(SESSION_CHANGE)).toBe(signal);
    expect(readAccessToken()).toBe(action === "logout" ? null : "Second-access");
    expect(readRefreshToken()).toBe(action === "logout" ? null : "Second-refresh");
    expect(bind.mock.calls.map(([id]) => id)).toEqual(action === "new sign-in" ? ["Second"] : []);
    expect(result.current.error).toBeNull();
  }
);

it("TC-SES-005-B never revokes a sibling's rotation of the same issuer login", async () => {
  const pending = delayedResponse();
  const fetcher = vi.fn().mockReturnValueOnce(pending.promise);
  vi.stubGlobal("fetch", fetcher);
  const { result } = renderHook(useSession, { wrapper: SessionProvider });
  const accepted = result.current.applyAuthSession(async () => ({ ...direct("First"), accessToken: directToken("session") }));
  await vi.waitFor(() => expect(fetcher).toHaveBeenCalledOnce());
  writeAccessToken(directToken("session", "First", "issuer", 2));
  writeRefreshToken("rotated");
  await act(async () => {
    pending.resolve(member("First"));
    expect(await accepted).toBe(false);
  });
  expect(fetcher).toHaveBeenCalledOnce();
  expect(readRefreshToken()).toBe("rotated");
  expect(result.current.user).toBeNull();
});

it("TC-SES-005-B clears a restored direct login if its identity changes on recheck", async () => {
  writeAccessToken("initial");
  vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(member("First")).mockResolvedValueOnce(member("Other")));
  const bind = vi.spyOn(memberCommands, "bind");
  renderAccount();
  await screen.findByText("First");
  enterDraft();
  changeSignal();
  await screen.findByText("Visitor");
  expect(readAccessToken()).toBeNull();
  expect(screen.queryByDisplayValue("private")).toBeNull();
  expect(bind).toHaveBeenCalledExactlyOnceWith("First", expect.anything());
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
