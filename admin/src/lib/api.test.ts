import { rpcAsset, rpcPage, rpcResponse } from "../../../packages/media-client/test/fixture";
import { formatUiError, mustRecheckMutation } from "@illamhelp/shared-types";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  fetchMemberTimeline,
  formatDate,
  listModerationQueue,
  listVerifications,
  processModerationQueue,
  reviewMedia,
  reviewVerification
} from "./api";

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json" }
  });
}

describe("admin API client", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("passes verification cursor filters using bearer authorization", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ items: [], limit: 100, nextCursor: null, total: 0 }));
    vi.stubGlobal("fetch", fetchMock);

    await listVerifications({ status: "pending", limit: 100, cursor: "next/id", query: "Member 1", newestFirst: false }, "admin-token");

    const [url, options] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(
      "http://localhost:4000/api/admin/oversight/verifications?status=pending&limit=100&cursor=next%2Fid&query=Member+1&newestFirst=false"
    );
    expect(new Headers(options.headers).get("Authorization")).toBe("Bearer admin-token");
  });

  it("serializes moderation and verification mutations", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(rpcResponse([8, 1, 16, 1]))
      .mockResolvedValueOnce(jsonResponse({ id: "verification", status: "rejected", documentType: "government_id", documentMediaIds: ["doc"] }));
    vi.stubGlobal("fetch", fetchMock);

    await processModerationQueue("token", 3);
    await reviewVerification("verification", { decision: "rejected", notes: "Mismatch" }, "token");

    expect(fetchMock.mock.calls[0][1]).toMatchObject({
      method: "POST"
    });
    expect(fetchMock.mock.calls[1][1]).toMatchObject({
      method: "POST",
      body: JSON.stringify({ decision: "rejected", notes: "Mismatch" })
    });
  });

  it("TC-INT-004-A distinguishes stale access from rejected input without internal details", async () => {
    const send = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ message: "SQL state with subject", code: "COMMAND_SUPERSEDED" }, 409))
      .mockResolvedValueOnce(new Response("", { status: 422 }))
      .mockResolvedValueOnce(jsonResponse({ message: ["private@example.test"] }, 502));
    vi.stubGlobal("fetch", send);
    const review = () => reviewVerification("verification", { decision: "approved" }, "token").catch(err => err);
    const stale = await review();
    expect(stale).toMatchObject({ statusCode: 409, code: "COMMAND_SUPERSEDED", message: "Request failed with 409" });
    expect(mustRecheckMutation(stale)).toBe(true);
    expect(formatUiError(stale, "fallback")).toContain("Refresh");
    const rejected = await review();
    expect(mustRecheckMutation(rejected)).toBe(false);
    expect(formatUiError(rejected, "fallback")).toContain("Check the details");
    const failure = await review();
    expect(mustRecheckMutation(failure)).toBe(true);
    expect(formatUiError(failure, "Check the queue.")).toBe("Check the queue.");
    expect(send).toHaveBeenCalledTimes(3);
  });

  it("TC-REL-004-A refuses malformed queues, stale receipts and unrelated media decisions", async () => {
    const send = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ total: 0 }))
      .mockResolvedValueOnce(jsonResponse({ id: "other", status: "approved", documentType: "government_id", documentMediaIds: ["doc"] }))
      .mockResolvedValueOnce(rpcAsset("rejected", "image", "profile"));
    vi.stubGlobal("fetch", send);
    await expect(listVerifications({}, "token")).rejects.toThrow();
    await expect(reviewVerification("expected", { decision: "approved" }, "token")).rejects.toThrow();
    await expect(reviewMedia("media-1", { decision: "approved", reviewedSha256: "a".repeat(64) }, "token")).rejects.toThrow();
    expect(send).toHaveBeenCalledTimes(3);
  });

  it("builds moderation filters and member timeline lookups", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(rpcPage(25))
      .mockResolvedValueOnce(jsonResponse({ member: { userId: "member" }, accessRequests: [], consentGrants: [], auditEvents: [] }));
    vi.stubGlobal("fetch", fetchMock);

    await listModerationQueue("admin-token", { status: "pending", limit: 25 });
    await fetchMemberTimeline("  member/name  ", "admin-token", 50);

    expect(fetchMock.mock.calls[0][0]).toBe(
      "http://localhost:9091/media.AdminMediaService/ListModerationQueue"
    );
    expect(fetchMock.mock.calls[1][0]).toBe(
      "http://localhost:4000/api/admin/oversight/timeline?memberId=member%2Fname&limit=50"
    );
  });

  it("keeps each private timeline cursor scoped to its section", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ accessRequests: [], consentGrants: [], auditEvents: [] }));
    vi.stubGlobal("fetch", fetchMock);
    await fetchMemberTimeline("member", "admin-token", 25, { section: "auditEvents", cursor: "event/50" });
    expect(fetchMock.mock.calls[0][0]).toContain("memberId=member&limit=25&section=auditEvents&cursor=event%2F50");
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ cache: "no-store" });
  });

  it("serializes media review decisions and dispatches auth-expired events", async () => {
    const dispatchEvent = vi.fn();
    vi.stubGlobal("window", { dispatchEvent });
    vi.stubGlobal("CustomEvent", class {
      readonly type: string;

      constructor(type: string) {
        this.type = type;
      }
    });
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(rpcAsset("rejected", "image", "profile"))
      .mockResolvedValueOnce(jsonResponse({}, 401));
    vi.stubGlobal("fetch", fetchMock);

    await reviewMedia("media-1", { decision: "rejected", reasonCode: "policy_unrelated_media", reviewedSha256: "c".repeat(64), notes: "Mismatch" }, "admin-token");
    await expect(listModerationQueue("expired")).rejects.toMatchObject({
      statusCode: 401,
      message: "Sign in again to continue."
    });

    expect(fetchMock.mock.calls[0][0]).toBe("http://localhost:9091/media.AdminMediaService/ReviewMedia");
    expect(fetchMock.mock.calls[0][1]).toMatchObject({
      method: "POST"
    });
    expect(dispatchEvent).toHaveBeenCalledWith(expect.objectContaining({ type: "illamhelp:auth-expired" }));
  });

  it("formats missing and invalid dates defensively", () => {
    expect(formatDate(null)).toBe("-");
    expect(formatDate("not-a-date")).toBe("not-a-date");
  });
});
