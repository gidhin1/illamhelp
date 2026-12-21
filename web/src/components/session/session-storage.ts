const ACCESS_TOKEN_KEY = "illamhelp_access_token";
const REFRESH_TOKEN_KEY = "illamhelp_refresh_token";
const COOKIE_MAX_AGE_SECONDS = 60 * 60 * 8;
const REFRESH_COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24 * 30; // 30 days

function parseCookieValue(cookieName: string): string | null {
  const cookiePairs = document.cookie.split(";").map((item) => item.trim());
  for (const item of cookiePairs) {
    if (!item.startsWith(`${cookieName}=`)) {
      continue;
    }
    const rawValue = item.slice(cookieName.length + 1);
    if (!rawValue) {
      return null;
    }
    return decodeURIComponent(rawValue);
  }
  return null;
}

export function readAccessToken(): string | null {
  if (typeof window === "undefined") {
    return null;
  }
  return parseCookieValue(ACCESS_TOKEN_KEY);
}

export function writeAccessToken(token: string): void {
  if (typeof window === "undefined") {
    return;
  }
  const secure = window.location.protocol === "https:" ? "; Secure" : "";
  document.cookie = `${ACCESS_TOKEN_KEY}=${encodeURIComponent(token)}; Path=/; Max-Age=${COOKIE_MAX_AGE_SECONDS}; SameSite=Lax${secure}`;
}

export function clearAccessToken(): void {
  if (typeof window === "undefined") {
    return;
  }
  const secure = window.location.protocol === "https:" ? "; Secure" : "";
  document.cookie = `${ACCESS_TOKEN_KEY}=; Path=/; Max-Age=0; SameSite=Lax${secure}`;
}

export function readRefreshToken(): string | null {
  if (typeof window === "undefined") {
    return null;
  }
  return parseCookieValue(REFRESH_TOKEN_KEY);
}

export function writeRefreshToken(token: string): void {
  if (typeof window === "undefined") {
    return;
  }
  const secure = window.location.protocol === "https:" ? "; Secure" : "";
  document.cookie = `${REFRESH_TOKEN_KEY}=${encodeURIComponent(token)}; Path=/; Max-Age=${REFRESH_COOKIE_MAX_AGE_SECONDS}; SameSite=Lax${secure}`;
}

export function clearRefreshToken(): void {
  if (typeof window === "undefined") {
    return;
  }
  const secure = window.location.protocol === "https:" ? "; Secure" : "";
  document.cookie = `${REFRESH_TOKEN_KEY}=; Path=/; Max-Age=0; SameSite=Lax${secure}`;
}

// These local hints never grant access. Only the API authenticates a token.
function tokenHints(token: string): { exp?: unknown; iss?: unknown; sub?: unknown; sid?: unknown } | null {
  try {
    const parts = token.split(".");
    if (parts.length !== 3 || !parts.every(Boolean)) return null;
    return JSON.parse(atob(parts[1].replace(/-/g, "+").replace(/_/g, "/")));
  } catch {
    return null;
  }
}

export function remainingTokenSeconds(token: string, now = Date.now()): number | null {
  const exp = tokenHints(token)?.exp;
  return typeof exp === "number" && Number.isFinite(exp) ? Math.max(0, exp - now / 1000) : null;
}

// Issuer, member and session stay fixed during rotation. Missing claims
// cannot establish continuity, even when both tokens omit the same field.
function directLoginKey(token: string): string | undefined {
  const hints = tokenHints(token);
  const parts = [hints?.iss, hints?.sub, hints?.sid];
  if (parts.every(value => typeof value === "string" && value.trim() !== "")) return JSON.stringify(parts);
}

export function sameDirectLogin(previous: string, current: string): boolean {
  const before = directLoginKey(previous);
  return before !== undefined && before === directLoginKey(current);
}

function browserDirectLogin(): string | null | undefined {
  const token = typeof document === "undefined" ? null : readAccessToken();
  return token === null ? null : directLoginKey(token);
}

// A sibling tab writes the cookie before checking /auth/me and announcing
// its login. Return only a continuity check, never the cookie or its claims.
export function captureDirectLogin(): (() => boolean) | undefined {
  const before = browserDirectLogin();
  if (before !== undefined) return () => before === browserDirectLogin();
}

// Only an invalidation signal is shared with other tabs. Credentials stay in the session cookies.
export const SESSION_CHANGE = "illamhelp:session-change";
export const SESSION_RENEWED = "illamhelp:session-renewed";
export function announceSessionChange(signal = SESSION_CHANGE): void {
  try {
    window.localStorage.setItem(signal, crypto.randomUUID());
  } catch {
    // Browsers that restrict storage recheck the cookies when the tab returns to the foreground.
  }
}

// The change signal is independent of token rotation. It also distinguishes
// two separate sign-ins by the same user in different tabs.
export function loginSignal(): string | null {
  try { return window.localStorage.getItem(SESSION_CHANGE); }
  catch { return null; }
}
