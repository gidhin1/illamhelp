import { isMemberId } from "./registration";

export const SAFETY_REASONS = [
  { value: "harassment", label: "Harassment or abuse" },
  { value: "fraud", label: "Scam or fraud" },
  { value: "privacy", label: "Sharing private information" },
  { value: "threat", label: "Threats or unsafe behaviour" },
  { value: "other", label: "Something else" },
] as const;

export type SafetyReportReason = (typeof SAFETY_REASONS)[number]["value"];

export const SAFETY_SUBJECTS = [
  { value: "member", label: "Member", field: "Member ID", hint: "Use the public ID from their profile, without @." },
  { value: "job", label: "Job", field: "Job ID", hint: "Use the ID from the job link, even if the job was removed." },
  { value: "media", label: "Photo or video", field: "Media ID", hint: "Use the ID of the photo or video. Leave out the download link." },
  { value: "interaction", label: "Invitation or application", field: "Invitation or application ID", hint: "Use the ID of the invitation or job application." },
] as const;

export type SafetySubjectType = (typeof SAFETY_SUBJECTS)[number]["value"];
const referenceId = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i;

// Validate format only. A block or removal must never prevent a filing.
export function safetySubjectError(type: SafetySubjectType, id: string): string {
  if (type === "member") {
    return isMemberId(id)
      ? "" : "Use 3 to 64 letters, numbers, dots, underscores or hyphens.";
  }
  return referenceId.test(id.trim()) ? "" : "Enter the full 36-character ID, including the hyphens.";
}

export interface SafetyReportInput {
  subjectType: SafetySubjectType;
  subjectId: string;
  reason: SafetyReportReason;
  details?: string;
}

export type SafetyReportStatus = keyof typeof SAFETY_COPY.status;

export interface SafetyReportReceipt {
  id: string;
  status: SafetyReportStatus;
  createdAt: string;
}

export interface SafetyReportPage {
  items: SafetyReportReceipt[];
  nextCursor: string | null;
}

function hasExactFields<K extends string>(value: unknown, ...keys: K[]): value is Record<K, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every(key => Object.prototype.hasOwnProperty.call(value, key));
}

export function isSafetyReportTime(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/.test(value)) return false;
  // Reject dates normalized into another day without rounding a sub-millisecond timestamp.
  const seconds = value.slice(0, 19);
  const date = new Date(seconds + "Z");
  return Number.isFinite(date.getTime()) && date.toISOString().startsWith(seconds);
}

function readSafetyReport(value: unknown): SafetyReportReceipt | null {
  if (!hasExactFields(value, "id", "status", "createdAt")) return null;
  const { id, status, createdAt } = value;
  if (typeof id !== "string" || !referenceId.test(id) || !isSafetyReportTime(createdAt) ||
      typeof status !== "string" || !Object.prototype.hasOwnProperty.call(SAFETY_COPY.status, status)) return null;
  return { id, status: status as SafetyReportStatus, createdAt };
}

// Validate inside the command journal so an interrupted response can be retried.
export function checkedSafetyReport(value: unknown): SafetyReportReceipt {
  const receipt = readSafetyReport(value);
  if (!receipt) throw new Error("We couldn’t confirm your report. Try again.");
  return receipt;
}

export function checkedSafetyReportPage(page: unknown): SafetyReportPage {
  const invalid = () => new Error("We couldn’t load your reports. Try again.");
  if (!hasExactFields(page, "items", "nextCursor") || !Array.isArray(page.items) || page.items.length > 5 ||
      (page.nextCursor !== null && (typeof page.nextCursor !== "string" ||
        !/^[A-Za-z0-9_-]{1,256}$/.test(page.nextCursor) || page.items.length === 0))) {
    throw invalid();
  }
  const items: SafetyReportReceipt[] = [];
  for (const row of page.items) {
    const item = readSafetyReport(row);
    if (!item) throw invalid();
    items.push(item);
  }
  if (new Set(items.map(item => item.id.toLowerCase())).size !== items.length) throw invalid();
  return { items, nextCursor: page.nextCursor };
}

export function checkedMemberBlock(value: unknown): { status: "blocked" } {
  if ((value as { status?: unknown } | null)?.status !== "blocked") {
    throw new Error("We couldn’t confirm the block. Try again.");
  }
  return { status: "blocked" };
}

export const SAFETY_COPY = {
  received: "Find your case reference and status in Help under My reports.",
  historyHint: "Other members can’t see this list. Reopen My reports to check for updates.",
  submitted: "Submitted",
  status: {
    received: "Received",
    in_review: "Review in progress",
    escalated: "Escalated",
    closed: "Closed",
  },
  urgent: "If you’re in immediate danger, move to safety and contact local emergency services.",
  privacy: "We won’t share your identity with this member. Reporting doesn’t block them.",
  block: "This ends any connection and contact sharing. You won’t see each other’s public jobs. Assigned jobs stay available.",
  details: "Leave out contact details, passwords and ID numbers.",
  uncertain: "We couldn’t confirm this report. Retry to check the same submission.",
  blockAdvice: "Blocking won’t send a report. Send your report first if you want to do both.",
  blockError: "We couldn’t confirm the block. Check your connection and try again.",
} as const;

// A retry can return a report that has already moved beyond intake.
export function safetyReportConfirmation(status: SafetyReportStatus): string {
  return status === "received" ? "Report received" : SAFETY_COPY.status[status];
}
