export const SAFETY_REASONS = [
  { value: "harassment", label: "Harassment or abuse" },
  { value: "fraud", label: "Scam or fraud" },
  { value: "privacy", label: "Sharing private information" },
  { value: "threat", label: "Threats or unsafe behaviour" },
  { value: "other", label: "Something else" },
] as const;

export type SafetyReportReason = (typeof SAFETY_REASONS)[number]["value"];
export type SafetySubjectType = "member" | "job" | "media" | "interaction";

export interface SafetyReportInput {
  subjectType: SafetySubjectType;
  subjectId: string;
  reason: SafetyReportReason;
  details?: string;
}

export interface SafetyReportReceipt {
  id: string;
  status: "received";
  createdAt: string;
}

// Validate inside the command journal so an interrupted response can be retried.
export function checkedSafetyReport(value: unknown): SafetyReportReceipt {
  const receipt = value as Partial<SafetyReportReceipt> | null;
  if (receipt?.status !== "received" ||
      typeof receipt.id !== "string" ||
      !/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(receipt.id) ||
      typeof receipt.createdAt !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/.test(receipt.createdAt) ||
      !Number.isFinite(Date.parse(receipt.createdAt))) {
    throw new Error("We couldn’t confirm your report. Try again.");
  }
  return { id: receipt.id, status: receipt.status, createdAt: receipt.createdAt };
}

export function checkedMemberBlock(value: unknown): { status: "blocked" } {
  if ((value as { status?: unknown } | null)?.status !== "blocked") {
    throw new Error("We couldn’t confirm the block. Try again.");
  }
  return { status: "blocked" };
}

export const SAFETY_COPY = {
  urgent: "If you’re in immediate danger, move to safety and contact local emergency services.",
  privacy: "We won’t share your identity with this member. Reporting doesn’t block them.",
  block: "This ends any connection and contact sharing. You won’t see each other’s public jobs. Assigned jobs stay available.",
  details: "Leave out contact details, passwords and ID numbers.",
  uncertain: "We couldn’t confirm this report. Retry to check the same submission.",
  blockAdvice: "Blocking won’t send a report. Send your report first if you want to do both.",
  blockError: "We couldn’t confirm the block. Check your connection and try again.",
} as const;
