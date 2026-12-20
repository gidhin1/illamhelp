import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { logoutSession, refreshSession, type AuthSessionResponse } from "../../lib/api";
import { renewSession } from "./renew-session";
import { readRefreshToken, writeAccessToken, writeRefreshToken } from "./session-storage";

vi.mock("../../lib/api", () => ({ logoutSession: vi.fn(), refreshSession: vi.fn() }));
vi.mock("./session-storage", () => ({
  SESSION_RENEWED: "renewal",
  readRefreshToken: vi.fn(), writeAccessToken: vi.fn(), writeRefreshToken: vi.fn(), announceSessionChange: vi.fn()
}));

const rotated = { accessToken: "new-access", refreshToken: "rotated", expiresIn: 45 } as AuthSessionResponse;

beforeEach(() => {
  vi.stubGlobal("navigator", {});
  vi.mocked(readRefreshToken).mockReturnValue("original");
  vi.mocked(logoutSession).mockResolvedValue({ success: true });
});
afterEach(() => { vi.resetAllMocks(); vi.unstubAllGlobals(); });

it("shares one renewal between the timer and a request that reached expiry", async () => {
  vi.mocked(refreshSession).mockResolvedValue(rotated);
  expect(await Promise.all([renewSession("original"), renewSession("original")])).toEqual([rotated, rotated]);
  expect(refreshSession).toHaveBeenCalledExactlyOnceWith("original");
  expect(writeRefreshToken).toHaveBeenCalledExactlyOnceWith("rotated");
});

it("revokes a late result when another tab signed out during renewal", async () => {
  let finish!: (value: AuthSessionResponse) => void;
  vi.mocked(refreshSession).mockReturnValue(new Promise(resolve => { finish = resolve; }));
  const pending = renewSession("original");
  vi.mocked(readRefreshToken).mockReturnValue(null);
  finish(rotated);
  expect(await pending).toBeNull();
  expect(logoutSession).toHaveBeenCalledExactlyOnceWith("rotated");
  expect(writeAccessToken).not.toHaveBeenCalled();
});
