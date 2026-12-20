// Bind the client handle to the page's login. Reading the latest cookie when an
// older page sends a request would silently authorise it as a different member.
const prefix = "web-session:";
const markerPattern = /^[A-Za-z0-9_-]{43}$/;
export function hostedSession(marker: string): string {
  if (!markerPattern.test(marker)) throw new Error("Invalid sign-in marker");
  return prefix + marker;
}

export function hostedMarkerFor(handle?: string | null): string | null {
  if (!handle?.startsWith(prefix)) return null;
  const marker = handle.slice(prefix.length);
  if (!markerPattern.test(marker)) throw new Error("Invalid sign-in marker");
  return marker;
}

export const WEB_SESSION_MARKER = "illamhelp_member_active";
export const CONFIRMED_LOGIN_HEADER = "X-IllamHelp-Confirmed-Login";

export function hostedSessionMarker(): string | null {
  if (typeof document === "undefined") return null;
  const prefix = WEB_SESSION_MARKER + "=";
  const marker = document.cookie.split(";").map(part => part.trim())
    .find(part => part.startsWith(prefix))?.slice(prefix.length);
  return marker && markerPattern.test(marker) ? marker : null;
}

// A logout response may arrive after a replacement login. Only remove the
// non-secret browser marker while it still belongs to the departing login.
export function clearHostedMarker(expected: string) {
  if (hostedSessionMarker() !== expected) return;
  document.cookie = WEB_SESSION_MARKER + "=; Path=/; Max-Age=0; SameSite=Lax" +
    (window.location.protocol === "https:" ? "; Secure" : "");
}
