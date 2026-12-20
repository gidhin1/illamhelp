import { createMediaClient } from "@illamhelp/media-client";

import { CONFIRMED_LOGIN_HEADER, hostedMarkerFor } from "./member-session";
import { captureMemberExpiry } from "./session-expiry";

export const mediaClient = createMediaClient({
  baseUrl: process.env.NEXT_PUBLIC_MEDIA_GRPC_WEB_URL,
  captureExpiry: captureMemberExpiry,
  fetchImpl: (url, init) => {
    const headers = new Headers(init?.headers);
    const login = hostedMarkerFor(headers.get("Authorization")?.replace(/^Bearer /, ""));
    if (!login) return fetch(url, init);
    headers.delete("Authorization");
    headers.set(CONFIRMED_LOGIN_HEADER, login);
    const path = String(url).match(/\/media\.MediaService\/[a-zA-Z]+$/)?.[0];
    if (!path) throw new Error("This action is unavailable for member sessions.");
    return fetch(`/api/member${path}`, { ...init, cache: "no-store", headers });
  }
});
