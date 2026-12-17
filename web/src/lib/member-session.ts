// Existing member components use accessToken as a signed-in indicator. This value
// selects the same-origin proxy and never travels to an upstream service.
export const WEB_SESSION = "web-session";

export const WEB_SESSION_MARKER = "illamhelp_member_active";
export const CONFIRMED_LOGIN_HEADER = "X-IllamHelp-Confirmed-Login";

export function hostedSessionMarker(): string | null {
  if (typeof document === "undefined") return null;
  const prefix = WEB_SESSION_MARKER + "=";
  const marker = document.cookie.split(";").map(part => part.trim())
    .find(part => part.startsWith(prefix))?.slice(prefix.length);
  return marker && /^[A-Za-z0-9_-]{43}$/.test(marker) ? marker : null;
}
