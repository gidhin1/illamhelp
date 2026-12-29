export const verificationDocumentTypes = [
  ["government_id", "Government ID"],
  ["professional_certification", "Professional certificate"],
  ["business_license", "Business licence"],
  ["utility_bill", "Utility bill"]
] as const;

const verificationStatuses = {
  pending: { label: "Pending review", tone: "warning", detail: "Your request is waiting for a reviewer." },
  under_review: { label: "Under review", tone: "info", detail: "A reviewer is checking your request." },
  approved: { label: "Approved", tone: "success", detail: "Your request was approved." },
  rejected: { label: "Needs changes", tone: "error", detail: "Read the review feedback before resubmitting." }
} as const;

export function verificationStatus(status: string, bookingEligible?: boolean) {
  if (status === "approved" && bookingEligible === false) {
    return {
      label: "New ID needed for bookings", tone: "warning" as const,
      detail: "To work on bookings, upload a new Government ID and submit it for approval."
    };
  }
  return Object.prototype.hasOwnProperty.call(verificationStatuses, status)
    ? verificationStatuses[status as keyof typeof verificationStatuses]
    : { label: status, tone: "info" as const, detail: "Refresh to check for updates." };
}

export function verificationDocumentLabel(type: string): string {
  return verificationDocumentTypes.find(([value]) => value === type)?.[1] ?? type.replaceAll("_", " ");
}

interface VerificationRequest {
  id: string;
  bookingEligible: boolean;
  status: string;
  documentType: string;
  documentMediaIds: string[];
  createdAt: string;
  reviewerNotes: string | null;
}

// The verification API uses PostgreSQL timestamps with short offsets, while
// media timestamps are ISO instants. Normalize before comparing on iOS/Android.
function verificationTime(value: string): number {
  if (typeof value !== "string") return NaN;
  const iso = value.replace(" ", "T").replace(/(\.\d{3})\d+/, "$1").replace(/([+-]\d{2})$/, "$1:00");
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?(?:Z|[+-]\d\d:\d\d)$/.test(iso)) return NaN;
  return Date.parse(iso);
}

export function checkedVerification<T extends VerificationRequest>(
  record: T, submitted?: Pick<VerificationRequest, "documentType" | "documentMediaIds">
): T {
  if (typeof record?.id !== "string" || !record.id.trim() ||
      typeof record.bookingEligible !== "boolean" ||
      (record.bookingEligible && (record.status !== "approved" || record.documentType !== "government_id")) ||
      !Object.prototype.hasOwnProperty.call(verificationStatuses, record.status) ||
      typeof record.documentType !== "string" || !record.documentType.trim() ||
      !Number.isFinite(verificationTime(record.createdAt)) ||
      (record.reviewerNotes != null && typeof record.reviewerNotes !== "string") ||
      !Array.isArray(record.documentMediaIds) || !record.documentMediaIds.length ||
      record.documentMediaIds.some(id => typeof id !== "string" || !id.trim()) ||
      new Set(record.documentMediaIds).size !== record.documentMediaIds.length) {
    throw new Error("Couldn’t confirm verification status.");
  }
  if (submitted && (record.status !== "pending" || record.documentType !== submitted.documentType ||
      record.documentMediaIds.length !== submitted.documentMediaIds.length ||
      !record.documentMediaIds.every(id => submitted.documentMediaIds.includes(id)))) {
    throw new Error("Couldn’t confirm the submitted documents.");
  }
  return record;
}

type VerificationFile = { id: string; state: string; purpose: string; createdAt: string };

type VerificationPage<T> = { items: T[]; nextCursor: string | null };

// Only active requests need older attachments for status. Do not expand the submission selection.
export async function verificationDocumentsForStatus<T extends VerificationFile>(
  page: VerificationPage<T>,
  request: Pick<VerificationRequest, "status" | "documentMediaIds"> | null,
  next: (cursor: string) => Promise<VerificationPage<T>>,
  current: () => boolean
): Promise<T[]> {
  if (request?.status !== "pending" && request?.status !== "under_review") return page.items;
  const remaining = new Set(request.documentMediaIds);
  const attached: T[] = [];
  const visited = new Set<string>();
  while (current()) {
    for (const file of page.items) {
      if (file.purpose === "verification_document" && remaining.delete(file.id)) attached.push(file);
    }
    if (!remaining.size || !page.nextCursor) break;
    if (visited.has(page.nextCursor)) throw new Error("Couldn’t confirm verification status.");
    visited.add(page.nextCursor);
    page = await next(page.nextCursor);
  }
  return attached;
}

type VerificationMedia = VerificationFile & { kind: string; rejectionReasonCode?: string | null; rejectionMessage?: string | null };

export function verificationVideoRejection(
  media: VerificationMedia[],
  request: Pick<VerificationRequest, "status" | "createdAt" | "documentMediaIds"> &
    Partial<Pick<VerificationRequest, "bookingEligible">> | null
): string | null {
  const overlong = (file: VerificationMedia) => file.purpose === "verification_document" && file.state === "rejected" &&
    file.kind === "video" && file.rejectionReasonCode === "technical_video_too_long";
  if (request?.status === "pending" || request?.status === "under_review") {
    const attached = new Set(request.documentMediaIds);
    const message = media.find(file => attached.has(file.id) && overlong(file))?.rejectionMessage;
    return message ? `${message} You can upload a replacement when your request shows “Needs changes”.` : null;
  }
  // The owner page is newest first. A new completed document supersedes older advice.
  const latest = media.find(file => file.purpose === "verification_document" && file.state !== "uploaded");
  if (!latest || !overlong(latest)) return null;
  const renewing = request?.status === "approved" && request.bookingEligible === false;
  if (request && ((!renewing && request.status !== "rejected") || request.documentMediaIds.includes(latest.id) ||
      !(verificationTime(latest.createdAt) > verificationTime(request.createdAt)))) return null;
  return latest.rejectionMessage ?? null;
}

export function checkVerificationUpload(mediaId: string, file: VerificationFile): void {
  if (file.id !== mediaId || file.purpose !== "verification_document" || file.state === "uploaded") {
    throw new Error("Couldn’t confirm the uploaded document.");
  }
}

export function readyVerificationDocuments<T extends VerificationFile>(
  media: T[], rejected: Pick<VerificationRequest, "createdAt" | "documentMediaIds"> | null, reuse: boolean
) {
  const cutoff = rejected ? verificationTime(rejected.createdAt) : null;
  const previousIds = new Set(rejected?.documentMediaIds);
  const previousDocuments: T[] = [];
  const readyDocuments: T[] = [];
  const seen = new Set<string>();
  for (const file of media) {
    if (file.purpose !== "verification_document" || file.state === "uploaded" ||
        file.state === "rejected" || seen.has(file.id)) continue;
    seen.add(file.id);
    // A previous attachment needs explicit permission even if the timestamps disagree.
    if (previousIds.has(file.id)) {
      previousDocuments.push(file);
      if (reuse) readyDocuments.push(file);
    } else if (cutoff === null || verificationTime(file.createdAt) > cutoff) {
      readyDocuments.push(file);
    }
  }
  return { previousDocuments, readyDocuments };
}

export const verificationPrivacy = "Your documents are visible only to you and verification reviewers.";
export const verificationBookingHint = "You need an approved Government ID to work on bookings.";

// On renewal the old proof is never selectable. Even newer uploads from a
// previous visit need explicit confirmation before they join the new request.
export function verificationForm<T extends VerificationFile>(
  request: VerificationRequest | null, media: T[], reuse: boolean, uploaded: ReadonlySet<string>
) {
  const renewing = request?.status === "approved" && request.bookingEligible === false;
  const canSubmitNew = !request || request.status === "rejected" || renewing;
  const selection = readyVerificationDocuments(media, request, !renewing && reuse);
  if (renewing) {
    selection.previousDocuments = selection.readyDocuments.filter(file => !uploaded.has(file.id));
    if (!reuse) selection.readyDocuments = selection.readyDocuments.filter(file => uploaded.has(file.id));
  }
  return {
    ...selection, canSubmitNew, renewing,
    documentTypes: renewing ? verificationDocumentTypes.filter(([type]) => type === "government_id") : verificationDocumentTypes,
    reuseLabel: renewing ? "Include other documents uploaded since the last request" : "Include documents from the last request"
  };
}
