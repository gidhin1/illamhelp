import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { watchInbox, watchUnreadCount } from "./alert-refresh";

const app = vi.hoisted(() => ({
  change: (_state: string) => {},
  remove: vi.fn(),
  fetchCount: vi.fn(),
  fetchPage: vi.fn()
}));

vi.mock("react-native", () => ({
  AppState: {
    currentState: "active",
    addEventListener: (_event: string, change: (state: string) => void) => {
      app.change = change;
      return { remove: app.remove };
    }
  }
}));
vi.mock("./api", () => ({ getUnreadNotificationCount: app.fetchCount, listNotifications: app.fetchPage }));

beforeEach(() => {
  vi.useFakeTimers();
  app.fetchCount.mockReset();
  app.fetchPage.mockReset();
  app.remove.mockClear();
});
afterEach(() => vi.useRealTimers());

it("polls the drawer count once a minute and checks again on resume after an outage", async () => {
  app.fetchCount.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce({ unreadCount: 0 });
  const publish = vi.fn();
  const stop = watchUnreadCount("member", publish, false);
  await vi.advanceTimersByTimeAsync(59_999);
  expect(app.fetchCount).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(publish.mock.calls).toEqual([[null]]);
  app.change("background");
  await vi.advanceTimersByTimeAsync(120_000);
  expect(app.fetchCount).toHaveBeenCalledTimes(1);
  app.change("active");
  await vi.advanceTimersByTimeAsync(0);
  expect(publish.mock.calls).toEqual([[null], [0]]);
  stop();
  expect(app.remove).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
});

it("refreshes the visible inbox on resume even when a new alert replaces a read one", async () => {
  const first = { items: [{ id: "first", read: false }], unreadCount: 1, nextCursor: null };
  const next = { ...first, items: [{ id: "replacement", read: false }] };
  app.fetchPage.mockResolvedValueOnce(first).mockResolvedValueOnce(next);
  const publish = vi.fn();
  const stop = watchInbox("member", true, publish);
  await vi.advanceTimersByTimeAsync(60_000);
  app.change("background");
  await vi.advanceTimersByTimeAsync(60_000);
  app.change("active");
  await vi.advanceTimersByTimeAsync(0);
  expect(app.fetchPage).toHaveBeenCalledWith({ unreadOnly: true, limit: 50 }, "member", expect.any(AbortSignal));
  expect(app.fetchCount).not.toHaveBeenCalled();
  expect(publish.mock.calls).toEqual([[first], [next]]);
  stop();
});

it("does not overlap requests or publish a delayed reply for a previous account", async () => {
  let resolve!: (response: { unreadCount: number }) => void;
  app.fetchCount.mockReturnValueOnce(new Promise(done => { resolve = done; }))
    .mockResolvedValueOnce({ unreadCount: 4 });
  const publish = vi.fn();
  const stop = watchUnreadCount("first", publish, true);
  await vi.advanceTimersByTimeAsync(120_000);
  expect(app.fetchCount).toHaveBeenCalledOnce();
  const [token, signal] = app.fetchCount.mock.calls[0];
  expect(token).toBe("first");
  stop();
  expect(signal.aborted).toBe(true);
  const close = watchUnreadCount("second", publish, true);
  resolve({ unreadCount: 37 });
  await vi.advanceTimersByTimeAsync(0);
  expect(publish.mock.calls).toEqual([[4]]);
  close();
});
