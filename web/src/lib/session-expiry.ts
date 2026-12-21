import { createSessionExpiry } from "@illamhelp/shared-types";
import { loginSignal, readAccessToken } from "../components/session/session-storage";
import { CONFIRMED_LOGIN_HEADER, hostedSession, hostedSessionMarker } from "./member-session";

const expiry = createSessionExpiry();

function currentLogin() {
  const marker = hostedSessionMarker();
  return readAccessToken() ?? (marker ? hostedSession(marker) : null);
}

export function captureMemberExpiry(token: string) {
  return expiry.capture(token);
}

let pending: { marker: string; expired: Promise<boolean> } | undefined;

// The proxy can rotate credentials without changing the login marker. Confirm
// an unauthorized response with the current credentials before signing out.
function hostedSessionExpired(marker: string) {
  if (pending?.marker === marker) return pending.expired;
  const expired = fetch("/api/member/auth/me", { cache: "no-store", headers: { [CONFIRMED_LOGIN_HEADER]: marker } })
    .then(response => response.status === 401)
    .catch(() => false)
    .finally(() => { if (pending?.expired === expired) pending = undefined; });
  pending = { marker, expired };
  return expired;
}

export function subscribeMemberExpiry(expire: () => void) {
  let subscribed = true;
  const unsubscribe = expiry.subscribe(currentLogin, () => {
    const marker = hostedSessionMarker();
    if (readAccessToken() || !marker) return expire();
    void hostedSessionExpired(marker).then(expired => {
      if (expired && subscribed && !readAccessToken() && hostedSessionMarker() === marker) expire();
    });
  }, loginSignal);
  return () => {
    subscribed = false;
    unsubscribe();
  };
}
