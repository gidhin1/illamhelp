import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { currentSession, endSession, readSession, saveSession, STAFF_SESSION_KEY } from "./session-storage";
import { ApiRequestError, logoutStaff, refreshStaff, type AuthSessionResponse } from "../../lib/api";

vi.mock("../../lib/api", async (original) => ({
  ...await original<typeof import("../../lib/api")>(), logoutStaff: vi.fn(), refreshStaff: vi.fn()
}));
const initial = {accessToken: "access", refreshToken: "refresh", expiresIn: 1} as AuthSessionResponse;
const rotated = {...initial, accessToken: "next", refreshToken: "rotated", expiresIn: 60};
describe("staff sessions", () => {
  beforeEach(() => {
    const items = new Map<string,string>();
    vi.stubGlobal("window", {});
    vi.stubGlobal("sessionStorage", { getItem: (key:string) => items.get(key) ?? null,
      setItem: (key:string,value:string) => items.set(key,value), removeItem: (key:string) => items.delete(key) });
    vi.mocked(logoutStaff).mockResolvedValue({});
    saveSession(initial);
  });
  afterEach(() => { vi.restoreAllMocks(); vi.resetAllMocks(); vi.unstubAllGlobals(); });
  it("coalesces renewal and revokes the latest token on logout", async () => {
    vi.mocked(refreshStaff).mockResolvedValue(rotated);
    const results = await Promise.all([currentSession(), currentSession()]);
    expect(results[0]).toEqual(results[1]);
    expect(refreshStaff).toHaveBeenCalledExactlyOnceWith("refresh");
    endSession();
    expect(logoutStaff).toHaveBeenCalledExactlyOnceWith("rotated");
    expect(readSession()).toBeNull();
  });
  it("TC-SES-006-A joins a forced renewal before using a still-fresh credential", async () => {
    saveSession({ ...initial, expiresIn: 300 });
    vi.mocked(refreshStaff).mockResolvedValueOnce(rotated);
    const results = await Promise.all([currentSession(true), currentSession(), currentSession()]);
    expect(results.map(session => session?.accessToken)).toEqual(["next", "next", "next"]);
    expect(refreshStaff).toHaveBeenCalledExactlyOnceWith("refresh");
  });
  it("discards and revokes a rotated session arriving after logout", async () => {
    let release!: (session: AuthSessionResponse) => void;
    vi.mocked(refreshStaff).mockReturnValue(new Promise(resolve => {release = resolve;}));
    const pending = currentSession();
    endSession();
    release(rotated);
    expect(await pending).toBeNull();
    expect(logoutStaff).toHaveBeenCalledWith("rotated");
    expect(readSession()).toBeNull();
  });
  it("keeps a replacement login when an earlier renewal returns using the same refresh token", async () => {
    let release!: (session: AuthSessionResponse) => void;
    vi.mocked(refreshStaff).mockReturnValue(new Promise(resolve => { release = resolve; }));
    const previous = readSession()!;
    const pending = currentSession();
    const replacement = saveSession({ ...initial, accessToken: "replacement", expiresIn: 90 });
    expect(replacement.loginId).not.toBe(previous.loginId);
    release(rotated);
    expect(await pending).toBeNull();
    expect(readSession()).toEqual(replacement);
    expect(logoutStaff).toHaveBeenCalledExactlyOnceWith("rotated");
  });
  it("treats invalid tab data as signed out without attempting renewal", async () => {
    for (const malformed of ["{", "null", '{"accessToken":"x"}', '{"loginId":"x","accessToken":"y","expires":"future"}']) {
      sessionStorage.setItem(STAFF_SESSION_KEY, malformed);
      expect(await currentSession()).toBeNull();
    }
    expect(refreshStaff).not.toHaveBeenCalled();
  });

  it.each([
    new TypeError("Lost renewal response"),
    new ApiRequestError("Unconfirmed", 503, "REFRESH_UNCONFIRMED"),
    new ApiRequestError("Invalid", 401)
  ])("TC-ADM-002-A cannot replay a rejected or uncertain rotation after $message", async failure => {
    vi.mocked(refreshStaff).mockRejectedValueOnce(failure);
    vi.mocked(logoutStaff).mockRejectedValueOnce(new TypeError("Offline"));
    const pending = await Promise.allSettled([currentSession(), currentSession(), currentSession()]);
    expect(pending.every(result => result.status === "rejected")).toBe(true);
    expect(await currentSession()).toBeNull();
    expect(readSession()).toBeNull();
    expect(refreshStaff).toHaveBeenCalledExactlyOnceWith("refresh");
    expect(logoutStaff).toHaveBeenCalledExactlyOnceWith("refresh");
  });

  it.each([
    new ApiRequestError("Busy", 503, "SERVICE_BUSY"),
    new ApiRequestError("Throttled", 429, "RATE_LIMITED")
  ])("TC-ADM-002-A allows a later check on pre-exchange $code", async failure => {
    vi.mocked(refreshStaff).mockRejectedValueOnce(failure).mockResolvedValueOnce(rotated);
    await expect(currentSession()).rejects.toBe(failure);
    expect(readSession()?.refreshToken).toBe("refresh");
    expect(refreshStaff).toHaveBeenCalledTimes(1);
    expect((await currentSession())?.refreshToken).toBe("rotated");
    expect(logoutStaff).not.toHaveBeenCalled();
  });

  it("TC-ADM-002-A keeps the prior login if storage rejects a different operator", () => {
    const active = readSession();
    vi.spyOn(sessionStorage, "setItem").mockImplementationOnce(() => { throw new Error("Storage full"); });
    expect(() => saveSession(rotated)).toThrow("Storage full");
    expect(readSession()).toEqual(active);
    expect(logoutStaff).toHaveBeenCalledExactlyOnceWith(rotated.refreshToken);
  });

  it("TC-ADM-002-A discards both credentials if a rotation cannot be saved", async () => {
    vi.mocked(refreshStaff).mockResolvedValueOnce(rotated);
    vi.spyOn(sessionStorage, "setItem").mockImplementationOnce(() => { throw new Error("Storage full"); });
    await expect(currentSession()).rejects.toThrow("Storage full");
    expect(readSession()).toBeNull();
    expect(logoutStaff).toHaveBeenCalledExactlyOnceWith("rotated");
  });

  it("TC-SES-007-A keeps local access closed if storage removal and remote logout fail", async () => {
    vi.spyOn(sessionStorage, "removeItem").mockImplementationOnce(() => { throw new Error("Blocked"); });
    vi.mocked(logoutStaff).mockRejectedValueOnce(new TypeError("Offline"));
    endSession();
    expect(await currentSession()).toBeNull();
    expect(refreshStaff).not.toHaveBeenCalled();
    expect(logoutStaff).toHaveBeenCalledExactlyOnceWith("refresh");
    expect(saveSession(rotated)).toEqual(readSession());
  });
});
