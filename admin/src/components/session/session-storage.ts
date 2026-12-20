import { logoutStaff, refreshStaff, type AuthSessionResponse } from "../../lib/api";

export const STAFF_SESSION_KEY = "illamhelp.staff.session";
interface StoredSession { loginId: string; accessToken: string; refreshToken?: string; expires: number }
let pending: { loginId: string; token: string; promise: Promise<StoredSession | null> } | undefined;

export function readSession(): StoredSession | null {
  if (typeof window === "undefined") return null;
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

// Each explicit sign-in resets the review workspace, even for the same staffer.
// Only renewal of this login may preserve a draft or open evidence.
export function saveSession(session: AuthSessionResponse, loginId: string = crypto.randomUUID()): StoredSession {
  const stored = { loginId, accessToken: session.accessToken, refreshToken: session.refreshToken,
    expires: Date.now() + session.expiresIn * 1000 };
  sessionStorage.setItem(STAFF_SESSION_KEY, JSON.stringify(stored));
  return stored;
}

export function endSession() {
  const token = readSession()?.refreshToken;
  sessionStorage.removeItem(STAFF_SESSION_KEY);
  if (token) void logoutStaff(token).catch(() => undefined);
}

export async function currentSession(force = false): Promise<StoredSession | null> {
  const session = readSession();
  if (!session || (!force && session.expires > Date.now() + 30_000)) return session;
  const token = session.refreshToken;
  if (!token) return session.expires > Date.now() ? session : null;
  const { loginId } = session;
  if (pending?.loginId === loginId && pending.token === token) return pending.promise;
  const promise = refreshStaff(token).then(async updated => {
    const active = readSession();
    if (active?.loginId === loginId && active.refreshToken === token) return saveSession(updated, loginId);
    if (updated.refreshToken && updated.refreshToken !== active?.refreshToken) {
      await logoutStaff(updated.refreshToken).catch(() => undefined);
    }
    return null;
  }).finally(() => { if (pending?.promise === promise) pending = undefined; });
  pending = { loginId, token, promise };
  return promise;
}
