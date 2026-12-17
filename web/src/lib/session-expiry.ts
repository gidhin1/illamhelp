import { createSessionExpiry } from "@illamhelp/shared-types";
import { readAccessToken } from "../components/session/session-storage";
import { hostedSessionMarker, WEB_SESSION } from "./member-session";

const expiry = createSessionExpiry();

function sessionKey(token: string): string {
  return token === WEB_SESSION ? `hosted:${hostedSessionMarker() ?? ""}` : token;
}

export function captureMemberExpiry(token: string) {
  return expiry.capture(sessionKey(token));
}

let pending: { marker: string; expired: Promise<boolean> } | undefined;

// The proxy can rotate credentials without changing the login marker. Confirm
// an unauthorized response with the current credentials before signing out.
function hostedSessionExpired(marker: string) {
  if (pending?.marker === marker) return pending.expired;
  const expired = fetch("/api/member/auth/me", { cache: "no-store" })
    .then(response => response.status === 401)
    .catch(() => false)
    .finally(() => { if (pending?.expired === expired) pending = undefined; });
  pending = { marker, expired };
  return expired;
}

export function subscribeMemberExpiry(expire: () => void) {
  let subscribed = true;
  const unsubscribe = expiry.subscribe(() => sessionKey(readAccessToken() ?? WEB_SESSION), () => {
    const marker = hostedSessionMarker();
    if (readAccessToken() || !marker) return expire();
    void hostedSessionExpired(marker).then(expired => {
      if (expired && subscribed && !readAccessToken() && hostedSessionMarker() === marker) expire();
    });
  });
  return () => {
    subscribed = false;
    unsubscribe();
  };
}
