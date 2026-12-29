import { rpcAsset, rpcPage, rpcResponse } from "../../../packages/media-client/test/fixture";
import { mustRecheckMutation } from "@illamhelp/shared-types";
import { staffTools } from "@illamhelp/shared-types/messages/staffTools";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  assignSafetyCase,
  decideSafetyCase,
  listSafetyCases,
  openSafetyCase,
  type SafetyCase,
  type SafetyDecision,
  assignVerifier,
  authMe,
  getReviewAccess,
  listAssignments,
  fetchMemberTimeline,
  formatDate,
  formatUiError,
  formatStaffNumber,
  listModerationQueue,
  listVerifications,
  login,
  logoutStaff,
  processModerationQueue,
  refreshStaff,
  reviewMedia,
  reviewVerification,
  staffAccessDenied,
  staffExpiry,
  type VerificationRecord
} from "./api";

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json" }
  });
}

const assignmentId = "ee1246a8-2991-4000-8001-b6f878be43fe";
const verification: VerificationRecord = {
  id: "verification",
  userId: "member",
  documentType: "government_id",
  documentMediaIds: ["doc"],
  status: "pending",
  notes: null,
  reviewerNotes: null,
  reviewerUserId: null,
  reviewedAt: null,
  createdAt: "2026-12-17T09:00:00.000000Z",
  updatedAt: "2026-12-17 09:00:00+00"
};
const receipt: VerificationRecord = {
  ...verification,
  status: "rejected",
  reviewerUserId: "reviewer",
  reviewerNotes: "Mismatch",
  reviewedAt: "2026-12-17 09:10:00+00",
  updatedAt: "2026-12-17 09:10:00+00"
};

describe("admin API client", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("TC-ADM-003-A reads fresh review duties and refuses missing or non-boolean grants", async () => {
    const access = { safety: true, safetyLead: false, badge: false, moderation: false, verification: true, assignment: false };
    const send = vi.fn().mockResolvedValueOnce(jsonResponse(access));
    vi.stubGlobal("fetch", send);
    await expect(getReviewAccess("staff")).resolves.toEqual(access);
    const [url, options] = send.mock.calls[0];
    expect(url).toBe("http://localhost:4000/api/admin/oversight/review-access");
    expect(options.cache).toBe("no-store");
    expect(options.headers.get("Authorization")).toBe("Bearer staff");
    for (const invalid of [null, {}, { ...access, verification: "true" }, { ...access, moderation: 1 },
      { ...access, safety: undefined }, { ...access, safetyLead: undefined }, { ...access, safety: "true" }, { ...access, safetyLead: 1 },
      { ...access, assignment: undefined }, { ...access, badge: undefined }, { ...access, badge: "true" }]) {
      send.mockResolvedValueOnce(jsonResponse(invalid));
      await expect(getReviewAccess("staff")).rejects.toThrow("Invalid review access");
    }
  });

  const safetyCase: SafetyCase = {
    id: "af36ccec-0032-4423-92aa-9afae849a72a", revision: assignmentId, createdAt: verification.createdAt,
    subjectType: "member", reason: "privacy", status: "in_review", assignee: null
  };

  it("pages safety metadata by duty and sends only the case revision and selected action", async () => {
    const assignment = { ...safetyCase, assignee: "other.responder" };
    const page = { items: [assignment], limit: 20, nextCursor: null };
    const details = { subjectId: "member-id", details: null };
    const send = vi.fn().mockResolvedValueOnce(jsonResponse(page))
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(jsonResponse({ ...page, items: [safetyCase] }))
      .mockResolvedValueOnce(jsonResponse(details))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", send);
    await expect(listSafetyCases("assignment", "lead", "case/+")).resolves.toEqual(page);
    await assignSafetyCase(assignment, "new.staff", "lead");
    await expect(listSafetyCases("mine", "staff")).resolves.toEqual({ ...page, items: [safetyCase] });
    await expect(openSafetyCase(safetyCase, "staff")).resolves.toEqual(details);
    await decideSafetyCase(safetyCase, "escalate", "staff");
    const path = "http://localhost:4000/api/admin/oversight/safety";
    const id = safetyCase.id;
    expect(send.mock.calls.map(([url, options]) => [
      url, options.method ?? "GET", options.headers.get("Authorization"), options.cache, options.body && JSON.parse(options.body)
    ])).toEqual([
      [path + "?queue=assignment&limit=20&cursor=case%2F%2B", "GET", "Bearer lead", "no-store", undefined],
      [path + "/" + id + "/assign", "POST", "Bearer lead", "no-store", { revision: assignmentId, responder: "new.staff" }],
      [path + "?queue=mine&limit=20", "GET", "Bearer staff", "no-store", undefined],
      [path + "/" + id + "/open", "POST", "Bearer staff", "no-store", { revision: assignmentId }],
      [path + "/" + id + "/decide", "POST", "Bearer staff", "no-store", { revision: assignmentId, decision: "escalate" }]
    ]);
  });

  it("rejects excess safety data, unknown values, malformed pages and other staff names in my queue", async () => {
    const send = vi.fn();
    vi.stubGlobal("fetch", send);
    const page = { items: [safetyCase], limit: 20, nextCursor: null };
    for (const invalid of [
      { details: "private" }, { subjectId: "member" }, { assignee: "staff" }, { assignee: undefined },
      { status: "closed" }, { reason: "private" }, { subjectType: "other" }, { revision: "" },
      { id: "test" }, { createdAt: "invalid" }
    ]) {
      send.mockResolvedValueOnce(jsonResponse({ ...page, items: [{ ...safetyCase, ...invalid }] }));
      await expect(listSafetyCases("mine", "staff")).rejects.toThrow("Invalid safety queue");
    }
    for (const invalid of [
      { items: [safetyCase, safetyCase] }, { reporter: "member" }, { limit: 0 }, { limit: 21 },
      { nextCursor: "" }, { nextCursor: "same" }, { nextCursor: "a".repeat(257) },
      { nextCursor: "private+data" }, { nextCursor: 123 }
    ]) {
      send.mockResolvedValueOnce(jsonResponse({ ...page, ...invalid }));
      await expect(listSafetyCases("assignment", "lead", "same")).rejects.toThrow("Invalid safety queue");
    }
    const details = { subjectId: "member", details: "x".repeat(500) };
    send.mockResolvedValueOnce(jsonResponse(details));
    await expect(openSafetyCase(safetyCase, "staff")).resolves.toEqual(details);
    for (const invalid of [
      { reporter: "member" }, { subjectId: "" }, { subjectId: "member/other" }, { details: undefined },
      { details: "x".repeat(501) }, { details: " ".repeat(501) }, { details: 17 }
    ]) {
      send.mockResolvedValueOnce(jsonResponse({ ...details, ...invalid }));
      await expect(openSafetyCase(safetyCase, "staff")).rejects.toThrow("Invalid safety details");
    }
    send.mockResolvedValueOnce(jsonResponse(details));
    await expect(openSafetyCase({ ...safetyCase, subjectType: "media" }, "staff")).rejects.toThrow("Invalid safety details");
  });

  it("treats blank private report text as absent and preserves nonblank text verbatim", async () => {
    const send = vi.fn();
    vi.stubGlobal("fetch", send);
    for (const details of [null, "", " \n\t", "\u00a0", "\ufeff", "\u00a0\ufeff "]) {
      send.mockResolvedValueOnce(jsonResponse({ subjectId: "member", details }));
      await expect(openSafetyCase(safetyCase, "staff")).resolves.toEqual({ subjectId: "member", details: null });
    }
    const original = { subjectId: "member", details: "  report\n " };
    send.mockResolvedValueOnce(jsonResponse(original));
    await expect(openSafetyCase(safetyCase, "staff")).resolves.toEqual(original);
  });

  it("preserves an opaque safety cursor across a page with no eligible reports", async () => {
    const nextCursor = "A-_0".repeat(43);
    const empty = { items: [], nextCursor, limit: 20 };
    const send = vi.fn().mockResolvedValueOnce(jsonResponse(empty))
      .mockResolvedValueOnce(jsonResponse({ items: [safetyCase], nextCursor: null, limit: 20 }));
    vi.stubGlobal("fetch", send);
    const first = await listSafetyCases("assignment", "lead");
    expect(first).toEqual(empty);
    const next = await listSafetyCases("assignment", "lead", first.nextCursor!);
    expect(send.mock.calls[1][0]).toContain("&cursor=" + nextCursor);
    expect(next.items).toEqual([safetyCase]);
  });

  it("refuses invalid staff commands, unexpected mutation receipts and denied report access", async () => {
    const send = vi.fn();
    vi.stubGlobal("fetch", send);
    await expect(openSafetyCase({ ...safetyCase, id: "../path" }, "staff")).rejects.toThrow("Invalid safety case");
    await expect(decideSafetyCase({ ...safetyCase, revision: "" }, "duplicate", "staff")).rejects.toThrow("Invalid safety case");
    await expect(decideSafetyCase(safetyCase, "other" as SafetyDecision, "staff")).rejects.toThrow("Invalid safety decision");
    for (const name of [" ", "a\nb", "x".repeat(121), " name"]) {
      await expect(assignSafetyCase(safetyCase, name, "lead")).rejects.toThrow("Invalid responder");
    }
    expect(send).not.toHaveBeenCalled();
    send.mockResolvedValueOnce(jsonResponse({})).mockResolvedValueOnce(jsonResponse({})).mockResolvedValueOnce(jsonResponse({}, 403));
    await expect(assignSafetyCase(safetyCase, "staff", "lead")).rejects.toThrow("Unconfirmed assignment");
    await expect(decideSafetyCase(safetyCase, "resolved", "staff")).rejects.toThrow("Unconfirmed decision");
    await expect(openSafetyCase(safetyCase, "staff")).rejects.toMatchObject({ statusCode: 403 });
  });

  it("TC-VER-004-A sends the assignment revision and verifies a new receipt for the same case and verifier", async () => {
    const id = "af36ccec-0032-4423-92aa-9afae849a72a";
    const row = { id, revision: assignmentId, createdAt: verification.createdAt, assignedVerifier: null };
    const page = { items: [row], limit: 20, nextCursor: null };
    const result = { ...row, revision: "02a4af9b-f077-4663-abf2-74765097bff3", assignedVerifier: "reviewer" };
    const send = vi.fn().mockResolvedValueOnce(jsonResponse(page)).mockResolvedValueOnce(jsonResponse(result));
    vi.stubGlobal("fetch", send);
    await expect(listAssignments("token", "last/case")).resolves.toEqual(page);
    expect(send.mock.calls[0][0]).toContain("/assignments?limit=20&cursor=last%2Fcase");
    expect(send.mock.calls[0][1].cache).toBe("no-store");
    await expect(assignVerifier(id, "reviewer", assignmentId, "token")).resolves.toEqual(result);
    expect(send.mock.calls[1][0]).toContain("/admin/oversight/assignments/" + id);
    expect(send.mock.calls[1][1]).toMatchObject({
      method: "POST", body: JSON.stringify({ verifier: "reviewer", revision: assignmentId })
    });
    for (const invalid of [{ id: assignmentId }, { revision: assignmentId }, { assignedVerifier: "other" }]) {
      send.mockResolvedValueOnce(jsonResponse({ ...result, ...invalid }));
      await expect(assignVerifier(id, "reviewer", assignmentId, "token")).rejects.toThrow("Missing assignment receipt");
    }
    for (const invalid of [{ assignedVerifier: 1 }, { revision: "" }, { notes: "private" }, { createdAt: "no" }]) {
      send.mockResolvedValueOnce(jsonResponse({ ...page, items: [{ ...row, ...invalid }] }));
      await expect(listAssignments("token")).rejects.toThrow("Invalid assignment queue");
    }
  });

  it("TC-VER-007-B withholds incomplete assignments and sends confirmed videos on rejection", async () => {
    const send = vi.fn().mockResolvedValueOnce(jsonResponse({ items: [verification], total: 1, limit: 1, nextCursor: null }))
      .mockResolvedValueOnce(jsonResponse(receipt, 201)).mockResolvedValueOnce(rpcAsset("approved", "video", "job"));
    vi.stubGlobal("fetch", send);
    await expect(listVerifications({}, "token")).rejects.toThrow("Invalid verification queue");
    await expect(reviewVerification("verification", { assignmentId: "", decision: "approved" }, "token"))
      .rejects.toThrow("Missing review assignment");
    const reviewedSha256 = "f".repeat(64);
    const payload = { assignmentId, decision: "rejected" as const, notes: "Mismatch",
      reviewedVideos: [{ mediaId: "doc", reviewedSha256 }] };
    await expect(reviewVerification("verification", payload, "token")).resolves.toEqual(receipt);
    expect(JSON.parse(send.mock.calls[1][1].body)).toEqual(payload);
    await reviewMedia("media-1", { decision: "approved", reviewedSha256, playbackConfirmed: true }, "token");
    expect([...new Uint8Array(send.mock.calls[2][1].body).slice(-2)]).toEqual([48, 1]);
    expect(send).toHaveBeenCalledTimes(3);
  });

  it("TC-INT-001-H03 keeps the staff client on renewal and logout after MFA", async () => {
    const credentials = { username: "staff", password: "fixture", otp: "123456" };
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ refreshToken: "before" }, 201))
      .mockResolvedValueOnce(jsonResponse({ refreshToken: "after" }, 201))
      .mockResolvedValueOnce(jsonResponse({}, 201));
    vi.stubGlobal("fetch", fetchMock);
    const initial = await login(credentials);
    const renewed = await refreshStaff(initial.refreshToken!);
    await logoutStaff(renewed.refreshToken!);
    expect(fetchMock.mock.calls.map(([url, options]) => [
      new URL(url).pathname, options.method, JSON.parse(options.body), options.headers.has("Authorization")
    ])).toEqual([
      ["/api/auth/login", "POST", credentials, false],
      ["/api/auth/refresh", "POST", { refreshToken: "before", staff: true }, false],
      ["/api/auth/logout", "POST", { refreshToken: "after", staff: true }, false]
    ]);
  });

  it("TC-SES-007-A preserves a lost rotation code without exposing issuer diagnostics or retrying", async () => {
    const transport = vi.fn().mockResolvedValue(jsonResponse({
      code: "REFRESH_UNCONFIRMED", message: "private issuer detail"
    }, 503));
    vi.stubGlobal("fetch", transport);
    const result = await refreshStaff("old").catch(error => error);
    expect(result).toMatchObject({ statusCode: 503, code: "REFRESH_UNCONFIRMED" });
    expect(result.message).not.toContain("private issuer detail");
    expect(transport).toHaveBeenCalledTimes(1);
  });

  it("encodes the pending verification cursor and page size without extra filters", async () => {
    const page = { items: [], limit: 25, nextCursor: null, total: 0 };
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(page));
    vi.stubGlobal("fetch", fetchMock);
    await expect(listVerifications({ status: "pending", limit: 25, cursor: "page/2" }, "token")).resolves.toEqual(page);
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(
      "http://localhost:4000/api/admin/oversight/verifications?status=pending&limit=25&cursor=page%2F2",
      expect.objectContaining({ cache: "no-store" })
    );
  });

  it("passes verification cursor filters using bearer authorization", async () => {
    const page = { items: [{ ...verification, assignmentId }, { ...verification, assignmentId, id: "no-evidence", documentMediaIds: [] }],
      limit: 100, nextCursor: null, total: 2 };
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(page));
    vi.stubGlobal("fetch", fetchMock);

    await expect(listVerifications({ status: "pending", limit: 100, cursor: "next/id", query: "Member 1",
      newestFirst: false }, "admin-token")).resolves.toEqual(page);

    const [url, options] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(
      "http://localhost:4000/api/admin/oversight/verifications?status=pending&limit=100&cursor=next%2Fid&query=Member+1&newestFirst=false"
    );
    expect(new Headers(options.headers).get("Authorization")).toBe("Bearer admin-token");
  });

  it("serializes moderation and verification mutations", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(rpcResponse([8, 1, 16, 1]))
      .mockResolvedValueOnce(jsonResponse(receipt, 201));
    vi.stubGlobal("fetch", fetchMock);

    await processModerationQueue("token", 3);
    await expect(reviewVerification("verification", { assignmentId, decision: "rejected", notes: "Mismatch" }, "token"))
      .resolves.toEqual(receipt);

    expect(fetchMock.mock.calls[0][1]).toMatchObject({
      method: "POST"
    });
    expect(fetchMock.mock.calls[1][1]).toMatchObject({
      method: "POST",
      body: JSON.stringify({ assignmentId, decision: "rejected", notes: "Mismatch" })
    });
  });

  it("TC-INT-004-A distinguishes stale access from rejected input without internal details", async () => {
    const send = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ message: "SQL state with subject", code: "COMMAND_SUPERSEDED" }, 409))
      .mockResolvedValueOnce(new Response("", { status: 422 }))
      .mockResolvedValueOnce(jsonResponse({ message: ["private@example.test"] }, 502));
    vi.stubGlobal("fetch", send);
    const review = () => reviewVerification("verification", { assignmentId, decision: "approved" }, "token").catch(err => err);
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
      .mockResolvedValueOnce(jsonResponse({ ...receipt, id: "other", status: "approved" }, 201))
      .mockResolvedValueOnce(jsonResponse(receipt, 201))
      .mockResolvedValueOnce(rpcAsset("rejected", "image", "profile"));
    vi.stubGlobal("fetch", send);
    await expect(listVerifications({}, "token")).rejects.toThrow();
    await expect(reviewVerification("expected", { assignmentId, decision: "approved" }, "token")).rejects.toThrow();
    await expect(reviewVerification(receipt.id, { assignmentId, decision: "approved" }, "token")).rejects.toThrow();
    await expect(reviewMedia("media-1", { decision: "approved", reviewedSha256: "a".repeat(64) }, "token")).rejects.toThrow();
    expect(send).toHaveBeenCalledTimes(4);
  });

  it("TC-REL-004-A rejects incomplete verification rows and requires a fresh read after a partial decision", async () => {
    for (const invalid of [
      { userId: undefined }, { userId: " " }, { userId: 7 }, { id: {} }, { documentType: " " },
      { documentMediaIds: [null] }, { documentMediaIds: [" "] }, { documentMediaIds: ["doc", "doc"] },
      { status: "unknown" }, { notes: {} }, { reviewerNotes: [] }, { reviewerUserId: 1 },
      { createdAt: {} }, { updatedAt: null }, { reviewedAt: [] }
    ]) {
      const row = { ...receipt, ...invalid };
      const send = vi.fn()
        .mockResolvedValueOnce(jsonResponse({ items: [{ ...row, assignmentId }], total: 1, limit: 50, nextCursor: null }))
        .mockResolvedValueOnce(jsonResponse(row, 201));
      vi.stubGlobal("fetch", send);
      await expect(listVerifications({}, "token")).rejects.toThrow("Invalid verification queue");
      const failed = await reviewVerification(receipt.id, { assignmentId, decision: "rejected", notes: "Mismatch" }, "token")
        .catch(error => error);
      expect(failed).toBeInstanceOf(Error);
      expect(mustRecheckMutation(failed)).toBe(true);
      expect(send).toHaveBeenCalledTimes(2);
    }
  });

  it("requires a reviewer and decision time in a successful verification receipt", async () => {
    for (const invalid of [{ reviewerUserId: null }, { reviewedAt: null }]) {
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse({ ...receipt, ...invalid }, 201)));
      await expect(reviewVerification(receipt.id, { assignmentId, decision: "rejected", notes: "Mismatch" }, "token"))
        .rejects.toThrow("Missing verification receipt");
    }
  });

  it("rejects verification pages with invalid limits, totals and cursors", async () => {
    const page = { items: [{ ...verification, assignmentId }], limit: 50, total: 1, nextCursor: null };
    for (const invalid of [{ limit: 0 }, { limit: 101 }, { total: 0 }, { nextCursor: [] }]) {
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse({ ...page, ...invalid })));
      await expect(listVerifications({}, "token")).rejects.toThrow("Invalid verification queue");
    }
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

  it("serializes media review decisions", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(rpcAsset("rejected", "image", "profile"));
    vi.stubGlobal("fetch", fetchMock);

    await reviewMedia("media-1", { decision: "rejected", reasonCode: "policy_unrelated_media", reviewedSha256: "c".repeat(64), notes: "Mismatch" }, "admin-token");

    expect(fetchMock.mock.calls[0][0]).toBe("http://localhost:9091/media.AdminMediaService/ReviewMedia");
    expect(fetchMock.mock.calls[0][1]).toMatchObject({
      method: "POST"
    });
  });

  it.each(["REST", "media HTTP", "media gRPC"])("TC-SES-007-A expires only the initiating staff session on %s rejection", async transport => {
    let token = "first";
    let loginId = "first-login";
    const expire = vi.fn();
    const unsubscribe = staffExpiry.subscribe(() => token, expire, () => loginId);
    const request = () => transport === "REST" ? authMe(token) : listModerationQueue(token);
    vi.stubGlobal("fetch", vi.fn(async () => transport === "media gRPC" ? rpcResponse([], "16") : jsonResponse({}, 401)));
    try {
      const stale = request();
      token = "rotated";
      await expect(stale).rejects.toMatchObject({ statusCode: 401 });
      const replaced = request();
      loginId = "second-login";
      await expect(replaced).rejects.toMatchObject({ statusCode: 401 });
      expect(expire).not.toHaveBeenCalled();
      await expect(request()).rejects.toMatchObject({ statusCode: 401 });
      expect(expire).toHaveBeenCalledExactlyOnceWith();
    } finally {
      unsubscribe();
    }
  });

  it.each(["REST", "media HTTP", "media gRPC"])("TC-SES-002-B rechecks only the current staff workspace after %s denial", async transport => {
    let token = "staff";
    let loginId = "initial";
    const deny = vi.fn();
    const expire = vi.fn();
    const stop = staffAccessDenied.subscribe(() => token, deny, () => loginId);
    const stopExpiry = staffExpiry.subscribe(() => token, expire, () => loginId);
    const request = () => transport === "REST" ? listVerifications({}, token) : listModerationQueue(token);
    const fetchMock = vi.fn(async () => transport === "media gRPC" ? rpcResponse([], "7") : jsonResponse({}, 403));
    vi.stubGlobal("fetch", fetchMock);
    try {
      const rotated = request();
      token = "renewed";
      await expect(rotated).rejects.toMatchObject({ statusCode: 403 });
      const previous = request();
      loginId = "different";
      await expect(previous).rejects.toMatchObject({ statusCode: 403 });
      fetchMock.mockResolvedValueOnce(jsonResponse({}, 503));
      await expect(request()).rejects.toMatchObject({ statusCode: 503 });
      fetchMock.mockResolvedValueOnce(jsonResponse({}, 403));
      await expect(authMe(token)).rejects.toMatchObject({ statusCode: 403 });
      expect(deny).not.toHaveBeenCalled();
      await expect(request()).rejects.toMatchObject({ statusCode: 403 });
      expect(deny).toHaveBeenCalledExactlyOnceWith();
      expect(expire).not.toHaveBeenCalled();
    } finally {
      stop();
      stopExpiry();
    }
  });

  it("TC-SES-002-B directs refused staff sign-in to an administrator without disclosing role details", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse({
      code: "STAFF_ACCESS_UNAVAILABLE", message: "private assignment details"
    }, 403)));
    const failure = await login({ username: "staff", password: "fixture", otp: "123456" }).catch(error => error);
    expect(formatUiError(failure, "Sign in again.")).toBe("Contact your administrator to check your staff access.");
  });

  it("TC-LNG-004-A maps verification paging feedback from the response status and code, never its prose", async () => {
    const transport = vi.fn();
    vi.stubGlobal("fetch", transport);
    for (const [status, code, expected] of [
      [400, "PAGE_RESTART_REQUIRED", staffTools.restart],
      [400, "UNKNOWN", staffTools.invalid],
      [401, "PAGE_RESTART_REQUIRED", staffTools.expired],
      [403, "UNKNOWN", staffTools.denied],
      [404, "UNKNOWN", staffTools.missing],
      [409, "UNKNOWN", staffTools.changed],
      [413, "UNKNOWN", staffTools.tooLarge],
      [422, "UNKNOWN", staffTools.invalid],
      [429, "UNKNOWN", staffTools.slowDown],
      [503, "STAFF_ACCESS_UNAVAILABLE", staffTools.queueFailed],
    ] as const) {
      transport.mockResolvedValueOnce(jsonResponse({ code, message: "private-marker" }, status));
      const error = await listVerifications({ cursor: "stale" }, "test-token").catch(failure => failure);
      expect(error).toMatchObject({ statusCode: status });
      expect(formatUiError(error, staffTools.queueFailed)).toBe(expected);
    }
    expect(formatUiError(new Error("private-marker"), staffTools.queueFailed)).toBe(staffTools.queueFailed);
    expect(formatUiError("private-marker", staffTools.queueFailed)).toBe(staffTools.queueFailed);
  });

  it("TC-LNG-004-B formats staff dates and numbers and replaces invalid values with packaged labels", () => {
    expect(formatDate(null)).toBe(staffTools.dateMissing);
    expect(formatDate("private-diagnostic")).toBe(staffTools.dateMissing);
    const date = formatDate("2026-01-15T12:30:00+05:30");
    expect(date).toContain("2026");
    expect(date).toBe(formatDate("2026-01-15T07:00:00Z"));
    expect(formatStaffNumber(0, 2)).toBe("0.00");
    expect(formatStaffNumber(1000.25, 1)).toBe("1000.3");
    for (const invalid of [Infinity, -Infinity, NaN]) {
      expect(formatStaffNumber(invalid)).toBe(staffTools.numberMissing);
    }
  });
});
