import { randomUUID } from "expo-crypto";
import { requireJobWording } from "@illamhelp/shared-types/job-wording";
import { jobNative, matchesPackagedText } from "@illamhelp/shared-types/messages/jobNative";
import { checkedAddressReceipt, type JobAddress, type JobAddressChoice } from "@illamhelp/shared-types";
import { isEmailVerificationReceipt, type EmailVerificationReceipt, type RegistrationRequest } from "@illamhelp/shared-types/registration";
import {
  checkedJobPost, checkedMemberBlock, checkedSafetyReport, checkedSafetyReportPage, checkedVerification,
  checkUnreadCount, contactShareStatus, memberCommands, profileEditCount, safeResponseMessage,
  type SafetyReportInput, type SafetyReportPage, type SafetyReportReceipt,
  type ProfileContactKey, type ProfilePatch, type ProfileSharingPage
} from "@illamhelp/shared-types";
import { checkedConnectionRequest, connectionRequestState, peoplePath, type PeopleMode, type PeopleQuery,
  type DirectoryMember, type RelationshipSection } from "@illamhelp/shared-types";
import { readApplicants, readJobInventory, type ApplicantPage, type JobListSection, type JobFilters } from "@illamhelp/shared-types";
import { Platform } from "react-native";
import { createMediaClient } from "@illamhelp/media-client";
import type { MetadataDto } from "@illamhelp/shared-types";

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

export type VerificationStatus = "pending" | "under_review" | "approved" | "rejected";

export interface VerificationRecord {
  id: string;
  bookingEligible: boolean;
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
}

function defaultApiBaseUrl(): string {
  if (Platform.OS === "android") {
    return "http://10.0.2.2:4000/api";
  }
  return "http://localhost:4000/api";
}

export const API_BASE_URL =
  process.env.EXPO_PUBLIC_API_BASE_URL?.replace(/\/$/, "") ?? defaultApiBaseUrl();

const mediaClient = createMediaClient({
  baseUrl: process.env.EXPO_PUBLIC_MEDIA_GRPC_WEB_URL?.replace(/\/$/, "") ??
    (Platform.OS === "android" ? "http://10.0.2.2:9091" : "http://localhost:9091")
});

export const API_TIMEOUT_MS = Number(
  (
    globalThis as unknown as {
      process?: {
        env?: Record<string, string | undefined>;
      };
    }
  ).process?.env?.EXPO_PUBLIC_API_TIMEOUT_MS ?? "15000"
);

export class ApiRequestError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string) {
    super(message);
    this.name = "ApiRequestError";
  }
}

export function requestAccountDeletion(text: string, accessToken: string): Promise<{ accepted: boolean }> {
  return apiRequest<{ accepted: boolean }>("/auth/account-deletion", {
    method: "POST", body: JSON.stringify({ text })
  }, accessToken).then(receipt => {
    if (receipt?.accepted !== true) throw new Error("Couldn’t confirm the deletion request.");
    return receipt;
  });
}

async function apiRequest<T>(
  path: string,
  options: RequestInit = {},
  accessToken?: string
): Promise<T> {
  const contactWrite = path.startsWith("/consent/") && path !== "/consent/can-view";
  if (options.method === "POST" && (path === "/jobs" || path.startsWith("/jobs/") || path.startsWith("/connections/") || contactWrite)) {
    return sendMemberCommand<T>(path, options, accessToken);
  }
  return sendRequest<T>(path, options, accessToken);
}

function checkJobInstructions(): void {
  requireJobWording(matchesPackagedText(jobNative));
}

async function sendMemberCommand<T>(
  path: string, options: RequestInit, accessToken?: string, checkReceipt?: (payload: T) => T, expectedStatus?: number
): Promise<T> {
  const guard = path === "/jobs" || path.startsWith("/jobs/") ? checkJobInstructions : undefined;
  guard?.();
  return memberCommands.send(path, String(options.body ?? ""), randomUUID, async key => {
    guard?.();
    const headers = new Headers(options.headers);
    headers.set("Idempotency-Key", key);
    const result = await sendRequest<T>(path, { ...options, headers }, accessToken, expectedStatus);
    // Keep the retry key until the server has confirmed the action.
    return checkReceipt ? checkReceipt(result) : result;
  });
}

async function sendRequest<T>(path: string, options: RequestInit, accessToken?: string, expectedStatus?: number): Promise<T> {
  const headers = new Headers(options.headers ?? {});
  if (!headers.has("Content-Type") && options.body) {
    headers.set("Content-Type", "application/json");
  }
  if (accessToken) {
    headers.set("Authorization", `Bearer ${accessToken}`);
  }

  const abortController = typeof AbortController !== "undefined" ? new AbortController() : undefined;
  const timeoutId =
    abortController && Number.isFinite(API_TIMEOUT_MS) && API_TIMEOUT_MS > 0
      ? setTimeout(() => abortController.abort(), API_TIMEOUT_MS)
      : undefined;

  const cancel = () => abortController?.abort();
  if (options.signal?.aborted) cancel();
  else options.signal?.addEventListener("abort", cancel);
  try {
    const response = await fetch(`${API_BASE_URL}${path}`, {
      ...options,
      headers,
      signal: abortController?.signal as RequestInit["signal"]
    });
    if (!response.ok) {
      let payload: ApiErrorPayload | undefined;
      try {
        payload = (await response.json()) as ApiErrorPayload;
      } catch {
        // Preserve a definitive refusal even if the gateway returned no JSON.
      }
      const code = typeof payload?.code === "string" && /^[A-Z][A-Z0-9_]{1,63}$/.test(payload.code)
        ? payload.code : undefined;
      throw new ApiRequestError(safeResponseMessage(payload, response.status), response.status, code);
    }
    if (expectedStatus !== undefined && response.status !== expectedStatus) throw new Error();
    if (response.status === 204) return undefined as T;
    return (await response.json()) as T;
  } catch (error) {
    if (options.signal?.aborted || error instanceof ApiRequestError) throw error;
    // A failed body read can follow a committed write. Keep paths, query strings
    // and untrusted transport details out of both banners and diagnostic text.
    if (abortController?.signal.aborted) throw new ApiRequestError("Request timed out.", 408);
    throw new Error("Couldn’t confirm the response.");
  } finally {
    options.signal?.removeEventListener("abort", cancel);
    if (timeoutId) clearTimeout(timeoutId);
  }
}

export function register(payload: RegistrationRequest<"mobile">): Promise<EmailVerificationReceipt> {
  const trackEvent = captureAnalytics();
  return sendRequest<unknown>("/auth/register", {
    method: "POST",
    body: JSON.stringify(payload)
  }, undefined, 202).then((receipt) => {
    if (!isEmailVerificationReceipt(receipt)) throw new Error();
    trackEvent("signup_completed", {
      surface: "mobile",
      method: "password",
      user_type: "both"
    });
    return receipt;
  });
}

export async function sendMemberVerification(accessToken: string): Promise<void> {
  const receipt = await sendRequest<unknown>("/auth/member-email-verification", {
    method: "POST", body: "{}"
  }, accessToken, 202);
  if (!isEmailVerificationReceipt(receipt)) throw new Error();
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
      surface: "mobile",
      method: "password"
    });
    return session;
  });
}

export function authMe(accessToken: string): Promise<AuthenticatedUser> {
  return apiRequest<AuthenticatedUser>("/auth/me", {}, accessToken);
}

export interface OnboardingStatus {
  complete: boolean;
  termsVersion: string;
  privacyPolicyVersion: string;
}

export interface OnboardingProfile {
  firstName: string;
  lastName?: string;
  username: string;
}

export function memberOnboarding(accessToken: string): Promise<OnboardingStatus> {
  return apiRequest<OnboardingStatus>("/auth/member-onboarding", {}, accessToken);
}

export function completeMemberOnboarding(
  accessToken: string, profile: OnboardingProfile, status: OnboardingStatus
): Promise<OnboardingStatus> {
  return apiRequest<OnboardingStatus>("/auth/member-onboarding", {
    method: "POST",
    body: JSON.stringify({ ...profile, acceptedTermsVersion: status.termsVersion,
      acceptedPrivacyPolicyVersion: status.privacyPolicyVersion })
  }, accessToken);
}

export function refreshSession(refreshToken: string): Promise<AuthSessionResponse> {
  return apiRequest<AuthSessionResponse>("/auth/refresh", {
    method: "POST",
    body: JSON.stringify({ refreshToken })
  });
}

export function logoutSession(refreshToken: string): Promise<{success: boolean}> {
  return apiRequest("/auth/logout", { method: "POST", body: JSON.stringify({ refreshToken }) });
}

export function getJob(jobId: string, accessToken: string): Promise<JobRecord> {
  return apiRequest<JobRecord>(`/jobs/${encodeURIComponent(jobId)}`, {}, accessToken);
}

export function getJobAddress(jobId: string, accessToken: string, signal: AbortSignal): Promise<JobAddress> {
  const options = {
    cache: "no-store" as const, signal: signal as RequestInit["signal"],
    headers: Platform.OS === "web" ? undefined : { "Cache-Control": "no-store" }
  };
  return apiRequest<JobAddress>(`/jobs/${encodeURIComponent(jobId)}/address`, options, accessToken);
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
  return readJobInventory(section, filters, cursor, <T>(path: string) => apiRequest<T>(path, { signal: signal as RequestInit["signal"] }, accessToken));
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
      surface: "mobile",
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
      surface: "mobile"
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
): Promise<ApplicantPage<JobApplicationRecord>> {
  return readApplicants<JobApplicationRecord>(
    jobId, cursor, <T>(path: string) => apiRequest<T>(path, { signal: signal as RequestInit["signal"] }, accessToken),
    shortlistedOnly
  );
}

export function setApplicantShortlisted(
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

export function listConnections(accessToken: string): Promise<ConnectionRecord[]> {
  return listConnectionsPage(accessToken).then(page => page.items);
}

export function listConnectionsPage(accessToken: string, cursor?: string): Promise<CursorPageResponse<ConnectionRecord>> {
  const query = cursor ? `?cursor=${encodeURIComponent(cursor)}` : "";
  return apiRequest<CursorPageResponse<ConnectionRecord>>(`/connections${query}`, {}, accessToken);
}

export function requestConnection(
  { targetUserId, viewerId }: { targetUserId: string; viewerId: string },
  accessToken: string,
  source: "profile" | "search" = "profile"
): Promise<ConnectionRecord> {
  const trackEvent = captureAnalytics();
  return sendMemberCommand<ConnectionRecord>(
    "/connections/request",
    {
      method: "POST",
      body: JSON.stringify({ targetUserId })
    },
    accessToken,
    row => checkedConnectionRequest(row, viewerId, targetUserId),
    201
  ).then((connection) => {
    if (connectionRequestState(connection, viewerId, targetUserId) === "outgoing") {
      trackEvent("connection_requested", { surface: "mobile", source });
    }
    return connection;
  });
}

export function searchPeople(mode: PeopleMode, query: PeopleQuery, accessToken: string, cursor?: string, signal?: AbortSignal) {
  return apiRequest<CursorPageResponse<DirectoryMember>>(peoplePath(mode, query, cursor), { signal: signal as RequestInit["signal"] }, accessToken);
}

export type PeopleRelationship = ConnectionRecord & Pick<DirectoryMember, "displayName" | "locationLabel" | "serviceCategories">;

export function relationshipPage(section: RelationshipSection, accessToken: string, cursor?: string, signal?: AbortSignal) {
  return apiRequest<CursorPageResponse<PeopleRelationship>>(peoplePath(section, {}, cursor), { signal: signal as RequestInit["signal"] }, accessToken);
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
      surface: "mobile"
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

export function blockMember(targetUserId: string, accessToken: string) {
  return sendMemberCommand("/people/block", {
    method: "POST", body: JSON.stringify({ targetUserId })
  }, accessToken, checkedMemberBlock);
}

export function reportSafety(
  { subjectType, subjectId, reason, details }: SafetyReportInput, accessToken: string
): Promise<SafetyReportReceipt> {
  const body = JSON.stringify({ subjectType, subjectId, reason, details: details?.trim() || undefined });
  return sendMemberCommand("/safety/reports", { method: "POST", body }, accessToken, checkedSafetyReport);
}

export async function listSafetyReports(
  accessToken: string, cursor?: string, signal?: AbortSignal
): Promise<SafetyReportPage> {
  // Expo Web supports fetch cache controls. Native also relies on the server's
  // private, no-store response, since the native RequestInit omits cache.
  const options = {
    method: "GET",
    cache: "no-store",
    headers: cursor ? { "X-Report-Cursor": cursor } : undefined,
    signal: signal as RequestInit["signal"]
  } as const;
  return checkedSafetyReportPage(await apiRequest<unknown>("/safety/reports", options, accessToken));
}

export function getMyProfile(accessToken: string): Promise<ProfileRecord> {
  return apiRequest<ProfileRecord>("/profiles/me", {}, accessToken);
}

export function getProfileByUserId(
  targetUserId: string,
  accessToken: string
): Promise<ProfileRecord> {
  return apiRequest<ProfileRecord>(
    `/profiles/${encodeURIComponent(targetUserId)}`,
    {},
    accessToken
  );
}

export function getProfileSharingImpact(
  fields: ProfileContactKey[],
  accessToken: string,
  cursor?: string | null
): Promise<ProfileSharingPage> {
  const continuation = cursor ? `&cursor=${encodeURIComponent(cursor)}` : "";
  return apiRequest<ProfileSharingPage>(
    `/profiles/me/sharing-impact?fields=${fields.join(",")}${continuation}`, {}, accessToken
  );
}

export function updateMyProfile(
  payload: ProfilePatch,
  accessToken: string,
  signal?: AbortSignal
): Promise<ProfileRecord> {
  const trackEvent = captureAnalytics();
  return apiRequest<ProfileRecord>(
    "/profiles/me",
    {
      method: "PATCH",
      signal: signal as RequestInit["signal"],
      body: JSON.stringify(payload)
    },
    accessToken
  ).then((profile) => {
    // A completed write may arrive after sign-out, even if fetch was cancelled.
    if (signal?.aborted) throw new Error("Profile save interrupted.");
    trackEvent("profile_updated", {
      surface: "mobile",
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

export function getMyDashboard(accessToken: string): Promise<DashboardResponse> {
  return apiRequest<DashboardResponse>("/profiles/me/dashboard", {}, accessToken);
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
      surface: "mobile",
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
    `/consent/${encodeURIComponent(requestId)}/${decision}`,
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
    `/consent/${encodeURIComponent(requestId)}/grant`,
    {
      method: "POST",
      body: JSON.stringify(payload)
    },
    accessToken
  ).then((grant) => {
    if (contactShareStatus(grant, Date.now()) !== "active") return grant;
    trackEvent("consent_granted", {
      surface: "mobile",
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
    `/consent/${encodeURIComponent(grantId)}/revoke`,
    {
      method: "POST",
      body: JSON.stringify(payload)
    },
    accessToken
  ).then((grant) => {
    trackEvent("consent_revoked", {
      surface: "mobile"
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

export function listOwnJobMedia(jobId: string, accessToken: string): Promise<MediaAssetRecord[]> {
  return mediaClient.listOwnJobMedia(jobId, accessToken);
}

export function listMyMedia(accessToken: string): Promise<MediaAssetRecord[]> {
  return listMyMediaPage(accessToken).then(page => page.items);
}

export async function requestMediaReview(mediaId: string, accessToken: string): Promise<MediaAssetRecord> {
  return mediaClient.requestMediaReview(mediaId, accessToken);
}

export function listMyMediaPage(accessToken: string, cursor?: string): Promise<CursorPageResponse<MediaAssetRecord>> {
  return mediaClient.listMyMediaPage(accessToken, cursor);
}

export function listPublicApprovedMedia(ownerUserId: string, accessToken: string): Promise<PublicMediaAssetRecord[]> {
  return listPublicApprovedMediaPage(ownerUserId, accessToken).then(page => page.items);
}

export function listPublicApprovedMediaPage(
  ownerUserId: string,
  accessToken: string,
  cursor?: string
): Promise<CursorPageResponse<PublicMediaAssetRecord>> {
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
  if (payload.purpose === "job") checkJobInstructions();
  return mediaClient.createUploadTicket(payload, accessToken);
}

export function completeMediaUpload(
  mediaId: string,
  payload: { etag?: string },
  accessToken: string
): Promise<MediaAssetRecord> {
  const trackEvent = captureAnalytics();
  return mediaClient.completeMediaUpload(mediaId, payload, accessToken).then((asset) => {
    if (asset.purpose === "profile") {
      trackEvent("profile_media_uploaded", {
        surface: "mobile",
        media_kind: asset.kind,
        media_count: 1
      });
    }
    if (asset.purpose === "job") {
      trackEvent("job_media_uploaded", {
        surface: "mobile",
        media_kind: asset.kind,
        media_count: 1
      });
    }
    return asset;
  });
}

export function listVerificationDocumentsPage(
  accessToken: string,
  cursor?: string
): Promise<CursorPageResponse<MediaAssetRecord>> {
  return mediaClient.listVerificationDocumentsPage(accessToken, cursor);
}

export function listJobMediaPage(
  jobId: string,
  accessToken: string,
  cursor?: string
): Promise<CursorPageResponse<PublicMediaAssetRecord>> {
  return mediaClient.listJobMediaPage(jobId, accessToken, cursor);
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
      surface: "mobile"
    });
    return record;
  });
}

export function getMyVerification(accessToken: string): Promise<VerificationRecord | null> {
  return apiRequest<VerificationRecord | null>("/profiles/me/verification", {}, accessToken)
    .then(record => record === null ? null : checkedVerification(record));
}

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
  const query = new URLSearchParams();
  if (params.unreadOnly) {
    query.set("unreadOnly", "true");
  }
  if (typeof params.limit === "number") {
    query.set("limit", String(params.limit));
  }
  if (params.cursor) {
    query.set("cursor", params.cursor);
  }
  const queryString = query.toString();
  const path = queryString ? `/notifications?${queryString}` : "/notifications";
  return apiRequest<NotificationListResponse>(path, { signal: signal as RequestInit["signal"] }, accessToken)
    .then(checkUnreadCount);
}

export function getUnreadNotificationCount(
  accessToken: string,
  signal?: AbortSignal
): Promise<{ unreadCount: number }> {
  return apiRequest<{ unreadCount: number }>("/notifications/unread-count",
    { signal: signal as RequestInit["signal"] }, accessToken).then(checkUnreadCount);
}

export function markNotificationRead(
  notificationId: string,
  accessToken: string
): Promise<NotificationRecord> {
  return apiRequest<NotificationRecord>(
    `/notifications/${notificationId}/read`,
    { method: "PATCH" },
    accessToken
  );
}

export function markAllNotificationsRead(
  accessToken: string
): Promise<{ updated: number }> {
  return apiRequest<{ updated: number }>(
    "/notifications/read-all",
    { method: "PATCH" },
    accessToken
  );
}

export function formatDate(iso: string | null): string {
  if (!iso) {
    return "-";
  }
  const normalized = iso.replace(
    /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2})(?:\.(\d+))?([+-]\d{2})(?::?(\d{2}))?$/,
    (_, date, time, fraction = "", offsetHours, offsetMinutes = "00") =>
      `${date}T${time}.${fraction.padEnd(3, "0").slice(0, 3)}${offsetHours}:${offsetMinutes}`
  );
  const parsed = new Date(normalized);
  if (Number.isNaN(parsed.getTime())) {
    return iso;
  }
  return parsed.toLocaleString();
}
