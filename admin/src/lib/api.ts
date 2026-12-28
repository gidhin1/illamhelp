import { staffTools, staffLocale } from "@illamhelp/shared-types/messages/staffTools";
import { createSessionExpiry, safeResponseMessage } from "@illamhelp/shared-types";
import { createMediaClient, type ModerationDetails, type ModerationProcessResult, type ModerationQueuePage } from "@illamhelp/media-client";

export type AppRole = "both" | "seeker" | "provider" | "admin" | "support";

type MetadataValue = unknown;

interface MetadataDto {
  [key: string]: MetadataValue;
}

export interface ApiErrorPayload {
  code?: string;
  statusCode?: number;
  message?: string | string[];
  error?: string;
}

export class ApiRequestError extends Error {
  readonly statusCode: number;

  constructor(message: string, statusCode: number, readonly code?: string) {
    super(message);
    this.name = "ApiRequestError";
    this.statusCode = statusCode;
  }
}

export interface AuthSessionResponse {
  userId: string;
  publicUserId: string;
  username: string;
  userType: "seeker" | "provider" | "both";
  roles: AppRole[];
  accessToken: string;
  expiresIn: number;
  refreshToken?: string;
  refreshExpiresIn?: number;
  tokenType: string;
  scope?: string;
}

export interface AuthenticatedUser {
  userId: string;
  publicUserId: string;
  tokenSubject: string;
  userType: "seeker" | "provider" | "both";
  roles: AppRole[];
}

export interface MediaAssetRecord {
  id: string;
  ownerUserId: string;
  profileUserId: string | null;
  jobId: string | null;
  kind: "image" | "video";
  purpose: "profile" | "job" | "verification_document";
  bucketName: string;
  objectKey: string;
  contentType: string;
  fileSizeBytes: number;
  checksumSha256: string;
  state:
  | "uploaded"
  | "scanning"
  | "ai_reviewed"
  | "human_review_pending"
  | "approved"
  | "rejected"
  | "appeal_pending"
  | "appeal_resolved";
  createdAt: string;
  updatedAt: string;
}

export type { ModerationDetails, ModerationProcessResult, ModerationQueueItem } from "@illamhelp/media-client";

export type TimelineSection = "accessRequests" | "consentGrants" | "auditEvents";

export interface AdminTimelineResponse {
  limit: number;
  nextAccessRequestsCursor: string | null;
  nextConsentGrantsCursor: string | null;
  nextAuditEventsCursor: string | null;
  member: {
    userId: string;
    publicUserId: string;
    role: string;
    createdAt: string;
    updatedAt: string;
  };
  accessRequests: Array<{
    id: string;
    requesterUserId: string;
    ownerUserId: string;
    requestedFields: string[];
    purpose: string;
    status: string;
    createdAt: string;
    resolvedAt: string | null;
  }>;
  consentGrants: Array<{
    id: string;
    ownerUserId: string;
    granteeUserId: string;
    grantedFields: string[];
    purpose: string;
    status: string;
    grantedAt: string;
    expiresAt: string | null;
    revokedAt: string | null;
    revokeReason: string | null;
  }>;
  auditEvents: Array<{
    id: string;
    eventType: string;
    purpose: string | null;
    actorUserId: string | null;
    targetUserId: string | null;
    metadata: MetadataDto;
    createdAt: string;
  }>;
}

const API_BASE_URL =
  process.env.NEXT_PUBLIC_API_BASE_URL?.replace(/\/$/, "") ??
  "http://localhost:4000/api";

export const staffExpiry = createSessionExpiry();
export const staffAccessDenied = createSessionExpiry();
const mediaClient = createMediaClient({
  baseUrl: process.env.NEXT_PUBLIC_MEDIA_GRPC_WEB_URL,
  captureExpiry: staffExpiry.capture,
  captureDenial: staffAccessDenied.capture
});


async function apiRequest<T>(
  path: string,
  options: RequestInit = {},
  accessToken?: string
): Promise<T> {
  const headers = new Headers(options.headers ?? {});
  if (!headers.has("Content-Type") && options.body) {
    headers.set("Content-Type", "application/json");
  }
  if (accessToken) {
    headers.set("Authorization", `Bearer ${accessToken}`);
  }

  const expire = accessToken ? staffExpiry.capture(accessToken) : undefined;
  // The identity check handles its own denial and ends the session. A denied
  // staff action may be specific to one record and calls for a fresh check.
  const deny = accessToken && path.startsWith("/admin/") ? staffAccessDenied.capture(accessToken) : undefined;
  const response = await fetch(`${API_BASE_URL}${path}`, {
    ...options,
    signal: options.signal ?? AbortSignal.timeout(30_000),
    headers
  });

  if (!response.ok) {
    if (response.status === 403) deny?.();
    let payload: ApiErrorPayload | undefined;
    try {
      payload = (await response.json()) as ApiErrorPayload;
    } catch {
      payload = undefined;
    }
    const message = safeResponseMessage(payload, response.status);
    if (response.status === 401) expire?.();
    throw new ApiRequestError(message, response.status, typeof payload?.code === "string" ? payload.code : undefined);
  }

  if (response.status === 204) {
    return undefined as T;
  }

  return (await response.json()) as T;
}

export function login(payload: {
  username: string;
  password: string;
  otp: string;
}): Promise<AuthSessionResponse> {
  return apiRequest<AuthSessionResponse>("/auth/login", {
    method: "POST",
    body: JSON.stringify(payload)
  });
}

export function refreshStaff(refreshToken: string): Promise<AuthSessionResponse> {
  return apiRequest("/auth/refresh", { method: "POST", body: JSON.stringify({ refreshToken, staff: true }) });
}

export function logoutStaff(refreshToken: string): Promise<unknown> {
  return apiRequest("/auth/logout", { method: "POST", body: JSON.stringify({ refreshToken, staff: true }) });
}

export function authMe(accessToken: string): Promise<AuthenticatedUser> {
  return apiRequest<AuthenticatedUser>("/auth/me", { cache: "no-store" }, accessToken);
}

export function listModerationQueue(
  accessToken: string,
  options?: Parameters<typeof mediaClient.listModerationQueue>[1]
): Promise<ModerationQueuePage> {
  return mediaClient.listModerationQueue(accessToken, options);
}

export function getModerationDetails(
  mediaId: string,
  accessToken: string,
  verificationRequestId?: string
): Promise<ModerationDetails> {
  return mediaClient.getModerationDetails(mediaId, accessToken, verificationRequestId);
}

export function processModerationQueue(
  accessToken: string,
  limit = 10
): Promise<ModerationProcessResult> {
  return mediaClient.processModerationQueue(accessToken, limit);
}

export function reviewMedia(
  mediaId: string,
  payload: Parameters<typeof mediaClient.reviewMedia>[1],
  accessToken: string
): Promise<MediaAssetRecord> {
  return mediaClient.reviewMedia(mediaId, payload, accessToken).then((asset) => {
    if (asset.id !== mediaId || asset.state !== payload.decision) throw new Error("Missing media receipt");
    return asset;
  });
}

export function fetchMemberTimeline(
  memberId: string,
  accessToken: string,
  limit = 100,
  continuation?: { section: TimelineSection; cursor: string }
): Promise<AdminTimelineResponse> {
  const params = new URLSearchParams();
  params.set("memberId", memberId.trim());
  params.set("limit", String(limit));
  if (continuation) {
    params.set("section", continuation.section);
    params.set("cursor", continuation.cursor);
  }
  return apiRequest<AdminTimelineResponse>(
    `/admin/oversight/timeline?${params.toString()}`,
    { cache: "no-store" },
    accessToken
  );
}

const staffDate = new Intl.DateTimeFormat(staffLocale, {
  year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", second: "2-digit"
});

export function formatDate(iso: string | null): string {
  if (!iso) return staffTools.dateMissing;
  const parsed = new Date(iso);
  return Number.isNaN(parsed.getTime()) ? staffTools.dateMissing : staffDate.format(parsed);
}

export function formatStaffNumber(value: number, precision = 0): string {
  if (!Number.isFinite(value)) return staffTools.numberMissing;
  return value.toLocaleString(staffLocale, {
    minimumFractionDigits: precision, maximumFractionDigits: precision, useGrouping: false
  });
}

// Staff errors can contain document IDs or internal evidence. Select only
// packaged instructions using known status and code pairs.
export function formatUiError(error: unknown, fallback: string): string {
  if (!(error instanceof Error)) return fallback;
  const status = "statusCode" in error ? error.statusCode : "status" in error ? error.status : undefined;
  const code = "code" in error ? error.code : undefined;
  switch (status) {
    case 400: return code === "PAGE_RESTART_REQUIRED" ? staffTools.restart : staffTools.invalid;
    case 422: return staffTools.invalid;
    case 401: return staffTools.expired;
    case 403: return code === "STAFF_ACCESS_UNAVAILABLE" ? staffTools.staffAccess : staffTools.denied;
    case 404: return staffTools.missing;
    case 409:
    case 410:
    case 412: return code === "PAGE_RESTART_REQUIRED" ? staffTools.restart : staffTools.changed;
    case 413: return staffTools.tooLarge;
    case 429: return staffTools.slowDown;
    default: return fallback;
  }
}

// --- Verification ---

export type VerificationStatus = "pending" | "under_review" | "approved" | "rejected";

export interface VerificationRecord {
  id: string;
  userId: string;
  documentMediaIds: string[];
  documentType: string;
  notes: string | null;
  status: VerificationStatus;
  reviewerUserId: string | null;
  reviewerNotes: string | null;
  reviewedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CursorPageResponse<T> {
  items: T[];
  limit: number;
  nextCursor: string | null;
  total: number;
}

export function listVerifications(
  params: { status?: string; limit?: number; cursor?: string; query?: string; newestFirst?: boolean },
  accessToken: string
): Promise<CursorPageResponse<VerificationRecord>> {
  const qs = new URLSearchParams();
  if (params.status) qs.set("status", params.status);
  if (params.limit != null) qs.set("limit", String(params.limit));
  if (params.cursor) qs.set("cursor", params.cursor);
  if (params.query) qs.set("query", params.query);
  if (params.newestFirst !== undefined) qs.set("newestFirst", String(params.newestFirst));
  const q = qs.toString();
  return apiRequest<CursorPageResponse<VerificationRecord>>(
    q ? `/admin/oversight/verifications?${q}` : "/admin/oversight/verifications",
    { cache: "no-store" },
    accessToken
  ).then((page) => {
    if (!Array.isArray(page?.items) || !Number.isSafeInteger(page.total) || page.total < page.items.length ||
        !Number.isInteger(page.limit) || page.limit < 1 || page.limit > 100 || page.items.length > page.limit ||
        (page.nextCursor !== null && !nonBlankText(page.nextCursor)) ||
        !page.items.every(isVerification)) {
      throw new Error("Invalid verification queue");
    }
    return page;
  });
}

function nonBlankText(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isVerification(record: VerificationRecord): boolean {
  // The queue can show requests without evidence. Never manufacture a missing
  // member, document ID or reviewer from a partial response.
  return nonBlankText(record?.id) && nonBlankText(record.userId) && nonBlankText(record.documentType) &&
    Array.isArray(record.documentMediaIds) && record.documentMediaIds.every(nonBlankText) &&
    new Set(record.documentMediaIds).size === record.documentMediaIds.length &&
    ["pending", "under_review", "approved", "rejected"].includes(record.status) &&
    nonBlankText(record.createdAt) && nonBlankText(record.updatedAt) &&
    (record.notes === null || typeof record.notes === "string") &&
    (record.reviewerNotes === null || typeof record.reviewerNotes === "string") &&
    (record.reviewerUserId === null || nonBlankText(record.reviewerUserId)) &&
    (record.reviewedAt === null || nonBlankText(record.reviewedAt));
}

export function reviewVerification(
  requestId: string,
  payload: { decision: "approved" | "rejected"; notes?: string },
  accessToken: string
): Promise<VerificationRecord> {
  return apiRequest<VerificationRecord>(
    `/admin/oversight/verifications/${requestId}/review`,
    {
      method: "POST",
      body: JSON.stringify(payload)
    },
    accessToken
  ).then((record) => {
    if (!isVerification(record) || record.id !== requestId || record.status !== payload.decision ||
        !record.reviewerUserId || !record.reviewedAt) {
      throw new Error("Missing verification receipt");
    }
    return record;
  });
}
