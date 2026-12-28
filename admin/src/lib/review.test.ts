import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiRequestError, type AdminTimelineResponse, type ModerationDetails } from "./api";
import { appendTimeline, checkTimelineMember, hasPreview, TimelineMemberChangedError } from "./review";
import { createStaffQueue } from "./staff-queue";

describe("staff paging", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  const page = { items: ["a", "c"], total: 3, nextCursor: "opaque", limit: 2 };

  it("TC-IDN-004-A checks the full public ID while retaining staff lookup by internal UUID", () => {
    const userId = "f602fed2-97c1-4c95-9e17-d8ae4ba79ded";
    const publicUserId = "." + "a".repeat(62) + "-";
    const member = { userId, publicUserId, role: "both", createdAt: "", updatedAt: "" };
    expect(() => checkTimelineMember(publicUserId.toUpperCase(), member)).not.toThrow();
    expect(() => checkTimelineMember(userId, member)).not.toThrow();
    expect(() => checkTimelineMember(publicUserId.slice(0, 40), member)).toThrow(TimelineMemberChangedError);
  });

  it("coalesces changes 100 ms apart and ignores an older result during the debounce", async () => {
    const queue = createStaffQueue<string>((item) => item);
    const receive = vi.fn();
    const load = vi.fn().mockResolvedValue(page);
    let finish!: (value: typeof page) => void;
    queue.request(() => new Promise<typeof page>((resolve) => { finish = resolve; }), receive, "");
    await vi.advanceTimersByTimeAsync(1);
    queue.request(load, receive, "j");
    finish(page);
    await vi.advanceTimersByTimeAsync(100);
    queue.request(load, receive, "jo");
    await vi.advanceTimersByTimeAsync(100);
    queue.request(load, receive, "job");
    await vi.advanceTimersByTimeAsync(249);
    expect(load).not.toHaveBeenCalled();
    expect(receive).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(load).toHaveBeenCalledTimes(1);
    expect(receive).toHaveBeenCalledExactlyOnceWith({ page });
  });

  it("keeps server tie order and the same cursor after a failed continuation", async () => {
    const queue = createStaffQueue<string>((item) => item);
    const receive = vi.fn();
    const load = vi.fn().mockRejectedValueOnce(new ApiRequestError("Offline", 503))
      .mockResolvedValueOnce({ ...page, items: ["c", "b"], nextCursor: null });
    queue.request(load, receive, "job", page);
    await vi.advanceTimersByTimeAsync(1);
    expect(receive).toHaveBeenLastCalledWith({ error: "Couldn’t load the queue. Try again.", page });
    queue.request(load, receive, "job", page);
    await vi.advanceTimersByTimeAsync(1);
    expect(load.mock.calls).toEqual([["opaque"], ["opaque"]]);
    expect(receive).toHaveBeenLastCalledWith({ page: { ...page, items: ["a", "c", "b"], nextCursor: null } });
  });

  it.each([400, 401, 403, 404, 410])("drops private rows on HTTP %i", async (status) => {
    const queue = createStaffQueue<string>((item) => item);
    const receive = vi.fn();
    queue.request(async () => { throw new ApiRequestError("Private queue diagnostic", status); }, receive, "", page);
    await vi.advanceTimersByTimeAsync(1);
    expect(receive).toHaveBeenLastCalledWith({ error: expect.stringMatching(/Check|Sign in|permission|Refresh|Try again/), page: undefined });
  });

  it("continues one audit section without mixing members or losing unrelated rows or cursors", () => {
    const event = (id: string) => ({
      id, eventType: "recorded", purpose: null, actorUserId: null, targetUserId: "one", metadata: {}, createdAt: ""
    });
    const existing: AdminTimelineResponse = {
      member: { userId: "one", publicUserId: "member", role: "both", createdAt: "", updatedAt: "" },
      accessRequests: [{
        id: "request", requesterUserId: "other", ownerUserId: "one", requestedFields: ["phone"],
        purpose: "Arrange visit", status: "pending", createdAt: "", resolvedAt: null
      }],
      consentGrants: [], auditEvents: [event("newer")],
      limit: 10, nextConsentGrantsCursor: null, nextAccessRequestsCursor: "requests", nextAuditEventsCursor: "events"
    };
    const older: AdminTimelineResponse = {
      ...existing, accessRequests: [], auditEvents: [event("older")], nextAccessRequestsCursor: null, nextAuditEventsCursor: null
    };
    expect(appendTimeline(existing, older, "auditEvents")).toEqual({
      ...existing, auditEvents: [event("newer"), event("older")], nextAuditEventsCursor: null
    });
    older.member = { ...existing.member, userId: "two" };
    expect(() => appendTimeline(existing, older, "auditEvents")).toThrow("member changed");
  });
});

describe("preview scope", () => {
  const media = {
    id: "m", purpose: "job", checksumSha256: "a".repeat(64), previewUrl: "https://storage.test/copy",
    previewUrlExpiresAt: "2099-01-01T00:00:00Z"
  } as ModerationDetails["media"];

  it("requires verified bytes, a current URL and the expected media and workflow", () => {
    expect(hasPreview(media, "m", false)).toBe(true);
    expect(hasPreview(media, "other", false)).toBe(false);
    expect(hasPreview(media, "m", true)).toBe(false);
    const privateFile = { ...media, purpose: "verification_document" as const };
    expect(hasPreview(privateFile, "m", true)).toBe(true);
    expect(hasPreview(privateFile, "m", false)).toBe(false);
    for (const change of [
      { checksumSha256: "" }, { previewUrl: "" }, { previewUrl: "invalid" },
      { previewUrl: "data:text/plain,forbidden" }, { previewUrlExpiresAt: "" },
      { previewUrlExpiresAt: "2020-01-01T00:00:00Z" }
    ]) expect(hasPreview({ ...media, ...change }, "m", false)).toBe(false);
  });
});
