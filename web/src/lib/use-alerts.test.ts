// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { hostedSession } from "./member-session";
import { refreshAlertCount, useNavUnreadCount } from "./use-alerts";
import { useAlerts } from "./use-alerts-inbox";

const hostedHandle = hostedSession("a".repeat(43));

const alert = { id: "a", userId: "owner", read: false };
const page = (items = [alert], unreadCount = items.length, nextCursor: string | null = null) =>
  Response.json({ items, unreadCount, nextCursor });
const total = (unreadCount: number) => Response.json({ unreadCount });

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("ignores a late badge reply after an account switch and distinguishes an outage from zero", async () => {
  let oldReply!: (reply: Response) => void;
  const request = vi.fn().mockImplementationOnce(() => new Promise<Response>(resolve => { oldReply = resolve; }))
    .mockResolvedValueOnce(total(3)).mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(total(0));
  vi.stubGlobal("fetch", request);
  const { result, rerender } = renderHook(({ owner }) => useNavUnreadCount(owner, hostedHandle, "/"),
    { initialProps: { owner: "first" } });
  rerender({ owner: "second" });
  expect(result.current).toBeUndefined();
  expect(request.mock.calls[0][1].signal.aborted).toBe(true);
  await waitFor(() => expect(result.current).toBe(3));
  await act(async () => oldReply(total(50)));
  expect(result.current).toBe(3);
  await act(async () => { window.dispatchEvent(new Event("focus")); });
  expect(result.current).toBeNull();
  await act(async () => { window.dispatchEvent(new Event("online")); });
  expect(result.current).toBe(0);
});

it.each([undefined, null, -1, 1.5, "0", Number.MAX_SAFE_INTEGER + 1])(
  "recovers the badge and inbox after an invalid unread count (%s)", async unreadCount => {
    const request = vi.fn()
      .mockResolvedValueOnce(Response.json({ unreadCount }))
      .mockResolvedValueOnce(Response.json({ items: [], unreadCount }))
      .mockResolvedValueOnce(total(0))
      .mockResolvedValueOnce(page([], 0));
    vi.stubGlobal("fetch", request);
    const badge = renderHook(() => useNavUnreadCount("owner", hostedHandle, "/"));
    await waitFor(() => expect(badge.result.current).toBeNull());
    const inbox = renderHook(() => useAlerts("owner", hostedHandle));
    await waitFor(() => expect(inbox.result.current.error).toMatch(/refresh/i));
    expect(inbox.result.current.unreadCount).toBeNull();
    await act(async () => refreshAlertCount());
    await act(async () => inbox.result.current.load());
    expect(badge.result.current).toBe(0);
    expect(inbox.result.current.unreadCount).toBe(0);
    expect(inbox.result.current.error).toBeNull();
  }
);

it("discards an old in-flight badge read when a conflicting job action needs a fresh count", async () => {
  let oldReply!: (reply: Response) => void;
  const request = vi.fn().mockImplementationOnce(() => new Promise<Response>(resolve => { oldReply = resolve; }))
    .mockResolvedValueOnce(total(1));
  vi.stubGlobal("fetch", request);
  const { result } = renderHook(() => useNavUnreadCount("owner", hostedHandle, "/jobs/applications"));
  await act(async () => refreshAlertCount());
  expect(result.current).toBe(1);
  expect(request.mock.calls[0][1].signal.aborted).toBe(true);
  await act(async () => oldReply(total(0)));
  expect(result.current).toBe(1);
});

it("refreshes only on a visible page and coalesces simultaneous resume events", async () => {
  vi.useFakeTimers();
  const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  const request = vi.fn().mockResolvedValueOnce(total(2)).mockResolvedValueOnce(total(1)).mockResolvedValueOnce(total(0));
  vi.stubGlobal("fetch", request);
  const { result } = renderHook(() => useNavUnreadCount("owner", hostedHandle, "/jobs"));
  await act(() => vi.advanceTimersByTimeAsync(0));
  expect(result.current).toBe(2);
  visibility.mockReturnValue("hidden");
  await act(() => vi.advanceTimersByTimeAsync(120_000));
  expect(request).toHaveBeenCalledTimes(1);
  visibility.mockReturnValue("visible");
  await act(async () => {
    document.dispatchEvent(new Event("visibilitychange"));
    window.dispatchEvent(new Event("focus"));
  });
  expect(request).toHaveBeenCalledTimes(2);
  expect(result.current).toBe(1);
  await act(() => vi.advanceTimersByTimeAsync(60_000));
  expect(result.current).toBe(0);
});

it("uses the server count after single and bulk reads when new alerts arrive concurrently", async () => {
  const next = { ...alert, id: "b" };
  const read = { ...alert, read: true };
  const request = vi.fn().mockResolvedValueOnce(page())
    .mockResolvedValueOnce(Response.json(read)).mockResolvedValueOnce(page([next, read], 1))
    .mockResolvedValueOnce(Response.json({ updated: 1 })).mockResolvedValueOnce(page([{ ...next, id: "c" }]));
  vi.stubGlobal("fetch", request);
  const { result } = renderHook(() => useAlerts("owner", hostedHandle));
  await waitFor(() => expect(result.current.unreadCount).toBe(1));
  await act(async () => {
    const mark = () => result.current.markRead(result.current.notifications[0]);
    await Promise.all([mark(), mark()]);
  });
  expect(result.current.notifications).toEqual([next, read]);
  expect(result.current.unreadCount).toBe(1);
  await act(() => result.current.markRead());
  expect(result.current.unreadCount).toBe(1);
  expect(result.current.notifications[0].id).toBe("c");
  expect(request.mock.calls.filter(([, options]) => options.method === "PATCH").map(([path]) => path))
    .toEqual(["/api/member/notifications/a/read", "/api/member/notifications/read-all"]);
});

it("keeps the inbox on read failure, retries and clears another account's data", async () => {
  const request = vi.fn().mockResolvedValueOnce(page()).mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce(page()).mockResolvedValueOnce(page([{ ...alert, userId: "different" }]));
  vi.stubGlobal("fetch", request);
  const { result } = renderHook(() => useAlerts("owner", hostedHandle));
  await waitFor(() => expect(result.current.unreadCount).toBe(1));
  await act(() => result.current.markRead(result.current.notifications[0]));
  expect(result.current.error).toBeTruthy();
  expect(result.current.notifications).toEqual([alert]);
  expect(result.current.unreadCount).toBeNull();
  await act(() => result.current.load());
  expect(result.current.error).toBeNull();
  expect(result.current.unreadCount).toBe(1);
  await act(async () => { window.dispatchEvent(new Event("focus")); });
  expect(result.current.unreadCount).toBeNull();
  expect(result.current.notifications).toEqual([]);
});

it("retains older pages on resume, signals a change, then refreshes the unread filter", async () => {
  const next = { ...alert, id: "b" };
  const request = vi.fn().mockResolvedValueOnce(page([alert], 2, "page2")).mockResolvedValueOnce(page([next], 2))
    .mockResolvedValueOnce(page([{ ...alert, read: true }], 1, "page2")).mockResolvedValueOnce(page([next]));
  vi.stubGlobal("fetch", request);
  const { result } = renderHook(() => useAlerts("owner", hostedHandle));
  await waitFor(() => expect(result.current.unreadCount).toBe(2));
  await act(() => result.current.load("page2"));
  await act(async () => { window.dispatchEvent(new Event("focus")); });
  expect(result.current.unreadCount).toBe(1);
  expect(result.current.stale).toBe(true);
  expect(result.current.notifications).toEqual([alert, next]);
  await act(async () => result.current.chooseFilter(true));
  expect(result.current.stale).toBe(false);
  expect(result.current.notifications).toEqual([next]);
  expect(request.mock.calls[3][0]).toContain("unreadOnly=true");
});

it("reconciles a replacement with an unchanged total and preserves a loaded second page", async () => {
  const replacement = { ...alert, id: "new" };
  const older = { ...alert, id: "older", read: true };
  const request = vi.fn().mockResolvedValueOnce(page()).mockResolvedValueOnce(page([replacement], 1, "older"))
    .mockResolvedValueOnce(page([older], 1)).mockResolvedValueOnce(page([replacement], 1, "older"))
    .mockResolvedValueOnce(page([alert], 1, "changed")).mockResolvedValueOnce(page([alert]));
  vi.stubGlobal("fetch", request);
  const { result } = renderHook(() => useAlerts("owner", hostedHandle));
  await waitFor(() => expect(result.current.unreadCount).toBe(1));
  const resume = () => act(async () => { window.dispatchEvent(new Event("focus")); });
  await resume();
  expect(result.current.notifications).toEqual([replacement]);
  await act(() => result.current.load("older"));
  await resume();
  expect(result.current.stale).toBe(false);
  await resume();
  expect(result.current.stale).toBe(true);
  expect(result.current.notifications).toEqual([replacement, older]);
  await act(() => result.current.load());
  expect(result.current.stale).toBe(false);
  expect(result.current.notifications).toEqual([alert]);
});

it("allows retry when a read confirmation times out", async () => {
  vi.useFakeTimers();
  const request = vi.fn().mockResolvedValueOnce(page())
    .mockImplementationOnce((_, { signal }) => new Promise((_, reject) =>
      signal.addEventListener("abort", () => reject(signal.reason))))
    .mockResolvedValueOnce(page([], 0));
  vi.stubGlobal("fetch", request);
  const { result } = renderHook(() => useAlerts("owner", hostedHandle));
  await act(() => vi.advanceTimersByTimeAsync(0));
  act(() => { void result.current.markRead(); });
  expect(result.current.busy).toBe(true);
  await act(() => vi.advanceTimersByTimeAsync(12_000));
  expect(result.current.busy).toBe(false);
  expect(result.current.unreadCount).toBeNull();
  expect(result.current.error).toBeTruthy();
  await act(() => result.current.load());
  expect(result.current.unreadCount).toBe(0);
});
