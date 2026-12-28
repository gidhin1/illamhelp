import type { JobCard } from "./job-inventory";
import { jobCommon as copy, jobLocale } from "./messages/jobCommon";
import { statusOf } from "./ui-errors";

// These helpers accept untrusted API fields. Keep unknown codes and exception
// details out of UI text, including on stale or incomplete responses.
export function jobStatusLabel(status: string): string {
  switch (status) {
    case "posted": return copy.posted;
    case "accepted": return copy.accepted;
    case "in_progress": return copy.inProgress;
    case "completed": return copy.completed;
    case "payment_done": return copy.paymentDone;
    case "payment_received": return copy.paymentReceived;
    case "closed": return copy.closed;
    case "cancelled": return copy.cancelled;
    default: return copy.unknownStatus;
  }
}

export function jobVisibilityLabel(value: string): string {
  return value === "public" ? copy.public : value === "connections_only" ? copy.connections : copy.unavailable;
}

export function applicationOutcome(status: string): string {
  switch (status) {
    case "shortlisted":
    case "applied": return copy.applicationSubmitted;
    case "withdrawn": return copy.applicationWithdrawn;
    case "rejected": return copy.applicationRejected;
    case "accepted": return copy.applicationAccepted;
    case "cancelled": return copy.jobCancelled;
    default: return copy.unknownStatus;
  }
}

// Only used in the owner's roster. The worker never sees the shortlist.
export function applicantStatusLabel(status: string): string {
  switch (status) {
    case "applied": return copy.applied;
    case "shortlisted": return copy.shortlisted;
    case "withdrawn": return copy.statusWithdrawn;
    case "rejected": return copy.statusRejected;
    case "accepted": return copy.accepted;
    case "cancelled": return copy.jobCancelled;
    default: return copy.unknownStatus;
  }
}

export function jobApplicantCount(count: number | null | undefined): string {
  return typeof count === "number" && Number.isSafeInteger(count) && count >= 0
    ? copy.applicants({ count }) : copy.applicantsMissing;
}

// Sanitise only the displayed interpolation. Keep the original stored value
// and in-script joiners intact. Never treat a member's text as a template.
export function safeJobText(value: string | null | undefined, fallback: string = copy.unavailable): string {
  if (typeof value !== "string") return fallback;
  const text = value.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029\ud800-\udfff]/gu, " ")
    .replace(/[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "").trim();
  return text.replace(/[\u00ad\u034f\u061c\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufe00-\ufe0f\ufeff]/g, "").trim()
    ? text : fallback;
}

export function applyForTitle(title: string): string {
  const value = safeJobText(title, "");
  return value ? copy.applyFor({ title: value }) : copy.applyGeneric;
}

export function formatJobDate(value?: string | null, dateOnly = false): string {
  if (!value) return copy.dateMissing;
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return copy.dateMissing;
  return date.toLocaleString(jobLocale, {
    day: "numeric", month: "short", year: "numeric",
    ...(dateOnly ? {} : { hour: "numeric", minute: "2-digit" })
  });
}

export function jobRecommendation(reason: JobCard["reason"]): string | null {
  if (!reason || typeof reason !== "object") return null;
  let match: string | undefined;
  switch (reason.match) {
    case "exact": match = copy.exact; break;
    case "keywords": match = copy.keywords; break;
    case "similar": match = copy.similar; break;
    case "trade": match = copy.trade; break;
    case "related": match = copy.related; break;
    case "posting_date": return copy.postingDate;
    case undefined: break;
    default: return null;
  }
  let place = safeJobText(reason.area, "");
  if (reason.radiusKm !== undefined) {
    if (place || !Number.isFinite(reason.radiusKm) || reason.radiusKm < 1 || reason.radiusKm > 100) return null;
    const radius = reason.radiusKm.toLocaleString(jobLocale, { maximumSignificantDigits: 15 });
    place = copy.within({ radius });
  }
  if (match && place) return copy.matchPlace({ match, place });
  return match ?? (place || null);
}

export function jobError(error: unknown, fallback: string): string {
  if (!(error instanceof Error)) return fallback;
  const status = statusOf(error);
  if (status && (status >= 500 || status === 408)) return fallback;
  const code = "code" in error ? error.code : undefined;
  switch (code) {
    case "COMMAND_EXPIRED": return copy.refresh;
    case "COMMAND_KEY_CONFLICT": return copy.conflict;
    case "COMMAND_SUPERSEDED": return copy.changed;
    case "PAGE_RESTART_REQUIRED": return copy.restart;
    case "PAYMENT_ACKNOWLEDGEMENT_ONLY": return copy.payment;
    case 8: return copy.quota;
  }
  switch (error.message) {
    case "Couldn’t save this action for retry. Check device storage and try again.": return copy.storage;
    case "Couldn’t clear the saved action. Refresh to check its status.": return copy.clearFailed;
    case "This action is finishing. Refresh to check its status.": return copy.pending;
    case copy.postUnconfirmed: return copy.postUnconfirmed;
    case "You cannot view media for this job": return copy.mediaRead;
    case "You cannot attach media to this job": return copy.mediaWrite;
    case "Failed to verify uploaded object in storage": return copy.mediaVerify;
    case "This file changed while it was being read. Choose it again and retry.": return copy.fileChanged;
    case "Could not read this file. Choose it again and retry.": return copy.fileFailed;
    case "Try uploading this file in a different browser.": return copy.differentBrowser;
  }
  switch (status) {
    case 400: case 422: return copy.invalid;
    case 401: return copy.expired;
    case 403: return copy.denied;
    case 404: return copy.missing;
    case 409: case 412: return copy.changed;
    case 413: return copy.tooLarge;
    case 429: return copy.quota;
    default: return fallback;
  }
}
