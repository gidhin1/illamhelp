import { staffTools, staffLocale } from "@illamhelp/shared-types/messages/staffTools";
import {
  createSessionExpiry, isSafetyReportTime, safeResponseMessage, SAFETY_REASONS, SAFETY_SUBJECTS, safetySubjectError,
  type SafetyReportReason, type SafetySubjectType
} from "@illamhelp/shared-types";
import { createMediaClient, type ModerationDetails, type ModerationProcessResult, type ModerationQueuePage } from "@illamhelp/media-client";

export type AppRole = "both" | "seeker" | "provider" | "admin" | "support";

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
    status: string;
    createdAt: string;
    resolvedAt: string | null;
  }>;
  consentGrants: Array<{
    id: string;
    ownerUserId: string;
    granteeUserId: string;
    grantedFields: string[];
    status: string;
    grantedAt: string;
    expiresAt: string | null;
    revokedAt: string | null;
  }>;
  auditEvents: Array<{
    id: string;
    eventType: string;
    actorUserId: string | null;
    targetUserId: string | null;
    metadata: { verified?: boolean };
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
  const deny = accessToken && path.startsWith("/admin/") && path !== "/admin/oversight/review-access"
    ? staffAccessDenied.capture(accessToken) : undefined;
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

export interface ReviewAccess {
  moderation: boolean;
  verification: boolean;
  assignment: boolean;
  badge: boolean;
  safetyLead: boolean;
  safety: boolean;
}

export async function getReviewAccess(accessToken: string): Promise<ReviewAccess> {
  const access = await apiRequest<ReviewAccess>("/admin/oversight/review-access", { cache: "no-store" }, accessToken);
  if (typeof access?.moderation !== "boolean" || typeof access.verification !== "boolean" ||
      typeof access.assignment !== "boolean" || typeof access.badge !== "boolean" ||
      typeof access.safetyLead !== "boolean" || typeof access.safety !== "boolean") {
    throw new Error("Invalid review access");
  }
  const { moderation, verification, assignment, badge, safetyLead, safety } = access;
  return { moderation, verification, assignment, badge, safetyLead, safety };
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

export type AssignedVerification = VerificationRecord & { assignmentId: string };
export interface VerificationAssignment {
  id: string;
  createdAt: string;
  revision: string;
  assignedVerifier: string | null;
}

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const validId = (value: unknown): value is string => typeof value === "string" && uuid.test(value);

function validAssignment(row: VerificationAssignment) {
  return validId(row?.id) && validId(row.revision) && Object.keys(row).length === 4 && nonBlankText(row.createdAt) &&
    Number.isFinite(Date.parse(row.createdAt)) &&
    (row.assignedVerifier === null || nonBlankText(row.assignedVerifier));
}

export async function listAssignments(accessToken: string, cursor?: string) {
  const params = new URLSearchParams({ limit: "20" });
  if (cursor) params.set("cursor", cursor);
  const page = await apiRequest<Omit<CursorPageResponse<VerificationAssignment>, "total">>(
    `/admin/oversight/assignments?${params}`, { cache: "no-store" }, accessToken);
  if (!Array.isArray(page?.items) || !Number.isInteger(page.limit) || page.limit < 1 || page.limit > 20 ||
      page.items.length > page.limit || !page.items.every(validAssignment) ||
      new Set(page.items.map(item => item.id)).size !== page.items.length ||
      (page.nextCursor !== null && !nonBlankText(page.nextCursor))) throw new Error("Invalid assignment queue");
  return page;
}

export async function assignVerifier(id: string, verifier: string, revision: string, accessToken: string) {
  if (!validId(id) || !validId(revision) || !nonBlankText(verifier)) throw new Error("Invalid assignment");
  const result = await apiRequest<VerificationAssignment>(`/admin/oversight/assignments/${id}`, {
    method: "POST", body: JSON.stringify({ verifier, revision })
  }, accessToken);
  if (!validAssignment(result) || result.id !== id || result.revision === revision ||
      result.assignedVerifier?.toLowerCase() !== verifier.toLowerCase()) throw new Error("Missing assignment receipt");
  return result;
}

export function listVerifications(
  params: { status?: string; limit?: number; cursor?: string; query?: string; newestFirst?: boolean },
  accessToken: string
): Promise<CursorPageResponse<AssignedVerification>> {
  const qs = new URLSearchParams();
  if (params.status) qs.set("status", params.status);
  if (params.limit != null) qs.set("limit", String(params.limit));
  if (params.cursor) qs.set("cursor", params.cursor);
  if (params.query) qs.set("query", params.query);
  if (params.newestFirst !== undefined) qs.set("newestFirst", String(params.newestFirst));
  const q = qs.toString();
  return apiRequest<CursorPageResponse<AssignedVerification>>(
    q ? `/admin/oversight/verifications?${q}` : "/admin/oversight/verifications",
    { cache: "no-store" },
    accessToken
  ).then((page) => {
    if (!Array.isArray(page?.items) || !Number.isSafeInteger(page.total) || page.total < page.items.length ||
        !Number.isInteger(page.limit) || page.limit < 1 || page.limit > 100 || page.items.length > page.limit ||
        (page.nextCursor !== null && !nonBlankText(page.nextCursor)) ||
        !page.items.every(row => isVerification(row) && validId(row.assignmentId))) {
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

export async function reviewVerification(
  requestId: string,
  payload: {
    decision: "approved" | "rejected";
    notes?: string;
    assignmentId: string;
    reviewedVideos?: { mediaId: string; reviewedSha256: string }[];
  },
  accessToken: string
): Promise<VerificationRecord> {
  if (!validId(payload.assignmentId)) throw new Error("Missing review assignment");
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

// --- Safety reports ---

export type SafetyQueue = "assignment" | "mine";
export interface SafetyCase {
  id: string;
  createdAt: string;
  revision: string;
  subjectType: SafetySubjectType;
  reason: SafetyReportReason;
  status: "received" | "in_review" | "escalated";
  assignee: string | null;
}
export interface SafetyDetails {
  subjectId: string;
  details: string | null;
}
export const safetyDecisions = ["escalate", "resolved", "referred", "duplicate", "insufficient_information"] as const;
export type SafetyDecision = typeof safetyDecisions[number];

export function validResponder(name: unknown): name is string {
  return nonBlankText(name) && name === name.trim() && name.length <= 120 && !/[\p{Cs}\p{Cc}]/u.test(name);
}

function validSafetyCase(row: SafetyCase, queue: SafetyQueue) {
  return validId(row?.id) && validId(row.revision) && Object.keys(row).length === 7 &&
    isSafetyReportTime(row.createdAt) &&
    SAFETY_SUBJECTS.some(({ value }) => value === row.subjectType) &&
    SAFETY_REASONS.some(({ value }) => value === row.reason) &&
    ["received", "in_review", "escalated"].includes(row.status) &&
    (row.assignee === null || (queue === "assignment" && validResponder(row.assignee)));
}

export async function listSafetyCases(queue: SafetyQueue, accessToken: string, cursor?: string) {
  const params = new URLSearchParams({ queue, limit: "20" });
  if (cursor) params.set("cursor", cursor);
  const page = await apiRequest<Omit<CursorPageResponse<SafetyCase>, "total">>(
    `/admin/oversight/safety?${params}`, { cache: "no-store" }, accessToken);
  if (!Array.isArray(page?.items) || Object.keys(page).length !== 3 || !Number.isInteger(page.limit) ||
      page.limit < 1 || page.limit > 20 || page.items.length > page.limit ||
      !page.items.every(row => validSafetyCase(row, queue)) ||
      new Set(page.items.map(row => row.id)).size !== page.items.length ||
      (page.nextCursor !== null && (typeof page.nextCursor !== "string" ||
        !/^[a-zA-Z0-9_-]{1,256}$/.test(page.nextCursor) || page.nextCursor === cursor))) {
    throw new Error("Invalid safety queue");
  }
  return page;
}

function safetyPost<T>(item: SafetyCase, action: "assign" | "open" | "decide",
  accessToken: string, payload: { responder: string } | { decision: SafetyDecision } | null = null) {
  if (!validId(item.id) || !validId(item.revision)) throw new Error("Invalid safety case");
  return apiRequest<T>(`/admin/oversight/safety/${item.id}/${action}`, {
    method: "POST", cache: "no-store", body: JSON.stringify({ revision: item.revision, ...payload })
  }, accessToken);
}

export async function assignSafetyCase(item: SafetyCase, responder: string, accessToken: string) {
  if (!validResponder(responder)) throw new Error("Invalid responder");
  const result = await safetyPost(item, "assign", accessToken, { responder });
  if (result !== undefined) throw new Error("Unconfirmed assignment");
}

export async function openSafetyCase(item: SafetyCase, accessToken: string): Promise<SafetyDetails> {
  const result = await safetyPost<SafetyDetails>(item, "open", accessToken);
  if (!nonBlankText(result?.subjectId) || result.subjectId !== result.subjectId.trim() ||
      safetySubjectError(item.subjectType, result.subjectId) || Object.keys(result).length !== 2 ||
      (result.details !== null && (typeof result.details !== "string" || result.details.length > 500))) {
    throw new Error("Invalid safety details");
  }
  return { subjectId: result.subjectId, details: result.details?.trim() ? result.details : null };
}

export async function decideSafetyCase(item: SafetyCase, decision: SafetyDecision, accessToken: string) {
  if (!safetyDecisions.includes(decision)) throw new Error("Invalid safety decision");
  const result = await safetyPost(item, "decide", accessToken, { decision });
  if (result !== undefined) throw new Error("Unconfirmed decision");
}
