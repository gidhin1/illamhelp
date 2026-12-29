import { identity } from "./messages/identity";
import { readIdentity } from "./messages/identityRecovery";

// Only reviewed copy belongs in a banner. Server details, exception text and
// validation arrays may contain user input, transport metadata or secrets.
const nextSteps = new Map<string, string | (() => string | undefined)>([
  ["Invalid credentials", () => readIdentity(identity)?.invalidCredentials],
  ["User ID or email is already registered", "That member ID or email is already in use. Try signing in or use different details."],
  ["Account setup changed. Sign in to check your account.", "Sign in to check your account before trying to register again."],
  ["Too many authentication attempts. Try again shortly.", () => readIdentity(identity)?.rateLimited],
  ["Accepted connection is required to view profile media", "Connect with this member to see their approved photos and videos."],
  ["Access request is no longer pending or an active consent grant already exists.", "This request may already be resolved or the details may already be shared. Refresh your sharing list."],
  ["You cannot view media for this job", "You don’t have access to these job photos or videos."],
  ["You cannot attach media to this job", "You don’t have permission to add photos or videos to this job."],
  ["Failed to verify uploaded object in storage", "We couldn’t confirm your upload. Check your uploads before choosing the file again."],
  ["That username is taken. Try another.", "That username is taken. Choose another."],
  ["Select a connected person first.", "Choose a connected person first."],
  ["Choose a connected person first.", "Choose a connected person first."],
  ["Choose a future end date and time, or leave it blank.", "Choose a future end date and time, or leave it blank."],
  ["Sign out and sign back in before deleting your account.", "Sign out and sign back in before deleting your account."],
  ["Accept the current Terms and Privacy Policy to create an account.", "Accept the current Terms and Privacy Policy to create an account."],
  ["Enter a member ID with at least 3 characters.", "Enter a member ID with at least 3 characters."],
  ["Couldn’t save this action for retry. Check device storage and try again.", "Check your device storage and try again."],
  ["Couldn’t clear the saved action. Refresh to check its status.", "Couldn’t clear the saved action. Refresh to check its status."],
  ["This action is finishing. Refresh to check its status.", "This action is finishing. Refresh to check its status."],
  ["Couldn’t confirm the job post. Check your posted jobs before trying again.", "Couldn’t confirm the job post. Check your posted jobs before trying again."],
  ["This file changed while it was being read. Choose it again and retry.", "The file changed. Choose it again."],
  ["Could not read this file. Choose it again and retry.", "We couldn’t read the file. Choose it again."],
  ["Try uploading this file in a different browser.", "Try uploading this file in a different browser."]
]);

// Validation lists can include rejected values. Translate by status rather
// than joining the list or exposing the gateway's free-form error field.
export function safeResponseMessage(payload: unknown, status: number): string {
  const fallback = `Request failed with ${status}`;
  if (status >= 500 || status === 408 || !payload || typeof payload !== "object" || !("message" in payload)) return fallback;
  const text = payload.message;
  return typeof text === "string" && nextSteps.has(text.trim()) ? text.trim() : fallback;
}

const byCode = new Map<string, string>([
  ["DELETION_ACTIVE_BOOKING", "Finish or cancel your active bookings before deleting your account."],
  ["COMMAND_EXPIRED", "Refresh to check whether your action went through before trying again."],
  ["COMMAND_KEY_CONFLICT", "This action used different details. Refresh and check the current status."],
  ["COMMAND_SUPERSEDED", "This changed since you last opened it. Refresh to see the latest status."],
  ["PAGE_RESTART_REQUIRED", "The list changed. Refresh to start from the first page."],
  ["PROFILE_CHANGED", "Your profile changed. Reload it before editing again."],
  ["SHARING_REVIEW_REQUIRED", "Review who can see your contact details before saving."],
  ["INVALID_DOCUMENT_SELECTION", "Choose each uploaded document once and check that it belongs to your account."],
  ["VERIFICATION_ATTACHMENT_LIMIT", "The selected documents are too large together. Remove a document and try again."],
  ["VERIFICATION_PENDING", "You already have a request in review. Refresh verification to check its status."],
  ["CONTACT_UNAVAILABLE", "We couldn’t open your contact details. Try again later."],
  ["INVALID_PROFILE_EDIT", "Check the details you want to change or remove."],
  ["PAYMENT_ACKNOWLEDGEMENT_ONLY", "Confirm payment without entering an amount."]
]);

export function statusOf(error: unknown): number | undefined {
  if (!(error instanceof Error)) return undefined;
  if ("statusCode" in error && typeof error.statusCode === "number") return error.statusCode;
  if ("status" in error && typeof error.status === "number") return error.status;
  return undefined;
}

// An interrupted write might already have committed. Require a fresh read
// before a second attempt, including after a change in access or a stale state.
export function mustRecheckMutation(error: unknown): boolean {
  const status = statusOf(error);
  if (status === 409 && error instanceof Error && "code" in error && error.code === "DELETION_ACTIVE_BOOKING") return false;
  return status !== 400 && status !== 413 && status !== 422 && status !== 429;
}

export function formatUiError(error: unknown, fallback: string): string {
  if (!(error instanceof Error)) return fallback;
  const status = statusOf(error);
  const code = "code" in error && typeof error.code === "string" ? error.code : "";
  if (status === 503 && code === "REGISTRATION_UNCONFIRMED") {
    return "We couldn’t confirm account setup. Try signing in. If that fails, contact support.";
  }
  if (status === 403 && code === "REGISTRATION_INCOMPLETE") {
    return readIdentity(identity)?.incomplete ?? fallback;
  }
  if (status === 403 && code === "STAFF_ACCESS_UNAVAILABLE") {
    return "Contact your administrator to check your staff access.";
  }
  if (status === 503 && code === "REFRESH_UNCONFIRMED") {
    return "We couldn’t renew your session. Sign in again.";
  }
  if (status === 503 && code === "LOGOUT_UNCONFIRMED") {
    return "We couldn’t confirm sign-out with the sign-in service.";
  }
  if (status === 409 && code === "VERIFICATION_CURRENT") {
    return "Your Government ID is already approved. Refresh verification to check your status.";
  }
  // A gateway failure cannot establish a policy rejection or a validation result.
  if (status && (status >= 500 || status === 408)) return fallback;
  const guidance = byCode.get(code);
  if (guidance) return guidance;
  const known = typeof error.message === "string" ? nextSteps.get(error.message.trim()) : undefined;
  if (typeof known === "function") return known() ?? fallback;
  if (known) return known;
  switch (status) {
    case 400:
    case 422: return "Check the details you entered and try again.";
    case 401: return "Sign in again to continue.";
    case 403: return "You don’t have permission to do this. Refresh to check your access.";
    case 404: return "This item is no longer available. Refresh to check for updates.";
    case 409:
    case 412: return "This changed since you last opened it. Refresh to see the latest status.";
    case 413: return "This is too large. Reduce the size and try again.";
    case 429: return "Too many requests. Wait a moment and try again.";
    default: return fallback;
  }
}

export function needsPageRestart(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "PAGE_RESTART_REQUIRED";
}
