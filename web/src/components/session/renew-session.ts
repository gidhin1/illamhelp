import { logoutSession, refreshSession, type AuthSessionResponse } from "../../lib/api";
import { announceSessionChange, readRefreshToken, writeAccessToken, writeRefreshToken } from "./session-storage";

let active: { token: string; result: Promise<AuthSessionResponse | null> } | undefined;

// Timers, foreground requests and other tabs can all observe the same expiring cookie.
export function renewSession(expected: string): Promise<AuthSessionResponse | null> {
  if (active?.token === expected) return active.result;
  async function renew() {
    if (readRefreshToken() !== expected) return null;
    const session = await refreshSession(expected);
    if (readRefreshToken() !== expected) {
      if (session.refreshToken) await logoutSession(session.refreshToken).catch(() => undefined);
      return null;
    }
    writeAccessToken(session.accessToken);
    if (session.refreshToken) writeRefreshToken(session.refreshToken);
    announceSessionChange();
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
