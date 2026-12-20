import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { currentSession, endSession, readSession, saveSession, STAFF_SESSION_KEY } from "./session-storage";
import { logoutStaff, refreshStaff, type AuthSessionResponse } from "../../lib/api";

vi.mock("../../lib/api", () => ({ logoutStaff: vi.fn(), refreshStaff: vi.fn() }));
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
  afterEach(() => { vi.clearAllMocks(); vi.unstubAllGlobals(); });
  it("coalesces renewal and revokes the latest token on logout", async () => {
    vi.mocked(refreshStaff).mockResolvedValue(rotated);
    const results = await Promise.all([currentSession(), currentSession()]);
    expect(results[0]).toEqual(results[1]);
    expect(refreshStaff).toHaveBeenCalledExactlyOnceWith("refresh");
    endSession();
    expect(logoutStaff).toHaveBeenCalledExactlyOnceWith("rotated");
    expect(readSession()).toBeNull();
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
});
