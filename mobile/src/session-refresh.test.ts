import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { requestAccountDeletion, type AuthSessionResponse } from "./api";
import { createMediaClient } from "@illamhelp/media-client";
import { createSessionRefresh, createSessionTracker } from "./session-refresh";
import { shouldForceSignOut } from "./utils";

vi.mock("expo-crypto", () => ({ randomUUID: () => crypto.randomUUID() }));
vi.mock("react-native", () => ({ Platform: { OS: "ios" } }));
vi.mock("./analytics", () => ({ captureAnalytics: () => vi.fn() }));

const initialSession: AuthSessionResponse = {
  userId: "member",
  publicUserId: "public-member",
  username: "member",
  userType: "both",
  roles: ["both"],
  accessToken: "first-access-token",
  refreshToken: "first-refresh-token",
  tokenType: "Bearer",
  expiresIn: 60
};
const rotated = {
  ...initialSession,
  accessToken: "next-access-token",
  refreshToken: "next-refresh-token"
};

function setup(session = initialSession) {
  const request = vi.fn<(token: string) => Promise<AuthSessionResponse>>().mockResolvedValue(rotated);
  const onRefresh = vi.fn();
  const onExpire = vi.fn();
  const rejected = new Error("Rejected refresh token");
  const controller = createSessionRefresh(session, Date.now(), request, (error) => error === rejected, onRefresh, onExpire);
  return { controller, request, onRefresh, onExpire, rejected };
}

describe("native session refresh", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it.each(["HTTP 401", "gRPC 16"])("TC-SES-007-A ignores a late %s after renewal or a new login", async transport => {
    const beginLogin = createSessionTracker();
    const signOut = vi.fn();
    const media = createMediaClient({
      fetchImpl: async () => transport === "HTTP 401"
        ? new Response(null, { status: 401 })
        : new Response(null, { headers: { "grpc-status": "16" } })
    });
    const request = (isCurrent: () => boolean, token: string) =>
      media.listMyMediaPage(token).catch(error => {
        if (isCurrent() && shouldForceSignOut(error)) signOut();
      });
    const login = beginLogin(initialSession.refreshToken);
    const initial = request(login.isCurrent, initialSession.accessToken);
    const current = login.rotate(rotated.refreshToken)!;
    await initial;
    expect(signOut).not.toHaveBeenCalled();
    const renewed = request(current.isCurrent, rotated.accessToken);
    const replacement = beginLogin("new-refresh");
    await renewed;
    expect(signOut).not.toHaveBeenCalled();
    await request(replacement.isCurrent, "new-login");
    expect(signOut).toHaveBeenCalledTimes(1);
  });

  it.each(["rotation", "replacement"])("TC-SES-007-A handles accepted deletion after %s", async change => {
    const beginLogin = createSessionTracker();
    const login = beginLogin(initialSession.refreshToken);
    let respond!: (result: Response) => void;
    vi.stubGlobal("fetch", () => new Promise<Response>(resolve => { respond = resolve; }));
    const deletion = requestAccountDeletion("DELETE", initialSession.accessToken).then(login.end);
    const renewed = login.rotate(rotated.refreshToken)!;
    expect(login.rotate("stale-refresh")).toBeNull();
    const replacement = change === "replacement" ? beginLogin("new-refresh") : null;
    respond(new Response(JSON.stringify({ accepted: true })));
    if (replacement) {
      expect(await deletion).toBeNull();
      expect(replacement.isCurrent()).toBe(true);
      expect(replacement.end()).toEqual({ refreshToken: "new-refresh" });
    } else {
      expect(await deletion).toEqual({ refreshToken: rotated.refreshToken });
      expect(renewed.isCurrent()).toBe(false);
    }
    expect(renewed.end()).toBeNull();
    expect(renewed.rotate("late-refresh")).toBeNull();
  });

  it("refreshes ahead of expiry and delivers the rotated credentials", async () => {
    const first = setup();
    first.controller.setActive(true);
    await vi.advanceTimersByTimeAsync(29_999);
    expect(first.request).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(first.request).toHaveBeenCalledExactlyOnceWith(initialSession.refreshToken);
    expect(first.onRefresh).toHaveBeenCalledExactlyOnceWith(rotated);

    const next = setup(rotated);
    next.controller.setActive(true);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(next.request).toHaveBeenCalledExactlyOnceWith(rotated.refreshToken);
  });

  it("TC-SES-007-A refuses to turn a renewal into a switch to another member", async () => {
    const { controller, request, onExpire, onRefresh } = setup();
    request.mockResolvedValueOnce({ ...rotated, userId: "other-member" });
    controller.setActive(true);
    await vi.advanceTimersByTimeAsync(90_000);
    expect(onRefresh).not.toHaveBeenCalled();
    expect(onExpire).toHaveBeenCalledOnce();
    expect(request).toHaveBeenCalledOnce();
  });

  it("recovers on foreground after expiry and shares an in-flight refresh", async () => {
    const { controller, request, onRefresh } = setup();
    let resolveRefresh!: (response: AuthSessionResponse) => void;
    request.mockReturnValue(new Promise((resolve) => { resolveRefresh = resolve; }));
    controller.setActive(true);
    controller.setActive(false);
    await vi.advanceTimersByTimeAsync(61_000);
    expect(request).not.toHaveBeenCalled();
    controller.setActive(true);
    controller.setActive(false);
    controller.setActive(true);
    expect(request).toHaveBeenCalledTimes(1);
    resolveRefresh(rotated);
    await vi.advanceTimersByTimeAsync(0);
    expect(onRefresh).toHaveBeenCalledExactlyOnceWith(rotated);
  });

  it("retries a transient failure and expires on a rejected refresh", async () => {
    const { controller, request, rejected, onRefresh, onExpire } = setup();
    request.mockRejectedValueOnce(new Error("Offline")).mockRejectedValueOnce(rejected);
    controller.setActive(true);
    await vi.advanceTimersByTimeAsync(34_999);
    expect(request).toHaveBeenCalledTimes(1);
    expect(onExpire).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(request).toHaveBeenCalledTimes(2);
    expect(onRefresh).not.toHaveBeenCalled();
    expect(onExpire).toHaveBeenCalledTimes(1);
  });

  it("TC-SES-007-A bounds busy retries by the current access deadline", async () => {
    const { controller, request, onRefresh, onExpire } = setup({ ...initialSession, expiresIn: 12 });
    request.mockRejectedValue(new Error("Busy"));
    controller.setActive(true);
    await vi.advanceTimersByTimeAsync(11_999);
    expect(request).toHaveBeenCalledTimes(2);
    expect(onExpire).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(onExpire).toHaveBeenCalledOnce();
    controller.setActive(true);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(request).toHaveBeenCalledTimes(2);
    expect(onRefresh).not.toHaveBeenCalled();
  });

  it.each([{ accessToken: "" }, { expiresIn: 0 }, { expiresIn: NaN }])(
    "TC-SES-007-A never schedules a loop from malformed renewal %o", async patch => {
      const { controller, request, onRefresh, onExpire } = setup();
      request.mockResolvedValueOnce({ ...rotated, ...patch });
      controller.setActive(true);
      await vi.advanceTimersByTimeAsync(90_000);
      expect(request).toHaveBeenCalledOnce();
      expect(onExpire).toHaveBeenCalledOnce();
      expect(onRefresh).not.toHaveBeenCalled();
    }
  );

  it("expires at the access-token deadline when no refresh token was issued", async () => {
    const { controller, request, onExpire } = setup({ ...initialSession, refreshToken: undefined });
    controller.setActive(true);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(request).not.toHaveBeenCalled();
    expect(onExpire).toHaveBeenCalledTimes(1);
  });

  it("ignores a late refresh response after sign-out", async () => {
    const { controller, request, onRefresh, onExpire } = setup();
    let resolveRefresh!: (response: AuthSessionResponse) => void;
    request.mockReturnValue(new Promise((resolve) => { resolveRefresh = resolve; }));
    controller.setActive(true);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(request).toHaveBeenCalledTimes(1);
    controller.stop();
    resolveRefresh(rotated);
    await vi.advanceTimersByTimeAsync(0);
    expect(onRefresh).not.toHaveBeenCalled();
    expect(onExpire).not.toHaveBeenCalled();
  });
});
