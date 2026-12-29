import { statusOf } from "./ui-errors";

function contactTime(value: string): number {
  // PostgreSQL returns short UTC offsets that some mobile engines cannot parse.
  const iso = value.replace(" ", "T").replace(/(\.\d{3})\d+/, "$1");
  return Date.parse(/[+-]\d{2}$/.test(iso.slice(10)) ? `${iso}:00` : iso);
}

export function contactRequestStatusLabel(status: string): string {
  switch (status) {
    case "pending": return "Pending";
    case "approved": return "Approved";
    case "rejected": return "Declined";
    case "cancelled": return "Withdrawn";
    case "closed": return "Closed";
    default: return "Unavailable";
  }
}

export const contactPurposeHint = "For a different purpose, ask them to send a new request.";

export function contactApprovalPurpose(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const purpose = value.trim();
  return purpose.length >= 3 && purpose.length <= 200 ? purpose : null;
}

export function contactChangeMessage(error?: unknown): string {
  return statusOf(error) === 409 && error instanceof Error && "code" in error && error.code === "CONSENT_PURPOSE_MISMATCH"
    ? `The purpose didn’t match the request. ${contactPurposeHint}`
    : "This request has changed. Check your history for the latest status.";
}

export function formatContactDecisionTime(value: string | null): string {
  if (!value) return "";
  const time = contactTime(value);
  if (!Number.isFinite(time)) return "";
  return new Date(time).toLocaleString("en-IN", {
    day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit"
  });
}

export function contactShareStatus(
  share: { status: string; expiresAt?: string | null },
  now: number
): string {
  if (share.status !== "active" || !share.expiresAt) return share.status;

  const expiry = contactTime(share.expiresAt);
  return Number.isFinite(expiry) && expiry <= now ? "expired" : share.status;
}

export function formatShareEnd(
  grant: { status: string; expiresAt?: string | null; revokedAt?: string | null },
  now: number
): string {
  const status = contactShareStatus(grant, now);
  const time = formatContactDecisionTime(status === "revoked" ? grant.revokedAt ?? null : grant.expiresAt ?? null);
  if (status === "revoked") return time ? `Stopped ${time}` : "Stopped";
  if (status === "expired") return time ? `Expired ${time}` : "Expired";
  if (status !== "active") return "Unavailable";
  if (!grant.expiresAt) return "No end date";
  return time ? `Ends ${time}` : "End date unavailable";
}

export function validateStopSharingReason(reason: string): string | null {
  return reason.trim().length >= 3 ? null : "Enter a reason with at least 3 characters.";
}
