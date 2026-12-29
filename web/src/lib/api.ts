import { checkedAddressReceipt, type JobAddress, type JobAddressChoice } from "@illamhelp/shared-types";
import { isEmailVerificationReceipt, type EmailVerificationReceipt, type RegistrationRequest } from "@illamhelp/shared-types/registration";
import {
  checkedJobPost, checkedMemberBlock, checkedSafetyReport, checkedSafetyReportPage, checkedVerification, contactShareStatus,
  checkUnreadCount, memberCommands, profileEditCount, safeResponseMessage,
  type ProfileContactKey, type ProfilePatch, type ProfileSharingPage, type SafetyReportInput
} from "@illamhelp/shared-types";
import { peoplePath, type PeopleMode, type PeopleQuery, type DirectoryMember, type RelationshipSection } from "@illamhelp/shared-types";
import { readApplicants, readJobInventory, type JobListSection, type JobFilters } from "@illamhelp/shared-types";
import { CONFIRMED_LOGIN_HEADER, hostedMarkerFor } from "./member-session";
import { captureMemberExpiry } from "./session-expiry";
import { captureAnalytics } from "./analytics";

export type UserType = "seeker" | "provider" | "both";
export type AppRole = "both" | "seeker" | "provider" | "admin" | "support";

export type ConsentField = "phone" | "alternate_phone" | "email" | "full_address";
export const CONSENT_FIELDS: ConsentField[] = [
  "phone",
  "alternate_phone",
  "email",
  "full_address"
];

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
  userType: UserType;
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
  roles: AppRole[];
  userType: UserType;
  tokenSubject: string;
}

export interface JobRecord {
  id: string;
  seekerUserId: string;
  category: string;
  title: string;
  description: string;
  locationText: string;
  locationLatitude: number | null;
  locationLongitude: number | null;
  seekerRating: number | null;
  visibility: "public" | "connections_only";
  status:
  | "posted"
  | "accepted"
  | "in_progress"
  | "completed"
  | "payment_done"
  | "payment_received"
  | "closed"
  | "cancelled";
  assignedProviderUserId: string | null;
  bookingPaused?: boolean;
  acceptedApplicationId: string | null;
  assignmentRevokeUntil: string | null;
  serverNow: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface JobApplicationRecord {
  id: string;
  jobId: string;
  providerUserId: string;
  status: "applied" | "shortlisted" | "accepted" | "rejected" | "withdrawn" | "cancelled";
  message: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ConnectionRecord {
  invitationId: string;
  id: string;
  userAId: string;
  userBId: string;
  requestedByUserId: string;
  status: "pending" | "accepted" | "declined" | "blocked";
  requestedAt: string;
  decidedAt: string | null;
}


export interface ProfileRecord {
  userId: string;
  editToken?: string | null;
  firstName: string;
  lastName: string | null;
  displayName: string;
  city: string | null;
  area: string | null;
  serviceCategories: string[];
  ratingAverage: number | null;
  ratingCount: number;
  verified: boolean;
  contact: {
    email: string | null;
    phone: string | null;
    alternatePhone: string | null;
    fullAddress: string | null;
    emailMasked: string | null;
    phoneMasked: string | null;
  };
  visibility: {
    email: boolean;
    phone: boolean;
    alternatePhone: boolean;
    fullAddress: boolean;
  };
}

export interface AccessRequestRecord {
  id: string;
  requesterUserId: string;
  ownerUserId: string;
  connectionId: string;
  requestedFields: ConsentField[];
  purpose: string;
  status: "pending" | "approved" | "rejected" | "cancelled" | "closed";
  createdAt: string;
  resolvedAt: string | null;
}

export interface ConsentGrantRecord {
  id: string;
  accessRequestId: string | null;
  ownerUserId: string;
  granteeUserId: string;
  connectionId: string;
  grantedFields: ConsentField[];
  purpose: string;
  status: "active" | "revoked" | "expired";
  grantedAt: string;
  expiresAt: string | null;
  revokedAt: string | null;
  revokeReason: string | null;
}

export type MediaKind = "image" | "video";
export type MediaPurpose = "profile" | "job" | "verification_document";
export type MediaState =
  | "uploaded"
  | "scanning"
  | "ai_reviewed"
  | "human_review_pending"
  | "approved"
  | "rejected"
  | "appeal_pending"
  | "appeal_resolved";

export interface MediaAssetRecord {
  id: string;
  ownerUserId: string;
  profileUserId: string | null;
  jobId: string | null;
  kind: MediaKind;
  purpose: MediaPurpose;
  bucketName: string;
  objectKey: string;
  contentType: string;
  fileSizeBytes: number;
  checksumSha256: string;
  state: MediaState;
  createdAt: string;
  updatedAt: string;
  rejectionReasonCode?: string | null;
  rejectionMessage?: string | null;
  appealEligible?: boolean;
}

export interface UploadTicketRecord {
  mediaId: string;
  bucketName: string;
  objectKey: string;
  uploadUrl: string;
  expiresAt: string;
  requiredHeaders: Record<string, string>;
}

export interface PublicMediaAssetRecord {
  id: string;
  ownerUserId: string;
  profileUserId: string | null;
  jobId: string | null;
  kind: MediaKind;
  purpose: MediaPurpose;
  contentType: string;
  fileSizeBytes: number;
  state: MediaState;
  createdAt: string;
  updatedAt: string;
  downloadUrl: string;
  downloadUrlExpiresAt: string;
}

const API_BASE_URL =
  process.env.NEXT_PUBLIC_API_BASE_URL?.replace(/\/$/, "") ??
  "http://localhost:4000/api";


export async function requestAccountDeletion(text: string, accessToken: string, confirmedLogin?: string | null): Promise<{ accepted: boolean }> {
  const headers = confirmedHeaders(accessToken, confirmedLogin);
  const receipt = await apiRequest<{ accepted: boolean }>(
    "/auth/account-deletion", { method: "POST", headers, body: JSON.stringify({ text }) }, accessToken
  );
  if (receipt?.accepted !== true) throw new Error("Missing deletion receipt");
  return receipt;
}

async function apiRequest<T>(
  path: string,
  options: RequestInit = {},
  accessToken?: string
): Promise<T> {
  const consentWrite = path.startsWith("/consent/") && path !== "/consent/can-view";
  if (options.method === "POST" && (consentWrite || path === "/jobs" || path.startsWith("/jobs/") || path.startsWith("/connections/"))) {
    return sendMemberCommand<T>(path, options, accessToken);
  }
  return sendRequest<T>(path, options, accessToken);
}

async function sendMemberCommand<T>(
  path: string, options: RequestInit, accessToken?: string, checkReceipt?: (result: T) => T
): Promise<T> {
  const requireLogin = memberCommands.captureLogin();
  const guard = path === "/jobs" || path.startsWith("/jobs/")
    ? (await import("@illamhelp/shared-types/job-wording")).requireJobWording : undefined;
  requireLogin();
  guard?.();
  return memberCommands.send(path, String(options.body ?? ""), () => crypto.randomUUID(), async key => {
    guard?.();
    const headers = new Headers(options.headers);
    headers.set("Idempotency-Key", key);
    const result = await sendRequest<T>(path, { ...options, headers }, accessToken);
    return checkReceipt ? checkReceipt(result) : result;
  });
}

async function sendRequest<T>(path: string, options: RequestInit, accessToken?: string, expectedStatus?: number): Promise<T> {
  const headers = new Headers(options.headers ?? {});
  if (!headers.has("Content-Type") && options.body) {
    headers.set("Content-Type", "application/json");
  }
  const managed = hostedMarkerFor(accessToken);
  if (managed) {
    headers.set(CONFIRMED_LOGIN_HEADER, managed);
  } else if (accessToken) {
    headers.set("Authorization", `Bearer ${accessToken}`);
  }

  const expire = accessToken ? captureMemberExpiry(accessToken) : undefined;
  const response = await fetch(`${managed ? "/api/member" : API_BASE_URL}${path}`, {
    ...options,
    cache: "no-store",
    signal: options.signal ?? AbortSignal.timeout(30_000),
    headers
  });

  if (!response.ok) {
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

  if (expectedStatus !== undefined && response.status !== expectedStatus) throw new Error();
  if (response.status === 204) {
    return undefined as T;
  }

  return (await response.json()) as T;
}

export function register(payload: RegistrationRequest<"web">): Promise<EmailVerificationReceipt> {
  const trackEvent = captureAnalytics();
  return sendRequest<unknown>("/auth/register", {
    method: "POST",
    body: JSON.stringify(payload)
  }, undefined, 202).then((receipt) => {
    if (!isEmailVerificationReceipt(receipt)) throw new Error();
    trackEvent("signup_completed", {
      surface: "web",
      method: "password",
      user_type: "both"
    });
    return receipt;
  });
}

export function login(payload: {
  username: string;
  password: string;
}): Promise<AuthSessionResponse> {
  const trackEvent = captureAnalytics();
  return apiRequest<AuthSessionResponse>("/auth/login", {
    method: "POST",
    body: JSON.stringify(payload)
  }).then((session) => {
    trackEvent("login_completed", {
      surface: "web",
      method: "password"
    });
    return session;
  });
}

export function authMe(accessToken: string): Promise<AuthenticatedUser> {
  return apiRequest<AuthenticatedUser>("/auth/me", {}, accessToken);
}

export function refreshSession(refreshToken: string): Promise<AuthSessionResponse> {
  return apiRequest<AuthSessionResponse>("/auth/refresh", {
    method: "POST",
    body: JSON.stringify({ refreshToken })
  });
}

export function logoutSession(refreshToken: string): Promise<{ success: boolean }> {
  return apiRequest<{ success: boolean }>("/auth/logout", {
    method: "POST",
    body: JSON.stringify({ refreshToken })
  });
}

export interface CursorPageResponse<T> {
  items: T[];
  limit: number;
  nextCursor: string | null;
}

export function getJob(jobId: string, accessToken: string): Promise<JobRecord> {
  return apiRequest<JobRecord>(`/jobs/${encodeURIComponent(jobId)}`, {}, accessToken);
}

export function getJobAddress(jobId: string, accessToken: string, signal: AbortSignal): Promise<JobAddress> {
  return apiRequest<JobAddress>(`/jobs/${encodeURIComponent(jobId)}/address`, {
    cache: "no-store", signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)])
  }, accessToken);
}

export function changeJobAddressSharing(jobId: string, choice: JobAddressChoice, accessToken: string): Promise<JobAddress> {
  const { applicationId, shared, revision } = choice;
  return sendMemberCommand<JobAddress>(
    `/jobs/${encodeURIComponent(jobId)}/address`,
    { method: "POST", body: JSON.stringify({ applicationId, shared, revision }) },
    accessToken,
    result => checkedAddressReceipt(jobId, choice, result)
  );
}

export function listJobInventory(section: JobListSection, accessToken: string, filters: JobFilters = {}, cursor?: string, signal?: AbortSignal) {
  return readJobInventory(section, filters, cursor, <T>(path: string) => apiRequest<T>(path, { signal }, accessToken));
}

export function createJob(
  payload: {
    category: string;
    title: string;
    description: string;
    locationText: string;
    locationLabel?: string;
    visibility: "public" | "connections_only";
  },
  accessToken: string
): Promise<JobRecord> {
  const trackEvent = captureAnalytics();
  return sendMemberCommand<JobRecord>(
    "/jobs",
    {
      method: "POST",
      body: JSON.stringify(payload)
    },
    accessToken,
    job => checkedJobPost(job, payload)
  ).then((job) => {
    trackEvent("job_created", {
      surface: "web",
      visibility: payload.visibility
    });
    return job;
  });
}

export function applyToJob(
  jobId: string,
  payload: { message?: string },
  accessToken: string
): Promise<JobApplicationRecord> {
  const trackEvent = captureAnalytics();
  return apiRequest<JobApplicationRecord>(
    `/jobs/${jobId}/apply`,
    {
      method: "POST",
      body: JSON.stringify(payload)
    },
    accessToken
  ).then((application) => {
    trackEvent("job_applied", {
      surface: "web"
    });
    return application;
  });
}

export function listJobApplications(
  jobId: string,
  accessToken: string,
  cursor?: string,
  signal?: AbortSignal,
  shortlistedOnly = false
) {
  return readApplicants<JobApplicationRecord>(jobId, cursor, <T>(path: string) =>
    apiRequest<T>(path, { signal }, accessToken), shortlistedOnly);
}

export function setJobApplicationShortlisted(
  applicationId: string,
  shortlisted: boolean,
  accessToken: string
): Promise<JobApplicationRecord> {
  return apiRequest<JobApplicationRecord>(
    `/jobs/applications/${encodeURIComponent(applicationId)}/${shortlisted ? "shortlist" : "unshortlist"}`,
    { method: "POST" },
    accessToken
  );
}

export function acceptJobApplication(
  applicationId: string,
  accessToken: string
): Promise<JobApplicationRecord> {
  return apiRequest<JobApplicationRecord>(
    `/jobs/applications/${applicationId}/accept`,
    {
      method: "POST"
    },
    accessToken
  );
}

export function rejectJobApplication(
  applicationId: string,
  payload: { reason?: string },
  accessToken: string
): Promise<JobApplicationRecord> {
  return apiRequest<JobApplicationRecord>(
    `/jobs/applications/${applicationId}/reject`,
    {
      method: "POST",
      body: JSON.stringify(payload)
    },
    accessToken
  );
}

export function withdrawJobApplication(
  applicationId: string,
  accessToken: string
): Promise<JobApplicationRecord> {
  return apiRequest<JobApplicationRecord>(
    `/jobs/applications/${applicationId}/withdraw`,
    {
      method: "POST"
    },
    accessToken
  );
}

export function startBooking(jobId: string, accessToken: string): Promise<JobRecord> {
  return apiRequest<JobRecord>(
    `/jobs/${jobId}/booking/start`,
    {
      method: "POST"
    },
    accessToken
  );
}

export function completeBooking(jobId: string, accessToken: string): Promise<JobRecord> {
  return apiRequest<JobRecord>(
    `/jobs/${jobId}/booking/complete`,
    {
      method: "POST"
    },
    accessToken
  );
}

export function markPaymentDone(jobId: string, accessToken: string): Promise<JobRecord> {
  return apiRequest<JobRecord>(
    `/jobs/${jobId}/booking/payment-done`,
    {
      method: "POST"
    },
    accessToken
  );
}

export function markPaymentReceived(jobId: string, accessToken: string): Promise<JobRecord> {
  return apiRequest<JobRecord>(
    `/jobs/${jobId}/booking/payment-received`,
    {
      method: "POST"
    },
    accessToken
  );
}

export function closeBooking(jobId: string, accessToken: string): Promise<JobRecord> {
  return apiRequest<JobRecord>(
    `/jobs/${jobId}/booking/close`,
    {
      method: "POST"
    },
    accessToken
  );
}

export function revokeJobAssignment(
  jobId: string,
  payload: { applicationId: string; reason?: string },
  accessToken: string
): Promise<JobRecord> {
  return apiRequest<JobRecord>(
    `/jobs/${jobId}/booking/revoke-assignment`,
    {
      method: "POST",
      body: JSON.stringify(payload)
    },
    accessToken
  );
}

export function cancelBooking(
  jobId: string,
  payload: { applicationId: string | null; reason?: string },
  accessToken: string
): Promise<JobRecord> {
  return apiRequest<JobRecord>(
    `/jobs/${jobId}/booking/cancel`,
    {
      method: "POST",
      body: JSON.stringify(payload)
    },
    accessToken
  );
}

export function listConnections(
  accessToken: string,
  pagination?: { limit?: number; cursor?: string }
): Promise<CursorPageResponse<ConnectionRecord>> {
  const params = new URLSearchParams();
  if (pagination?.limit != null) {
    params.set("limit", String(pagination.limit));
  }
  if (pagination?.cursor) {
    params.set("cursor", pagination.cursor);
  }
  const query = params.toString();
  const path = query ? `/connections?${query}` : "/connections";
  return apiRequest<CursorPageResponse<ConnectionRecord>>(path, {}, accessToken);
}

export function requestConnection(
  { targetUserId }: { targetUserId: string },
  accessToken: string,
  source: "profile" | "search" = "profile"
): Promise<ConnectionRecord> {
  const trackEvent = captureAnalytics();
  return apiRequest<ConnectionRecord>(
    "/connections/request",
    {
      method: "POST",
      body: JSON.stringify({ targetUserId })
    },
    accessToken
  ).then((connection) => {
    trackEvent("connection_requested", { surface: "web", source });
    return connection;
  });
}

export function searchPeople(mode: PeopleMode, query: PeopleQuery, accessToken: string, cursor?: string, signal?: AbortSignal) {
  return apiRequest<CursorPageResponse<DirectoryMember>>(peoplePath(mode, query, cursor), { signal }, accessToken);
}

export type PeopleRelationship = ConnectionRecord & Pick<DirectoryMember, "displayName" | "locationLabel" | "serviceCategories">;

export function relationshipPage(section: RelationshipSection, accessToken: string, cursor?: string, signal?: AbortSignal) {
  return apiRequest<CursorPageResponse<PeopleRelationship>>(peoplePath(section, {}, cursor), { signal }, accessToken);
}

export function acceptConnection(
  invitationId: string,
  accessToken: string
): Promise<ConnectionRecord> {
  const trackEvent = captureAnalytics();
  return apiRequest<ConnectionRecord>(
    `/connections/${invitationId}/accept`,
    {
      method: "POST"
    },
    accessToken
  ).then((connection) => {
    trackEvent("connection_accepted", {
      surface: "web"
    });
    return connection;
  });
}

export function declineConnection(
  invitationId: string,
  accessToken: string
): Promise<ConnectionRecord> {
  return apiRequest<ConnectionRecord>(
    `/connections/${invitationId}/decline`,
    {
      method: "POST"
    },
    accessToken
  );
}

export function blockConnection(
  connectionId: string,
  accessToken: string
): Promise<ConnectionRecord> {
  return apiRequest<ConnectionRecord>(
    `/connections/${connectionId}/block`,
    {
      method: "POST"
    },
    accessToken
  );
}

function confirmedHeaders(accessToken: string, hostedLogin?: string | null) {
  const headers = new Headers();
  const marker = hostedMarkerFor(accessToken);
  if (marker && marker !== hostedLogin) throw new Error("Missing login confirmation");
  return headers;
}

export async function listSafetyReports(accessToken: string, hostedLogin: string | null, cursor: string | null,
  signal?: AbortSignal) {
  const headers = confirmedHeaders(accessToken, hostedLogin);
  if (cursor) headers.set("X-Report-Cursor", cursor);
  return checkedSafetyReportPage(await sendRequest("/safety/reports", {
    method: "GET", cache: "no-store", headers,
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(30_000)]) : undefined
  }, accessToken));
}

function safetyCommand<T>(
  path: "/people/block" | "/safety/reports",
  payload: { targetUserId: string } | SafetyReportInput,
  check: (receipt: unknown) => T,
  accessToken: string,
  hostedLogin?: string | null
) {
  const body = JSON.stringify(payload);
  return memberCommands.send(path, body, () => crypto.randomUUID(), async key => {
    const headers = confirmedHeaders(accessToken, hostedLogin);
    headers.set("Idempotency-Key", key);
    // An incomplete receipt is an uncertain outcome. Keep the key for retry.
    return check(await sendRequest(path, { method: "POST", headers, body }, accessToken));
  });
}

export function blockMember(targetUserId: string, accessToken: string, hostedLogin?: string | null) {
  return safetyCommand("/people/block", { targetUserId }, checkedMemberBlock, accessToken, hostedLogin);
}

export function reportSafetyConcern(input: SafetyReportInput, accessToken: string, hostedLogin?: string | null) {
  return safetyCommand("/safety/reports", input, checkedSafetyReport, accessToken, hostedLogin);
}

export function getMyProfile(accessToken: string): Promise<ProfileRecord> {
  return apiRequest<ProfileRecord>("/profiles/me", { cache: "no-store" }, accessToken);
}

export function getProfileByUserId(
  targetUserId: string,
  accessToken: string,
  signal?: AbortSignal
): Promise<ProfileRecord> {
  return apiRequest<ProfileRecord>(
    `/profiles/${encodeURIComponent(targetUserId)}`,
    { cache: "no-store", signal },
    accessToken
  );
}

export interface DashboardResponse {
  profile: ProfileRecord;
  metrics: {
    totalJobs: number;
    totalConnections: number;
    pendingConnections: number;
    consentRequests: number;
    activeConsentGrants: number;
    totalMedia: number;
  };
  recentJobs: Array<{
    id: string;
    title: string;
    category: string;
    status: string;
    locationText: string;
    createdAt: string;
  }>;
}

export function getMyDashboard(accessToken: string): Promise<DashboardResponse> {
  return apiRequest<DashboardResponse>("/profiles/me/dashboard", { cache: "no-store" }, accessToken);
}

export function getProfileSharingImpact(
  fields: ProfileContactKey[], accessToken: string, cursor?: string, signal?: AbortSignal
): Promise<ProfileSharingPage> {
  const query = new URLSearchParams({ fields: fields.join(",") });
  if (cursor) query.set("cursor", cursor);
  return apiRequest(`/profiles/me/sharing-impact?${query}`, { cache: "no-store", signal }, accessToken);
}

export function updateMyProfile(
  payload: ProfilePatch,
  accessToken: string
): Promise<ProfileRecord> {
  const trackEvent = captureAnalytics();
  return apiRequest<ProfileRecord>(
    "/profiles/me",
    {
      method: "PATCH",
      body: JSON.stringify(payload)
    },
    accessToken
  ).then((profile) => {
    trackEvent("profile_updated", {
      surface: "web",
      fields_changed_count: profileEditCount(payload)
    });
    return profile;
  });
}

export function listConsentRequests(accessToken: string): Promise<AccessRequestRecord[]> {
  return listConsentRequestsPage(accessToken).then(page => page.items);
}

export function listConsentRequestsPage(accessToken: string, cursor?: string): Promise<CursorPageResponse<AccessRequestRecord>> {
  const query = cursor ? `?cursor=${encodeURIComponent(cursor)}` : "";
  return apiRequest<CursorPageResponse<AccessRequestRecord>>(`/consent/requests${query}`, {}, accessToken);
}

export function listConsentGrants(accessToken: string): Promise<ConsentGrantRecord[]> {
  return listConsentGrantsPage(accessToken).then(page => page.items);
}

export function listConsentGrantsPage(accessToken: string, cursor?: string): Promise<CursorPageResponse<ConsentGrantRecord>> {
  const query = cursor ? `?cursor=${encodeURIComponent(cursor)}` : "";
  return apiRequest<CursorPageResponse<ConsentGrantRecord>>(`/consent/grants${query}`, {}, accessToken);
}

export function requestConsentAccess(
  payload: {
    ownerUserId: string;
    connectionId: string;
    requestedFields: ConsentField[];
    purpose: string;
  },
  accessToken: string
): Promise<AccessRequestRecord> {
  const trackEvent = captureAnalytics();
  return apiRequest<AccessRequestRecord>(
    "/consent/request-access",
    {
      method: "POST",
      body: JSON.stringify(payload)
    },
    accessToken
  ).then((request) => {
    if (request.status !== "pending") return request;
    trackEvent("consent_requested", {
      surface: "web",
      field_count: payload.requestedFields.length
    });
    return request;
  });
}

export function resolveConsentRequest(
  requestId: string,
  decision: "decline" | "withdraw",
  accessToken: string
): Promise<AccessRequestRecord> {
  return apiRequest<AccessRequestRecord>(
    `/consent/${requestId}/${decision}`,
    { method: "POST", body: "{}" },
    accessToken
  );
}

export function grantConsent(
  requestId: string,
  payload: {
    grantedFields: ConsentField[];
    expiresAt?: string;
    purpose: string;
  },
  accessToken: string
): Promise<ConsentGrantRecord> {
  const trackEvent = captureAnalytics();
  return apiRequest<ConsentGrantRecord>(
    `/consent/${requestId}/grant`,
    {
      method: "POST",
      body: JSON.stringify(payload)
    },
    accessToken
  ).then((grant) => {
    if (contactShareStatus(grant, Date.now()) !== "active") return grant;
    trackEvent("consent_granted", {
      surface: "web",
      field_count: payload.grantedFields.length
    });
    return grant;
  });
}

export function revokeConsent(
  grantId: string,
  payload: { reason: string },
  accessToken: string
): Promise<ConsentGrantRecord> {
  const trackEvent = captureAnalytics();
  return apiRequest<ConsentGrantRecord>(
    `/consent/${grantId}/revoke`,
    {
      method: "POST",
      body: JSON.stringify(payload)
    },
    accessToken
  ).then((grant) => {
    trackEvent("consent_revoked", {
      surface: "web"
    });
    return grant;
  });
}

export function canViewConsent(
  payload: {
    ownerUserId: string;
    field: ConsentField;
  },
  accessToken: string
): Promise<{ allowed: boolean }> {
  return apiRequest<{ allowed: boolean }>(
    "/consent/can-view",
    {
      method: "POST",
      body: JSON.stringify(payload)
    },
    accessToken
  );
}

export async function listOwnJobMedia(jobId: string, accessToken: string): Promise<MediaAssetRecord[]> {
  const { mediaClient } = await import("./media-client");
  return mediaClient.listOwnJobMedia(jobId, accessToken);
}

export function listMyMedia(accessToken: string): Promise<MediaAssetRecord[]> {
  return listMyMediaPage(accessToken).then(page => page.items);
}

export async function requestMediaReview(mediaId: string, accessToken: string): Promise<MediaAssetRecord> {
  const { mediaClient } = await import("./media-client");
  return mediaClient.requestMediaReview(mediaId, accessToken);
}

export async function listMyMediaPage(accessToken: string, cursor?: string): Promise<CursorPageResponse<MediaAssetRecord>> {
  const { mediaClient } = await import("./media-client");
  return mediaClient.listMyMediaPage(accessToken, cursor);
}

export function listPublicApprovedMedia(ownerUserId: string, accessToken: string): Promise<PublicMediaAssetRecord[]> {
  return listPublicApprovedMediaPage(ownerUserId, accessToken).then(page => page.items);
}

export async function listPublicApprovedMediaPage(
  ownerUserId: string,
  accessToken: string,
  cursor?: string
): Promise<CursorPageResponse<PublicMediaAssetRecord>> {
  const { mediaClient } = await import("./media-client");
  return mediaClient.listProfileMediaPage(ownerUserId, accessToken, cursor);
}

export async function createMediaUploadTicket(
  payload: {
    kind: MediaKind;
    contentType: string;
    fileSizeBytes: number;
    checksumSha256: string;
    originalFileName: string;
    purpose: MediaPurpose;
    jobId?: string;
  },
  accessToken: string
): Promise<UploadTicketRecord> {
  const requireLogin = memberCommands.captureLogin();
  const { mediaClient } = await import("./media-client");
  if (payload.purpose === "job") {
    const { requireJobWording } = await import("@illamhelp/shared-types/job-wording");
    requireLogin();
    requireJobWording();
  }
  return mediaClient.createUploadTicket(payload, accessToken);
}

export async function completeMediaUpload(
  mediaId: string,
  payload: { etag?: string },
  accessToken: string
): Promise<MediaAssetRecord> {
  const trackEvent = captureAnalytics();
  const { mediaClient } = await import("./media-client");
  const asset = await mediaClient.completeMediaUpload(mediaId, payload, accessToken);
  if (asset.purpose === "profile") {
    trackEvent("profile_media_uploaded", {
      surface: "web",
      media_kind: asset.kind,
      media_count: 1
    });
  }
  if (asset.purpose === "job") {
    trackEvent("job_media_uploaded", {
      surface: "web",
      media_kind: asset.kind,
      media_count: 1
    });
  }
  return asset;
}

export async function listVerificationDocumentsPage(
  accessToken: string,
  cursor?: string
): Promise<CursorPageResponse<MediaAssetRecord>> {
  const { mediaClient } = await import("./media-client");
  return mediaClient.listVerificationDocumentsPage(accessToken, cursor);
}

export async function listJobMediaPage(
  jobId: string,
  accessToken: string,
  cursor?: string
): Promise<CursorPageResponse<PublicMediaAssetRecord>> {
  const { mediaClient } = await import("./media-client");
  return mediaClient.listJobMediaPage(jobId, accessToken, cursor);
}

export function formatDate(iso: string | null): string {
  if (!iso) {
    return "-";
  }
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) {
    return iso;
  }
  return parsed.toLocaleString();
}

// --- Verification ---

export type VerificationStatus = "pending" | "under_review" | "approved" | "rejected";

interface VerificationDetails {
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

export interface VerificationRecord extends VerificationDetails {
  bookingEligible: boolean;
}

export function submitVerification(
  payload: {
    documentType: string;
    documentMediaIds: string[];
    notes?: string;
  },
  accessToken: string
): Promise<VerificationRecord> {
  const trackEvent = captureAnalytics();
  return apiRequest<VerificationRecord>(
    "/profiles/me/verification",
    {
      method: "POST",
      body: JSON.stringify(payload)
    },
    accessToken
  ).then((record) => {
    checkedVerification(record, payload);
    trackEvent("verification_submitted", {
      surface: "web"
    });
    return record;
  });
}

export async function getMyVerification(accessToken: string): Promise<VerificationRecord | null> {
  const result = await apiRequest<VerificationRecord | null>("/profiles/me/verification", { cache: "no-store" }, accessToken);
  return result === null ? null : checkedVerification(result);
}

export function listVerifications(
  params: { status?: string; limit?: number; cursor?: string },
  accessToken: string
): Promise<CursorPageResponse<VerificationDetails>> {
  const qs = new URLSearchParams();
  if (params.status) qs.set("status", params.status);
  if (params.limit != null) qs.set("limit", String(params.limit));
  if (params.cursor) qs.set("cursor", params.cursor);
  const q = qs.toString();
  return apiRequest<CursorPageResponse<VerificationDetails>>(
    q ? `/admin/oversight/verifications?${q}` : "/admin/oversight/verifications",
    {},
    accessToken
  );
}

export function reviewVerification(
  requestId: string,
  payload: { decision: "approved" | "rejected"; notes?: string },
  accessToken: string
): Promise<VerificationDetails> {
  return apiRequest<VerificationDetails>(
    `/admin/oversight/verifications/${requestId}/review`,
    {
      method: "POST",
      body: JSON.stringify(payload)
    },
    accessToken
  );
}

// --- Notifications ---

export interface NotificationRecord {
  id: string;
  userId: string;
  type: string;
  title: string;
  body: string;
  data: MetadataDto;
  read: boolean;
  readAt: string | null;
  createdAt: string;
}

export interface NotificationListResponse {
  items: NotificationRecord[];
  limit: number;
  nextCursor: string | null;
  unreadCount: number;
}

export function listNotifications(
  params: { unreadOnly?: boolean; limit?: number; cursor?: string },
  accessToken: string,
  signal?: AbortSignal
): Promise<NotificationListResponse> {
  const qs = new URLSearchParams();
  if (params.unreadOnly) qs.set("unreadOnly", "true");
  if (params.limit != null) qs.set("limit", String(params.limit));
  if (params.cursor) qs.set("cursor", params.cursor);
  const q = qs.toString();
  return apiRequest<NotificationListResponse>(
    q ? `/notifications?${q}` : "/notifications",
    { cache: "no-store", signal },
    accessToken
  ).then(checkUnreadCount);
}

export function getUnreadNotificationCount(accessToken: string, signal?: AbortSignal): Promise<{ unreadCount: number }> {
  return apiRequest<{ unreadCount: number }>("/notifications/unread-count", { cache: "no-store", signal }, accessToken)
    .then(checkUnreadCount);
}

export function markNotificationRead(
  notificationId: string,
  accessToken: string,
  signal?: AbortSignal
): Promise<NotificationRecord> {
  return apiRequest<NotificationRecord>(
    `/notifications/${notificationId}/read`,
    { method: "PATCH", signal },
    accessToken
  );
}

export function markAllNotificationsRead(
  accessToken: string,
  signal?: AbortSignal
): Promise<{ updated: number }> {
  return apiRequest<{ updated: number }>(
    "/notifications/read-all",
    { method: "PATCH", signal },
    accessToken
  );
}
import type { MetadataDto } from "@illamhelp/shared-types";
