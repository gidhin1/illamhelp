import { needsPageRestart, statusOf } from "./ui-errors";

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

// Active requests look up only their attachments. Editable requests page on demand.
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

export const verificationPrivacy = "Your documents are visible only to you and verification reviewers.";
export const verificationBookingHint = "You need an approved Government ID to work on bookings.";
export const verificationLimits = { count: 5, bytes: 100 * 1024 * 1024 } as const;
export const verificationLimitHint = `Select up to ${verificationLimits.count} documents, ${verificationLimits.bytes / 1024 / 1024} MiB in total. Uploads start unchecked.`;
export const verificationConfirmation = "I’ve reviewed these documents and want to send them to the verification team.";
export const verificationPageError = "Your document list changed. Refresh verification and select your documents again.";

type VerificationDraft<T> = VerificationPage<T> & {
  cursors: ReadonlySet<string>;
  lastUploadId?: string;
  selected: ReadonlySet<string>;
  selectedOnly: boolean;
  confirmed: boolean;
};

export function verificationDraft<T extends VerificationFile>(
  page: VerificationPage<T> = { items: [], nextCursor: null }, previous?: VerificationDraft<T>
): VerificationDraft<T> {
  const cursors = new Set(previous?.cursors);
  if (page.nextCursor) {
    if (cursors.has(page.nextCursor)) throw Object.assign(new Error(), { code: "PAGE_RESTART_REQUIRED" });
    cursors.add(page.nextCursor);
  }
  const files = new Map(previous?.items.map(file => [file.id, file]));
  for (const file of page.items) {
    if (file.purpose === "verification_document") files.set(file.id, file);
  }
  // Neither a fresh read nor a continuation may grant permission to send evidence.
  return { items: [...files.values()], nextCursor: page.nextCursor, cursors, lastUploadId: previous?.lastUploadId,
    selected: previous?.selected ?? new Set(), selectedOnly: false, confirmed: false };
}

export function addVerificationUpload<T extends VerificationFile>(draft: VerificationDraft<T>, file: T): VerificationDraft<T> {
  return { ...draft, selectedOnly: false, confirmed: false, lastUploadId: file.id,
    items: [file, ...draft.items.filter(item => item.id !== file.id)] };
}

export function verificationNeedsRefresh(error: unknown) {
  return needsPageRestart(error) || [400, 401, 403, 409, 410].includes(statusOf(error) ?? 0);
}

export function toggleVerificationDocument<T>(draft: VerificationDraft<T>, id: string): VerificationDraft<T> {
  const selected = new Set(draft.selected);
  if (!selected.delete(id)) selected.add(id);
  return { ...draft, selected, confirmed: false, selectedOnly: draft.selectedOnly && selected.size > 0 };
}

function documentBytes(bytes: number) {
  return `${bytes.toLocaleString()} ${bytes === 1 ? "byte" : "bytes"}`;
}

export function verificationForm<T extends VerificationMedia & { fileSizeBytes: number }>(
  request: VerificationRequest | null, draft: VerificationDraft<T>
) {
  const renewing = request?.status === "approved" && request.bookingEligible === false;
  const canSubmitNew = !request || request.status === "rejected" || renewing;
  const previous = new Set(request?.documentMediaIds);
  const cutoff = request ? verificationTime(request.createdAt) : -Infinity;
  const choices = draft.items.filter(file => {
    if (!canSubmitNew || !file.id || file.purpose !== "verification_document" ||
        file.state === "uploaded" || file.state === "rejected" ||
        !Number.isSafeInteger(file.fileSizeBytes) || file.fileSizeBytes < 1 ||
        !Number.isFinite(verificationTime(file.createdAt))) return false;
    // Attached IDs take precedence over timestamps. A withdrawn proof must never be offered again.
    return previous.has(file.id) ? request?.status === "rejected" : verificationTime(file.createdAt) > cutoff;
  }).map((file, index) => {
    const number = index + 1;
    const kind = file.kind === "video" ? "Video" : "Photo";
    const date = new Date(verificationTime(file.createdAt)).toLocaleString();
    const label = `${kind} ${number} · ${date} · ${documentBytes(file.fileSizeBytes)}` +
      (previous.has(file.id) ? " · Last request" : file.id === draft.lastUploadId ? " · Latest upload" : "");
    return { id: file.id, number, label, bytes: file.fileSizeBytes, checked: draft.selected.has(file.id) };
  });
  const selected = choices.filter(file => file.checked);
  const bytes = selected.reduce((total, file) => total + file.bytes, 0);
  const problem = selected.length !== draft.selected.size ? verificationPageError
    : selected.length > verificationLimits.count || bytes > verificationLimits.bytes
      ? `Remove documents to stay within ${verificationLimits.count} files and ${verificationLimits.bytes / 1024 / 1024} MiB.` : null;
  return {
    canSubmitNew, renewing, selected, problem,
    summary: `${selected.length} ${selected.length === 1 ? "document" : "documents"} selected · ${documentBytes(bytes)}`,
    choices: draft.selectedOnly ? selected : choices,
    canFilter: choices.length >= 5 || draft.selectedOnly,
    canConfirm: selected.length > 0 && !problem,
    documentTypes: renewing ? verificationDocumentTypes.filter(([type]) => type === "government_id") : verificationDocumentTypes,
  };
}
