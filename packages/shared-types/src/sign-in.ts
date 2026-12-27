import type { identity } from "./messages/identity";
import { statusOf } from "./ui-errors";

// A sign-in rejection must not identify which credential failed or interpolate
// a response body. Only trust the status and the matching allowlisted code.
export function signInFailure(error: unknown) {
  const status = statusOf(error);
  const code = error instanceof Error && "code" in error ? error.code : undefined;
  const key = status === 429 ? "rateLimited"
    : status === 403 && code === "REGISTRATION_INCOMPLETE" ? "incomplete"
    : status === 401 || status === 400 || status === 422 ? "invalidCredentials"
    : "signInError";
  return key satisfies keyof typeof identity;
}
