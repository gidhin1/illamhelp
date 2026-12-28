import { staffTools } from "@illamhelp/shared-types/messages/staffTools";
import type { AdminTimelineResponse, ModerationDetails, TimelineSection } from "./api";

export function appendRows<T>(previous: T[], incoming: T[], key: (item: T) => string): T[] {
  const rows = new Map(previous.map((item) => [key(item), item]));
  for (const item of incoming) rows.set(key(item), item);
  return [...rows.values()];
}

export function hasPreview(media: ModerationDetails["media"], mediaId: string, privateDocument: boolean): boolean {
  if (media.id !== mediaId || (media.purpose === "verification_document") !== privateDocument) return false;
  if (!media.previewUrl || !/^[a-f0-9]{64}$/i.test(media.checksumSha256)) return false;
  if (!(Date.parse(media.previewUrlExpiresAt) > Date.now())) return false;
  try {
    const url = new URL(media.previewUrl);
    return url.protocol === "https:" || url.protocol === "http:";
  } catch {
    return false;
  }
}

export function mustClearRows(error: unknown): boolean {
  return error instanceof Error && "statusCode" in error &&
    [400, 401, 403, 404, 410].includes(Number(error.statusCode));
}

export const timelineCursor = {
  accessRequests: "nextAccessRequestsCursor",
  consentGrants: "nextConsentGrantsCursor",
  auditEvents: "nextAuditEventsCursor"
} as const;

export class TimelineMemberChangedError extends Error {
  constructor() {
    super(staffTools.memberChanged);
  }
}

// Match the staff endpoint's case-insensitive handle lookup and exact UUID option.
const subjectId = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function checkTimelineMember(lookup: string, member: AdminTimelineResponse["member"]) {
  const key = lookup.trim().toLowerCase();
  if (typeof member?.userId !== "string" || !member.userId.trim() ||
      typeof member.publicUserId !== "string" || !member.publicUserId.trim() ||
      (key !== member.publicUserId.toLowerCase() && !(subjectId.test(key) && key === member.userId.toLowerCase()))) {
    throw new TimelineMemberChangedError();
  }
}

export function appendTimeline(
  previous: AdminTimelineResponse,
  page: AdminTimelineResponse,
  section: TimelineSection
): AdminTimelineResponse {
  if (previous.member.userId !== page.member?.userId || previous.member.publicUserId !== page.member.publicUserId) {
    throw new TimelineMemberChangedError();
  }
  const cursor = timelineCursor[section];
  const olderRows = appendRows<{ id: string }>(previous[section], page[section], (item) => item.id);
  return { ...previous, [section]: olderRows, [cursor]: page[cursor] };
}
