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

export function appendTimeline(
  previous: AdminTimelineResponse,
  page: AdminTimelineResponse,
  section: TimelineSection
): AdminTimelineResponse {
  if (previous.member.userId !== page.member.userId) throw new Error("The member changed. Search again.");
  const cursor = timelineCursor[section];
  const olderRows = appendRows<{ id: string }>(previous[section], page[section], (item) => item.id);
  return { ...previous, [section]: olderRows, [cursor]: page[cursor] };
}
