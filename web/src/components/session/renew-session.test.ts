import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { logoutSession, refreshSession, type AuthSessionResponse } from "../../lib/api";
import { renewSession } from "./renew-session";
import { readAccessToken, readRefreshToken, sameDirectLogin, writeAccessToken, writeRefreshToken } from "./session-storage";

vi.mock("../../lib/api", () => ({ logoutSession: vi.fn(), refreshSession: vi.fn() }));
vi.mock("./session-storage", () => ({
  SESSION_RENEWED: "renewal",
  loginSignal: vi.fn(), readAccessToken: vi.fn(), sameDirectLogin: vi.fn(),
  readRefreshToken: vi.fn(), writeAccessToken: vi.fn(), writeRefreshToken: vi.fn(), announceSessionChange: vi.fn()
}));

const rotated = { accessToken: "new-access", refreshToken: "rotated", expiresIn: 45 } as AuthSessionResponse;
const rejectDenied = vi.fn();
const renew = () => renewSession("original", undefined, rejectDenied);

beforeEach(() => {
  vi.stubGlobal("navigator", {});
  vi.mocked(readAccessToken).mockReturnValue("first");
  vi.mocked(readRefreshToken).mockReturnValue("original");
  vi.mocked(logoutSession).mockResolvedValue({ success: true });
});
afterEach(() => { vi.resetAllMocks(); vi.unstubAllGlobals(); });

it("shares one renewal between the timer and a request that reached expiry", async () => {
  vi.mocked(refreshSession).mockResolvedValue(rotated);
  expect(await Promise.all([renew(), renew()])).toEqual([rotated, rotated]);
  expect(refreshSession).toHaveBeenCalledExactlyOnceWith("original");
  expect(writeRefreshToken).toHaveBeenCalledExactlyOnceWith("rotated");
});

it("revokes a late result when another tab signed out during renewal", async () => {
  let finish!: (value: AuthSessionResponse) => void;
  vi.mocked(refreshSession).mockReturnValue(new Promise(resolve => { finish = resolve; }));
  const pending = renew();
  vi.mocked(readRefreshToken).mockReturnValue(null);
  finish(rotated);
  expect(await pending).toBeNull();
  expect(logoutSession).toHaveBeenCalledExactlyOnceWith("rotated");
  expect(writeAccessToken).not.toHaveBeenCalled();
});

it("TC-SES-006-A does not revoke the winner of overlapping same-login rotations without Web Locks", async () => {
  vi.mocked(refreshSession).mockResolvedValue(rotated);
  const pending = renew();
  vi.mocked(readAccessToken).mockReturnValue("sibling");
  vi.mocked(readRefreshToken).mockReturnValue("other-refresh");
  vi.mocked(sameDirectLogin).mockReturnValue(true);
  expect(await pending).toBeNull();
  expect(sameDirectLogin).toHaveBeenCalledWith("first", "sibling");
  expect(logoutSession).not.toHaveBeenCalled();
  expect(writeAccessToken).not.toHaveBeenCalled();
  expect(writeRefreshToken).not.toHaveBeenCalled();
});

it("TC-SES-007-A never overwrites a replacement when the new access cookie arrives before its refresh cookie", async () => {
  vi.mocked(refreshSession).mockResolvedValue(rotated);
  const pending = renew();
  vi.mocked(readAccessToken).mockReturnValue("different");
  vi.mocked(sameDirectLogin).mockReturnValue(false);
  expect(await pending).toBeNull();
  expect(logoutSession).toHaveBeenCalledExactlyOnceWith("rotated");
  expect(writeAccessToken).not.toHaveBeenCalled();
  expect(writeRefreshToken).not.toHaveBeenCalled();
});
