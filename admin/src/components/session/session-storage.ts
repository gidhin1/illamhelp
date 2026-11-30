import { logoutStaff, refreshStaff, type AuthSessionResponse } from "../../lib/api";

const storeKey = "illamhelp.staff.session";
interface StoredSession { accessToken: string; refreshToken?: string; expires: number }
let pending: { token: string; promise: Promise<StoredSession | null> } | undefined;

export function readSession(): StoredSession | null {
  if (typeof window === "undefined") return null;
  const raw = sessionStorage.getItem(storeKey);
  return raw ? JSON.parse(raw) as StoredSession : null;
}

export function saveSession(session: AuthSessionResponse): StoredSession {
  const stored = { accessToken: session.accessToken, refreshToken: session.refreshToken,
    expires: Date.now() + session.expiresIn * 1000 };
  sessionStorage.setItem(storeKey, JSON.stringify(stored));
  return stored;
}

export function endSession() {
  const token = readSession()?.refreshToken;
  sessionStorage.removeItem(storeKey);
  if (token) void logoutStaff(token).catch(() => undefined);
}

export async function currentSession(force = false): Promise<StoredSession | null> {
  const session = readSession();
  if (!session || (!force && session.expires > Date.now() + 30_000)) return session;
  const token = session.refreshToken;
  if (!token) return session.expires > Date.now() ? session : null;
  if (pending?.token === token) return pending.promise;
  const promise = refreshStaff(token).then(async updated => {
    if (readSession()?.refreshToken === token) return saveSession(updated);
    if (updated.refreshToken) await logoutStaff(updated.refreshToken).catch(() => undefined);
    return null;
  }).finally(() => { if (pending?.token === token) pending = undefined; });
  pending = { token, promise };
  return promise;
}
