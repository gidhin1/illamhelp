import { ApiRequestError, logoutStaff, refreshStaff, type AuthSessionResponse } from "../../lib/api";

export const STAFF_SESSION_KEY = "illamhelp.staff.session";
interface StoredSession { loginId: string; accessToken: string; refreshToken?: string; expires: number }
let pending: { session: StoredSession; promise: Promise<StoredSession | null> } | undefined;
let blocked = false;

export function readSession(): StoredSession | null {
  if (typeof window === "undefined" || blocked) return null;
  try {
    const raw = sessionStorage.getItem(STAFF_SESSION_KEY);
    if (!raw) return null;
    const session = JSON.parse(raw) as StoredSession;
    return typeof session?.loginId === "string" && session.loginId &&
      typeof session.accessToken === "string" && session.accessToken && Number.isFinite(session.expires) &&
      (session.refreshToken == null || typeof session.refreshToken === "string") ? session : null;
  } catch {
    return null;
  }
}

function clearSession() {
  try {
    sessionStorage.removeItem(STAFF_SESSION_KEY);
  } catch {
    // Never restore a signed-out workspace on focus if storage becomes available again.
    blocked = true;
    try { sessionStorage.setItem(STAFF_SESSION_KEY, ""); } catch { /* Storage remains inaccessible. */ }
  }
}

export function discardSession(session: AuthSessionResponse) {
  const token = session.refreshToken;
  if (token && token !== readSession()?.refreshToken) void logoutStaff(token).catch(() => undefined);
}

// Each explicit sign-in resets the review workspace, even for the same staffer.
// Only renewal of this login may preserve a draft or open evidence.
export function saveSession(session: AuthSessionResponse, loginId: string = crypto.randomUUID()): StoredSession {
  const stored = { loginId, accessToken: session.accessToken, refreshToken: session.refreshToken,
    expires: Date.now() + session.expiresIn * 1000 };
  try {
    sessionStorage.setItem(STAFF_SESSION_KEY, JSON.stringify(stored));
    blocked = false;
  } catch (error) {
    // A failed rotation may already have spent the old refresh grant. A rejected
    // write for a different operator must leave the current login alone.
    const active = readSession();
    if (!active || active.loginId === loginId) clearSession();
    discardSession(session);
    throw error;
  }
  return stored;
}

export function endSession() {
  const token = readSession()?.refreshToken;
  clearSession();
  if (token) void logoutStaff(token).catch(() => undefined);
}

function matches(active: StoredSession | null, expected: StoredSession) {
  return active?.loginId === expected.loginId && active.accessToken === expected.accessToken &&
    active.refreshToken === expected.refreshToken;
}

export async function currentSession(force = false): Promise<StoredSession | null> {
  const session = readSession();
  if (!session) return null;
  if (pending && matches(pending.session, session)) return pending.promise;
  if (!force && session.expires > Date.now() + 30_000) return session;
  const token = session.refreshToken;
  if (!token) return session.expires > Date.now() ? session : null;
  const promise = refreshStaff(token).then(updated => {
    if (matches(readSession(), session)) return saveSession(updated, session.loginId);
    discardSession(updated);
    return null;
  }, error => {
    if (!matches(readSession(), session)) return null;
    // A lost reply can mean the issuer spent this credential. Only a known
    // rejection before the exchange allows the next check to use it again.
    const retryable = error instanceof ApiRequestError &&
      ((error.statusCode === 503 && error.code === "SERVICE_BUSY") ||
       (error.statusCode === 429 && error.code === "RATE_LIMITED"));
    if (!retryable) endSession();
    throw error;
  }).finally(() => { if (pending?.promise === promise) pending = undefined; });
  pending = { session, promise };
  return promise;
}
