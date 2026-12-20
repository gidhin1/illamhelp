import { ApiRequestError, logoutSession, refreshSession, type AuthSessionResponse } from "../../lib/api";
import { announceSessionChange, readRefreshToken, SESSION_RENEWED, writeAccessToken, writeRefreshToken } from "./session-storage";

let active: { token: string; result: Promise<AuthSessionResponse | null> } | undefined;

// Timers, foreground requests and other tabs can all observe the same expiring cookie.
export function renewSession(expected: string, userId?: string): Promise<AuthSessionResponse | null> {
  if (active?.token === expected) return active.result;
  async function renew() {
    if (readRefreshToken() !== expected) return null;
    const session = await refreshSession(expected);
    const current = readRefreshToken() === expected;
    if (!current || (userId && session.userId !== userId)) {
      if (session.refreshToken && (current || session.refreshToken !== readRefreshToken())) {
        void logoutSession(session.refreshToken).catch(() => undefined);
      }
      if (current) throw new ApiRequestError("Sign in again.", 401);
      return null;
    }
    writeAccessToken(session.accessToken);
    if (session.refreshToken) writeRefreshToken(session.refreshToken);
    announceSessionChange(SESSION_RENEWED);
    return session;
  }
  async function withLock(): Promise<AuthSessionResponse | null> {
    return navigator.locks ? await navigator.locks.request("illamhelp-member-renew", renew) : renew();
  }
  const result = withLock()
    .finally(() => { if (active?.token === expected) active = undefined; });
  active = { token: expected, result };
  return result;
}
