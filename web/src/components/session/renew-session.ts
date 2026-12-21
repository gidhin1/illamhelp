import { ApiRequestError, logoutSession, refreshSession, type AuthSessionResponse } from "../../lib/api";
import {
  announceSessionChange, loginSignal, readAccessToken, readRefreshToken, sameDirectLogin,
  SESSION_RENEWED, writeAccessToken, writeRefreshToken
} from "./session-storage";

let active: { token: string; access: string; signal: string | null; result: Promise<AuthSessionResponse | null> } | undefined;

// Timers, foreground requests and other tabs can all observe the same expiring cookie.
export function renewSession(
  expected: string, userId: string | undefined, rejectDenied: (error: ApiRequestError, token: string) => boolean
): Promise<AuthSessionResponse | null> {
  const access = readAccessToken();
  const signal = loginSignal();
  if (!access) return Promise.resolve(null);
  if (active?.token === expected && active.access === access && active.signal === signal) return active.result;
  const current = () => readRefreshToken() === expected && readAccessToken() === access && loginSignal() === signal;
  const renew = async () => {
    if (!current()) return null;
    let session: AuthSessionResponse;
    try {
      session = await refreshSession(expected);
      if (!session?.accessToken || !session.refreshToken) throw new Error("Incomplete sign-in");
    } catch (cause) {
      if (!current()) return null;
      // A lost reply may already have consumed the grant. Retire it before a
      // waiting tab can acquire the lock. Ordinary service outages can recover.
      if (cause instanceof ApiRequestError && (cause.statusCode === 429
        || (cause.statusCode === 503 && cause.code === "SERVICE_BUSY"))) throw cause;
      const failure = cause instanceof ApiRequestError && [400, 401, 403].includes(cause.statusCode)
        ? cause : new ApiRequestError("Sign in again.", 503, "REFRESH_UNCONFIRMED");
      if (rejectDenied(failure, access)) return null;
      throw failure;
    }
    if (!current()) {
      // Without Web Locks a sibling can win the same rotation. Revoking
      // another token in that issuer session can end the winner's login.
      const winner = readAccessToken();
      if (winner && winner !== access && sameDirectLogin(access, winner)) return null;
      if (session.refreshToken !== readRefreshToken()) {
        void logoutSession(session.refreshToken).catch(() => undefined);
      }
      return null;
    }
    if (userId && session.userId !== userId) {
      void logoutSession(session.refreshToken).catch(() => undefined);
      rejectDenied(new ApiRequestError("Sign in again.", 401), access);
      return null;
    }
    writeAccessToken(session.accessToken);
    writeRefreshToken(session.refreshToken);
    announceSessionChange(SESSION_RENEWED);
    return session;
  };
  async function withLock(): Promise<AuthSessionResponse | null> {
    return navigator.locks ? await navigator.locks.request("illamhelp-member-renew", renew) : renew();
  }
  const result = withLock()
    .finally(() => { if (active?.result === result) active = undefined; });
  active = { token: expected, access, signal, result };
  return result;
}
