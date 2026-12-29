import { rpcAsset, rpcPage, rpcTicket } from "../../packages/media-client/test/fixture";
import { PeoplePager, formatUiError, mustRecheckMutation } from "@illamhelp/shared-types";
import { contactPeople } from "./member-details";
import directoryCards from "../../tests/postgres/fixtures/people-search-response.json";
import { invitationReceipt } from "../../packages/shared-types/test/connection-fixture";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("expo-crypto", () => ({ randomUUID: () => crypto.randomUUID() }));
vi.mock("react-native", () => ({ Platform: { OS: "ios" } }));
vi.mock("./analytics", () => {
  const trackEvent = vi.fn();
  return { trackEvent, captureAnalytics: () => trackEvent };
});

import { trackEvent } from "./analytics";
import {
  blockMember,
  cancelBooking,
  canViewConsent,
  completeMediaUpload,
  createMediaUploadTicket,
  createJob,
  type JobRecord,
  formatDate,
  getJob,
  getProfileByUserId,
  getMyVerification,
  submitVerification,
  getProfileSharingImpact,
  getUnreadNotificationCount,
  grantConsent,
  listConnections,
  listConnectionsPage,
  listConsentRequests,
  listJobApplications,
  listJobInventory,
  listNotifications,
  listPublicApprovedMediaPage,
  listSafetyReports,
  logoutSession,
  refreshSession,
  register,
  relationshipPage,
  reportSafety,
  requestAccountDeletion,
  requestConsentAccess,
  requestConnection,
  resolveConsentRequest,
  revokeConsent,
  searchPeople,
  sendMemberVerification,
  setApplicantShortlisted,
  updateMyProfile
} from "./api";

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json" }
  });
}

describe("mobile API client", () => {
  it("blocks job commands and upload tickets when the packaged instructions change", async () => {
    const { jobNative } = await import("@illamhelp/shared-types/messages/jobNative");
    const original = jobNative.viewDetails;
    const send = vi.fn();
    vi.stubGlobal("fetch", send);
    try {
      Reflect.set(jobNative, "viewDetails", "unexpected");
      await expect(cancelBooking("job", { applicationId: null, reason: "changed" }, "owner"))
        .rejects.toThrow("MESSAGE_UNAVAILABLE");
      await expect(createMediaUploadTicket({
        kind: "image", contentType: "image/png", fileSizeBytes: 12, checksumSha256: "a".repeat(64),
        originalFileName: "photo.png", purpose: "job", jobId: "job"
      }, "owner")).rejects.toThrow("MESSAGE_UNAVAILABLE");
      expect(send).not.toHaveBeenCalled();
    } finally {
      Reflect.set(jobNative, "viewDetails", original);
      vi.unstubAllGlobals();
    }
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it("TC-PPL-010-A blocks an unconnected member directly on iPhone and retries an unconfirmed response", async () => {
    const send = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ status: "pending" }))
      .mockResolvedValueOnce(jsonResponse({ status: "blocked", privateNote: "private" }));
    vi.stubGlobal("fetch", send);
    await expect(blockMember("member_42", "original")).rejects.toThrow("confirm the block");
    await expect(blockMember("member_42", "renewed")).resolves.toEqual({ status: "blocked" });
    expect(send).toHaveBeenCalledTimes(2);
    const key = send.mock.calls[0][1].headers.get("Idempotency-Key");
    expect(key).toBeTruthy();
    for (const [url, request] of send.mock.calls) {
      expect(url).toBe("http://localhost:4000/api/people/block");
      expect(request.method).toBe("POST");
      expect(JSON.parse(request.body)).toEqual({ targetUserId: "member_42" });
      expect(request.headers.get("Idempotency-Key")).toBe(key);
    }
    expect(send.mock.calls[1][1].headers.get("Authorization")).toBe("Bearer renewed");
    expect(trackEvent).not.toHaveBeenCalled();
  });

  it.each(["member", "job", "interaction", "media"] as const)(
    "TC-SUP-002-A sends only the intended %s report fields on iPhone, even after a malformed receipt", async subjectType => {
      const subjectId = subjectType === "member" ? "member_42" : crypto.randomUUID();
      const input = { subjectType, subjectId, reason: "harassment" as const, details: "   ", downloadUrl: "private" };
      const receipt = { id: crypto.randomUUID(), status: "in_review", createdAt: new Date().toISOString() };
      const send = vi.fn()
        .mockResolvedValueOnce(jsonResponse({ ...receipt, id: "private" }, 201))
        .mockResolvedValueOnce(jsonResponse({ ...receipt, reporter: "private" }, 201))
        .mockResolvedValueOnce(jsonResponse(receipt, 201));
      vi.stubGlobal("fetch", send);
      await expect(reportSafety(input, "first")).rejects.toThrow("confirm your report");
      await expect(reportSafety(input, "first")).rejects.toThrow("confirm your report");
      await expect(reportSafety(input, "second")).resolves.toEqual(receipt);
      expect(send).toHaveBeenCalledTimes(3);
      const key = send.mock.calls[0][1].headers.get("Idempotency-Key");
      expect(key).toBeTruthy();
      for (const [url, request] of send.mock.calls) {
        expect(url).toBe("http://localhost:4000/api/safety/reports");
        expect(request.method).toBe("POST");
        expect(JSON.parse(request.body)).toEqual({ subjectType, subjectId, reason: "harassment" });
        expect(request.headers.get("Idempotency-Key")).toBe(key);
      }
      expect(trackEvent).not.toHaveBeenCalled();
    }
  );

  it("TC-HLP-004-A reads private iPhone receipts without sending a reference in the URL or telemetry", async () => {
    const receipt = { id: crypto.randomUUID(), status: "escalated", createdAt: new Date().toISOString() };
    const send = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ items: [receipt], nextCursor: "next_older" }))
      .mockResolvedValueOnce(jsonResponse({ items: [], nextCursor: null }))
      .mockResolvedValueOnce(jsonResponse({ items: [{ ...receipt, details: "private" }], nextCursor: null }))
      .mockResolvedValueOnce(jsonResponse({ items: [receipt, receipt], nextCursor: null }));
    vi.stubGlobal("fetch", send);
    await expect(listSafetyReports("first")).resolves.toEqual({ items: [receipt], nextCursor: "next_older" });
    await expect(listSafetyReports("renewed", "next_older")).resolves.toEqual({ items: [], nextCursor: null });
    await expect(listSafetyReports("renewed")).rejects.toThrow("load your reports");
    await expect(listSafetyReports("renewed")).rejects.toThrow("load your reports");
    for (const [url, options] of send.mock.calls) {
      expect(url).toBe("http://localhost:4000/api/safety/reports");
      expect(options.method).toBe("GET");
      expect(options.cache).toBe("no-store");
      expect(options.headers.has("Idempotency-Key")).toBe(false);
      expect(options.body).toBeUndefined();
    }
    expect(send.mock.calls[0][1].headers.has("X-Report-Cursor")).toBe(false);
    expect(send.mock.calls[1][1].headers.get("X-Report-Cursor")).toBe("next_older");
    expect(send.mock.calls[1][1].headers.get("Authorization")).toBe("Bearer renewed");
    expect(trackEvent).not.toHaveBeenCalled();
  });

  it("TC-INT-004-A translates failures without exposing validation details, paths or query values", async () => {
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce(jsonResponse({ message: ["SQL failed", "private"], code: "sensitive-failure" }, 400))
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(jsonResponse({ code: "VERIFICATION_PENDING", message: "private" }, 409))
      .mockRejectedValueOnce(new Error("private")));
    for (const expected of [
      "Check the details you entered and try again.",
      "Refresh to check.",
      "You already have a request in review. Refresh verification to check its status.",
      "Refresh to check."
    ]) {
      const failure = await getMyVerification("member").catch((error: unknown) => error);
      expect(failure).toBeInstanceOf(Error);
      expect(String(failure)).not.toMatch(/private|SQL|profiles/);
      expect(formatUiError(failure, "Refresh to check.")).toBe(expected);
    }
  });

  it.each([408, 409, 503])("TC-REL-004-A checks verification status after %i without a second write", async status => {
    const current = { id: "request", documentMediaIds: ["file"], status: "pending", bookingEligible: false,
      documentType: "government_id", createdAt: "2026-06-15 11:59:59.920112+00" };
    const send = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ code: status === 409 ? "VERIFICATION_PENDING" : undefined }, status))
      .mockResolvedValueOnce(jsonResponse(current));
    vi.stubGlobal("fetch", send);
    const failure = await submitVerification({ documentType: "government_id", documentMediaIds: ["file"] }, "member")
      .catch((error: unknown) => error);
    expect(mustRecheckMutation(failure)).toBe(true);
    await expect(getMyVerification("member")).resolves.toMatchObject(current);
    expect(send.mock.calls.map(([, init]) => init.method || "GET")).toEqual(["POST", "GET"]);
    expect(trackEvent).not.toHaveBeenCalled();
  });

  it("rejects mismatched verification receipts and unconfirmed deletions", async () => {
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce(jsonResponse({ id: "request", status: "pending", bookingEligible: false, documentMediaIds: ["another"],
        documentType: "government_id", createdAt: "2026-06-15T12:00:00Z" }))
      .mockResolvedValueOnce(jsonResponse({}))
      .mockResolvedValueOnce(jsonResponse(null))
      .mockResolvedValueOnce(jsonResponse({ accepted: false })));
    await expect(submitVerification({ documentType: "government_id", documentMediaIds: ["file"] }, "member"))
      .rejects.toThrow("Couldn’t confirm the submitted documents.");
    await expect(getMyVerification("member")).rejects.toThrow("Couldn’t confirm verification status.");
    await expect(getMyVerification("member")).resolves.toBeNull();
    await expect(requestAccountDeletion("DELETE", "member")).rejects.toThrow("Couldn’t confirm the deletion request.");
    expect(trackEvent).not.toHaveBeenCalled();
  });

  it("VER-003 rejects missing document types and unusable rejection cutoffs before rendering", async () => {
    const prior = { id: "previous", status: "rejected", bookingEligible: false, documentMediaIds: ["old"] };
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce(jsonResponse({ ...prior, createdAt: "2026-06-15T12:00:00Z" }))
      .mockResolvedValueOnce(jsonResponse({ ...prior, documentType: "government_id" }))
      .mockResolvedValueOnce(jsonResponse({ ...prior, documentType: "government_id", createdAt: "bad date" })));
    for (let read = 0; read < 3; read++) await expect(getMyVerification("member")).rejects.toThrow();
  });

  it("reaches the 101st accepted contact after a retry without bulk profile lookups", async () => {
    const first = { id: "a", userAId: "me", userBId: "first", status: "accepted", displayName: "Mira" };
    const last = { ...first, id: "b", userAId: "last", userBId: "me" };
    const rows = Array.from({ length: 99 }, (_, index) => ({ ...first, id: `id${index}`, userBId: `peer${index}` }));
    const send = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ items: [first, ...rows.slice(0, 49)], nextCursor: "next" }))
      .mockResolvedValueOnce(jsonResponse({ items: rows.slice(49), nextCursor: "after" }))
      .mockRejectedValueOnce(new TypeError("offline"))
      .mockResolvedValueOnce(jsonResponse({ items: [first, last, { ...first, id: "c", status: "blocked" },
        { ...first, id: "d", userAId: "other" }], nextCursor: null }));
    vi.stubGlobal("fetch", send);
    const pager = new PeoplePager((cursor, signal) => relationshipPage("accepted", "token", cursor, signal), row => row.id);
    await pager.load();
    await pager.load(true);
    await pager.load(true);
    expect(pager.snapshot().nextCursor).toBe("after");
    expect(pager.snapshot().error).toBeTruthy();
    await pager.load(true);
    const choices = contactPeople(pager.snapshot().items, "me");
    expect(choices).toHaveLength(101);
    expect([choices[0], choices[100]]).toEqual([
      { connectionId: "a", memberId: "first", label: "Mira (@first)" },
      { connectionId: "b", memberId: "last", label: "Mira (@last)" }
    ]);
    expect(send).toHaveBeenCalledTimes(4);
    for (const [url] of send.mock.calls) expect(url).toContain("/people/accepted");
    expect(send.mock.calls[2][0]).toContain("cursor=after");
    expect(send.mock.calls[3][0]).toBe(send.mock.calls[2][0]);
  });

  const draft = { category: "Plumbing", title: "Fix a tap", description: "Repair the leak",
    locationText: "Pune", visibility: "public" as const };
  const posted: JobRecord = {
    ...draft, id: "ae339bb4-5f60-4892-b400-14812906cc66", status: "posted",
    seekerUserId: "c786f742-8bc0-415a-8e7e-74ff3b1c3b9b", seekerRating: null,
    locationLatitude: null, locationLongitude: null, assignedProviderUserId: null,
    acceptedApplicationId: null, assignmentRevokeUntil: null, serverNow: null,
    createdAt: "2026-12-22T12:00:00Z", updatedAt: "2026-12-22T12:00:00Z"
  };

  it.each([403, 404])("TC-REL-004-A keeps a lost posting key through HTTP %i and restored access", async status => {
    const next = { ...posted, id: "012328df-f40e-4205-82c0-d48b0cbae96b" };
    const send = vi.fn().mockRejectedValueOnce(new Error("lost response"))
      .mockResolvedValueOnce(jsonResponse({}, status))
      .mockResolvedValueOnce(jsonResponse(posted, 201))
      .mockResolvedValueOnce(jsonResponse(next, 201));
    vi.stubGlobal("fetch", send);
    await expect(createJob(draft, "first-token")).rejects.toThrow();
    await expect(createJob(draft, "restricted-token")).rejects.toMatchObject({ status });
    expect(send).toHaveBeenCalledTimes(2);
    await expect(createJob(draft, "renewed-token")).resolves.toEqual(posted);
    await expect(createJob(draft, "renewed-token")).resolves.toEqual(next);
    const headers = send.mock.calls.map(([, options]) => new Headers(options.headers));
    const keys = headers.map(h => h.get("Idempotency-Key"));
    expect(keys[0]).toMatch(/^\d{10}\.[a-f0-9-]{36}$/);
    expect(keys.slice(0, 3)).toEqual([keys[0], keys[0], keys[0]]);
    expect(headers[2].get("Authorization")).toBe("Bearer renewed-token");
    expect(keys[3]).toBeTruthy();
    expect(keys[3]).not.toBe(keys[0]);
  });

  it.each([
    ["204", new Response(null, { status: 204 })],
    ["null", jsonResponse(null, 201)],
    ["empty object", jsonResponse({}, 201)],
    ["missing poster", jsonResponse({ ...posted, seekerUserId: " " }, 201)]
  ])("TC-REL-004-A retains a posting key after an incomplete receipt (%s)", async (_, response) => {
    const send = vi.fn().mockResolvedValueOnce(response).mockResolvedValueOnce(jsonResponse(posted, 201));
    vi.stubGlobal("fetch", send);
    await expect(createJob(draft, "member")).rejects.toThrow();
    expect(send).toHaveBeenCalledTimes(1);
    expect(trackEvent).not.toHaveBeenCalled();
    await expect(createJob(draft, "member")).resolves.toEqual(posted);
    const keys = send.mock.calls.map(([, options]) => options.headers.get("Idempotency-Key"));
    expect(keys[0]).toBeTruthy();
    expect(keys[1]).toBe(keys[0]);
  });

  it("includes the iPhone cancellation target in the retry identity, even for a posting without a worker", async () => {
    const send = vi.fn().mockRejectedValueOnce(new TypeError("offline"))
      .mockResolvedValueOnce(jsonResponse({ message: "Assignment changed." }, 409))
      .mockResolvedValueOnce(jsonResponse({ status: "cancelled" }));
    vi.stubGlobal("fetch", send);
    const posted = { applicationId: null, reason: "No longer needed." };
    const assigned = { ...posted, applicationId: "9dce24d7-66e8-4ba5-99c3-f96c623b8b45" };
    await expect(cancelBooking("job", posted, "owner")).rejects.toThrow("Couldn’t confirm the response.");
    await expect(cancelBooking("job", posted, "owner")).rejects.toMatchObject({ status: 409 });
    await expect(cancelBooking("job", assigned, "owner")).resolves.toMatchObject({ status: "cancelled" });
    const [[, first], [, second], [, third]] = send.mock.calls;
    expect(JSON.parse(first.body)).toEqual(posted);
    expect(JSON.parse(third.body)).toEqual(assigned);
    expect(second.headers.get("Idempotency-Key")).toBe(first.headers.get("Idempotency-Key"));
    expect(third.headers.get("Idempotency-Key")).not.toBe(first.headers.get("Idempotency-Key"));
  });

  it("reads a job by ID in one authenticated request", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ id: "job-id" }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(getJob("job-id", "member-token")).resolves.toMatchObject({ id: "job-id" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, options] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("http://localhost:4000/api/jobs/job-id");
    expect(new Headers(options.headers).get("Authorization")).toBe("Bearer member-token");
  });

  it("returns only the signed-in iPhone applicant's page and carries the session token", async () => {
    const ownPage = { items: [{ id: "mine", providerUserId: "worker" }], limit: 20, total: 1, nextCursor: null };
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(ownPage));
    vi.stubGlobal("fetch", fetchMock);
    await expect(listJobApplications("job", "worker-token")).resolves.toEqual(ownPage);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, options] = fetchMock.mock.calls[0];
    expect(url).toBe("http://localhost:4000/api/jobs/job/applications");
    expect(new Headers(options.headers).get("Authorization")).toBe("Bearer worker-token");
  });

  it("retries a private shortlist change with the same key and a fresh owner session on iPhone", async () => {
    const send = vi.fn()
      .mockRejectedValueOnce(new Error("lost response"))
      .mockResolvedValueOnce(jsonResponse({ id: "a", status: "shortlisted" }, 201))
      .mockResolvedValueOnce(jsonResponse({ id: "a", status: "applied" }, 201));
    vi.stubGlobal("fetch", send);
    await expect(setApplicantShortlisted("a", true, "first")).rejects.toThrow("Couldn’t confirm the response.");
    await expect(setApplicantShortlisted("a", true, "owner")).resolves.toMatchObject({ status: "shortlisted" });
    await expect(setApplicantShortlisted("a", false, "owner")).resolves.toMatchObject({ status: "applied" });
    const [[url, first], [retryUrl, retry], [removeUrl, remove]] = send.mock.calls;
    expect(url).toBe("http://localhost:4000/api/jobs/applications/a/shortlist");
    expect(retryUrl).toBe(url);
    expect(removeUrl).toBe("http://localhost:4000/api/jobs/applications/a/unshortlist");
    expect(retry.headers.get("Authorization")).toBe("Bearer owner");
    expect(first.headers.get("Idempotency-Key")).toBeTruthy();
    expect(retry.headers.get("Idempotency-Key")).toBe(first.headers.get("Idempotency-Key"));
    expect(remove.headers.get("Idempotency-Key")).not.toBe(first.headers.get("Idempotency-Key"));
    expect(send.mock.calls.every(([, options]) => options.method === "POST" && !options.body)).toBe(true);
    expect(trackEvent).not.toHaveBeenCalled();
  });

  it("refreshes with a refresh token and preserves the rejection status", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ accessToken: "new-access", refreshToken: "rotated" }))
      .mockResolvedValueOnce(jsonResponse({ message: "Invalid credentials" }, 401));
    vi.stubGlobal("fetch", fetchMock);

    await expect(refreshSession("old-refresh")).resolves.toMatchObject({ refreshToken: "rotated" });
    expect(fetchMock).toHaveBeenCalledWith("http://localhost:4000/api/auth/refresh", expect.objectContaining({
      method: "POST",
      body: JSON.stringify({ refreshToken: "old-refresh" })
    }));
    await expect(refreshSession("rejected")).rejects.toMatchObject({ status: 401 });
  });

  it("ends the native password session with its current refresh token", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ success: true }, 201));
    vi.stubGlobal("fetch", fetchMock);
    await logoutSession("rotated");
    expect(fetchMock).toHaveBeenCalledWith("http://localhost:4000/api/auth/logout", expect.objectContaining({
      method: "POST", body: JSON.stringify({ refreshToken: "rotated" })
    }));
  });

  it.each(["SERVICE_BUSY", "REFRESH_UNCONFIRMED"])(
    "TC-SES-007-A preserves the renewal error code %s without echoing transport details", async code => {
      const response = jsonResponse({ code, message: "private fixture" }, 503);
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response));
      await expect(refreshSession("old-refresh")).rejects.toMatchObject({
        status: 503, code, message: expect.not.stringContaining("private fixture")
      });
    }
  );

  it("uses the iOS local API and encodes cursor requests", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ items: [], partial: true, limit: 50, nextCursor: null }))
      .mockResolvedValueOnce(rpcPage(50));
    vi.stubGlobal("fetch", fetchMock);

    const result = await listJobInventory("discover", "token", { q: " tap ", sort: "newest" }, "timestamp/id");
    expect(result.partial).toBe(true);
    await listPublicApprovedMediaPage("member/name", "token", "next cursor");

    expect(fetchMock.mock.calls[0][0]).toBe("http://localhost:4000/api/jobs/discover?sort=newest&q=tap&cursor=timestamp%2Fid");
    expect(new Headers((fetchMock.mock.calls[0][1] as RequestInit).headers).get("Authorization"))
      .toBe("Bearer token");
    expect(fetchMock.mock.calls[1][0]).toBe("http://localhost:9091/media.MediaService/ListProfileMedia");
  });

  it("requests a recommended radius search and preserves the public reason", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({
      items: [{ id: "near", reason: { match: "trade", radiusKm: 10 } }],
      sort: "recommended", recommendedAvailable: true, limit: 20, nextCursor: null
    }));
    vi.stubGlobal("fetch", fetchMock);
    const result = await listJobInventory("discover", "token", {
      sort: "recommended", category: "plumbing", area: "Pune",
      radius: { latitude: 18.52, longitude: 73.86, radiusKm: 10 }
    });
    const url = new URL(String(fetchMock.mock.calls[0][0]));
    expect(Object.fromEntries(url.searchParams)).toEqual({
      sort: "recommended", category: "plumbing", area: "Pune", latitude: "18.52", longitude: "73.86", radiusKm: "10"
    });
    expect(result.items[0].job?.reason).toEqual({ match: "trade", radiusKm: 10 });
    expect(result.sort).toBe("recommended");
  });

  it("normalizes cursor-page consent data for list screens", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse({
      items: [{ id: "request-1" }],
      limit: 50,
      nextCursor: null
    })));

    await expect(listConsentRequests("token")).resolves.toEqual([{ id: "request-1" }]);
  });

  it("does not count a resolved request or stopped share returned on retry as new sharing", async () => {
    const send = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ id: "request", status: "cancelled" }))
      .mockResolvedValueOnce(jsonResponse({ id: "grant", status: "revoked" }))
      .mockResolvedValueOnce(jsonResponse({ id: "grant", status: "active", expiresAt: "2020-01-01T00:00:00Z" }))
      .mockResolvedValueOnce(jsonResponse({ id: "grant", status: "active" }));
    vi.stubGlobal("fetch", send);
    const purpose = "Agree a date";
    const payload = { grantedFields: ["phone" as const], purpose };
    await requestConsentAccess({ connectionId: "pair", ownerUserId: "owner", requestedFields: ["phone"], purpose }, "token");
    await grantConsent("request", payload, "token");
    await grantConsent("expired", payload, "token");
    expect(trackEvent).not.toHaveBeenCalled();
    await grantConsent("active", payload, "token");
    expect(trackEvent).toHaveBeenCalledExactlyOnceWith("consent_granted", { surface: "mobile", field_count: 1 });
  });

  it.each([
    ["request-access", (token: string) => requestConsentAccess({
      ownerUserId: "owner", connectionId: "pair", requestedFields: ["email"], purpose: "Arrange a visit"
    }, token)],
    ["r%2F1/grant", (token: string) => grantConsent("r/1", { grantedFields: ["email"], purpose: "Arrange a visit" }, token)],
    ["r%2F1/decline", (token: string) => resolveConsentRequest("r/1", "decline", token)],
    ["r%2F1/withdraw", (token: string) => resolveConsentRequest("r/1", "withdraw", token)],
    ["g%2F1/revoke", (token: string) => revokeConsent("g/1", { reason: "Visit ended" }, token)]
  ] as const)("keeps the same contact action on a lost reply and token renewal for %s", async (path, act) => {
    const send = vi.fn()
      .mockRejectedValueOnce(new Error("Network request failed"))
      .mockResolvedValueOnce(jsonResponse({ id: "confirmed" }));
    vi.stubGlobal("fetch", send);
    await expect(act("first-token")).rejects.toThrow();
    await expect(act("renewed-token")).resolves.toMatchObject({ id: "confirmed" });
    const [[url, original], [retryUrl, retry]] = send.mock.calls;
    expect(url).toBe(`http://localhost:4000/api/consent/${path}`);
    expect(retryUrl).toBe(url);
    expect(retry).toMatchObject({ method: "POST", body: original.body });
    const key = original.headers.get("Idempotency-Key");
    expect(key).toMatch(/^\d{10}\.[a-f0-9-]{36}$/);
    expect(retry.headers.get("Idempotency-Key")).toBe(key);
    expect(retry.headers.get("Authorization")).toBe("Bearer renewed-token");
  });

  it.each([undefined, null, -1, 1.5, "0"])("does not treat an invalid count (%s) as an empty iPhone inbox", async unreadCount => {
    const send = vi.fn().mockResolvedValueOnce(jsonResponse({ unreadCount }))
      .mockResolvedValueOnce(jsonResponse({ items: [], unreadCount }))
      .mockResolvedValueOnce(jsonResponse({ unreadCount: 0 }));
    vi.stubGlobal("fetch", send);
    await expect(getUnreadNotificationCount("user")).rejects.toThrow("Unread count unavailable");
    await expect(listNotifications({}, "user")).rejects.toThrow("Unread count unavailable");
    await expect(getUnreadNotificationCount("user")).resolves.toEqual({ unreadCount: 0 });
  });

  it("passes notification filters and keeps the status without server details", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ items: [], limit: 50, nextCursor: "more", unreadCount: 2 }))
      .mockResolvedValueOnce(jsonResponse({ message: "Authentication required" }, 401));
    vi.stubGlobal("fetch", fetchMock);

    await expect(listNotifications({ unreadOnly: true, limit: 50, cursor: "more" }, "token"))
      .resolves.toMatchObject({ unreadCount: 2, nextCursor: "more" });
    expect(fetchMock.mock.calls[0][0]).toBe(
      "http://localhost:4000/api/notifications?unreadOnly=true&limit=50&cursor=more"
    );
    await expect(listJobInventory("discover", "expired")).rejects.toMatchObject({ status: 401, message: "Request failed with 401" });
  });

  it("serializes mobile policy acceptance during registration", async () => {
    const receipt = { code: "EMAIL_VERIFICATION_REQUIRED" };
    const fetchMock = vi.fn().mockResolvedValueOnce(jsonResponse(receipt, 202))
      .mockResolvedValueOnce(jsonResponse(receipt, 200))
      .mockResolvedValueOnce(jsonResponse({ accessToken: "token" }, 202))
      .mockResolvedValueOnce(jsonResponse({ ...receipt, refreshToken: "token" }, 202));
    vi.stubGlobal("fetch", fetchMock);

    const payload = {
      username: "member",
      email: "member@example.com",
      password: "StrongPass#2026",
      firstName: "Member",
      acceptedTermsVersion: "2026-06-14",
      acceptedPrivacyPolicyVersion: "2026-06-14",
      acceptedLegalAt: "2026-06-14T12:00:00Z",
      acceptanceSource: "mobile"
    } as const;
    await expect(register(payload)).resolves.toEqual(receipt);
    for (let bad = 0; bad < 3; bad++) await expect(register(payload)).rejects.toThrow();

    expect(fetchMock.mock.calls[0][0]).toBe("http://localhost:4000/api/auth/register");
    expect(fetchMock.mock.calls[0][1]).toMatchObject({
      method: "POST",
      body: JSON.stringify({
        username: "member",
        email: "member@example.com",
        password: "StrongPass#2026",
        firstName: "Member",
        acceptedTermsVersion: "2026-06-14",
        acceptedPrivacyPolicyVersion: "2026-06-14",
        acceptedLegalAt: "2026-06-14T12:00:00Z",
        acceptanceSource: "mobile"
      })
    });
  });

  it("requests a verification email for the authenticated member without sending a mailbox", async () => {
    const send = vi.fn().mockResolvedValueOnce(jsonResponse({ code: "EMAIL_VERIFICATION_REQUIRED" }, 202))
      .mockResolvedValueOnce(jsonResponse({ accessToken: "private" }, 202))
      .mockResolvedValueOnce(jsonResponse({ code: "EMAIL_VERIFICATION_UNAVAILABLE" }, 503));
    vi.stubGlobal("fetch", send);
    await sendMemberVerification("candidate");
    expect(send.mock.calls[0][0]).toMatch(/\/auth\/member-email-verification$/);
    expect(send.mock.calls[0][1]).toMatchObject({ method: "POST", body: "{}" });
    expect(send.mock.calls[0][1].headers.get("Authorization")).toBe("Bearer candidate");
    await expect(sendMemberVerification("candidate")).rejects.toThrow();
    await expect(sendMemberVerification("candidate")).rejects.toMatchObject({ status: 503, code: "EMAIL_VERIFICATION_UNAVAILABLE" });
  });

  it("normalizes connection lists and encodes page cursors", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ items: [{ id: "connection-1" }], nextCursor: null, limit: 50 }))
      .mockResolvedValueOnce(jsonResponse({ items: [], limit: 50, nextCursor: null }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(listConnections("token")).resolves.toEqual([{ id: "connection-1" }]);
    await listConnectionsPage("token", "cursor/with space");

    expect(fetchMock.mock.calls[0][0]).toBe("http://localhost:4000/api/connections");
    expect(fetchMock.mock.calls[1][0]).toBe(
      "http://localhost:4000/api/connections?cursor=cursor%2Fwith%20space"
    );
  });

  it("builds profile and connection search requests from customer input", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ userId: "member/name" }))
      .mockResolvedValueOnce(jsonResponse({ items: directoryCards, limit: 20, nextCursor: null }))
      .mockResolvedValueOnce(jsonResponse({ userId: "me" }));
    vi.stubGlobal("fetch", fetchMock);

    await getProfileByUserId("member/name", "token");
    const matches = await searchPeople("workers", { q: "  plumbing  ", area: "Pune" }, "token");
    expect(matches.items).toEqual(directoryCards);
    await updateMyProfile({ editToken: "stored", city: "Kochi", serviceCategories: ["plumber"] }, "token");

    expect(fetchMock.mock.calls[0][0]).toBe("http://localhost:4000/api/profiles/member%2Fname");
    expect(fetchMock.mock.calls[1][0]).toBe(
      "http://localhost:4000/api/people/workers?q=plumbing&area=Pune"
    );
    expect(fetchMock.mock.calls[2][1]).toMatchObject({
      method: "PATCH",
      body: JSON.stringify({ editToken: "stored", city: "Kochi", serviceCategories: ["plumber"] })
    });
  });

  it("pages affected contacts by field only and excludes both review keys from analytics", async () => {
    const patch = { editToken: "saved", sharingToken: "reviewed", phone: "+919800000012",
      clearFields: ["alternatePhone" as const, "fullAddress" as const] };
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ items: [], nextCursor: null, editToken: "saved", sharingToken: "reviewed" }))
      .mockResolvedValueOnce(jsonResponse({ userId: "me" }));
    vi.stubGlobal("fetch", fetchMock);
    await getProfileSharingImpact(["phone", "alternatePhone", "fullAddress"], "token", "next/page +");
    expect(fetchMock.mock.calls[0][0]).toBe(
      "http://localhost:4000/api/profiles/me/sharing-impact?fields=phone,alternatePhone,fullAddress&cursor=next%2Fpage%20%2B"
    );
    expect(new Headers(fetchMock.mock.calls[0][1].headers).get("Authorization")).toBe("Bearer token");
    expect(trackEvent).not.toHaveBeenCalled();
    await updateMyProfile(patch, "token");
    expect(fetchMock.mock.calls[1][1]).toMatchObject({ method: "PATCH", body: JSON.stringify(patch) });
    expect(trackEvent).toHaveBeenCalledExactlyOnceWith("profile_updated", { surface: "mobile", fields_changed_count: 3 });
  });

  it("discards a late profile reply without attributing the previous account’s edit to another member", async () => {
    const save = new AbortController();
    // Simulate a native transport completing despite cancellation.
    const fetchMock = vi.fn().mockResolvedValueOnce(jsonResponse({ userId: "previous" }));
    vi.stubGlobal("fetch", fetchMock);
    const reply = updateMyProfile({ editToken: "snapshot", city: "Mumbai" }, "previous", save.signal);
    save.abort();
    expect(fetchMock.mock.calls[0][1].signal.aborted).toBe(true);
    await expect(reply).rejects.toThrow("Profile save interrupted.");
    expect(trackEvent).not.toHaveBeenCalled();
  });

  it("TC-PPL-006-A retains one retry key until a matching invitation receipt, including a declined replay", async () => {
    const intent = { targetUserId: "Sam", viewerId: "PrivateViewer" };
    const row = invitationReceipt("privateviewer", "sam");
    const closed = invitationReceipt("privateviewer", "sam", "declined");
    const wrongStatus = [jsonResponse(row, 200), jsonResponse(row, 202), new Response(null, { status: 204 })];
    const invalid = [null, {}, { ...row, invitationId: null }, { ...row, userAId: "Other" },
      { ...closed, userBId: "Other" }, { ...row, requestedByUserId: "Other" },
      { ...row, status: "unknown" }, { ...closed, status: "blocked" }];
    const send = vi.fn();
    for (const reply of wrongStatus) send.mockResolvedValueOnce(reply);
    for (const body of invalid) send.mockResolvedValueOnce(jsonResponse(body, 201));
    send.mockResolvedValueOnce(jsonResponse(closed, 201)).mockResolvedValueOnce(jsonResponse(row, 201));
    vi.stubGlobal("fetch", send);
    for (let index = 0; index < wrongStatus.length; index++) {
      await expect(requestConnection(intent, "token")).rejects.toThrow();
    }
    for (let index = 0; index < invalid.length; index++) {
      await expect(requestConnection(intent, "token")).rejects.toThrow("Couldn’t confirm this connection");
    }
    await expect(requestConnection(intent, "renewed")).resolves.toEqual(closed);
    expect(send).toHaveBeenCalledTimes(wrongStatus.length + invalid.length + 1);
    expect(trackEvent).not.toHaveBeenCalled();
    await expect(requestConnection(intent, "renewed", "search")).resolves.toEqual(row);
    const keys = send.mock.calls.map(([, options]) => options.headers.get("Idempotency-Key"));
    expect(keys[0]).toBeTruthy();
    expect(new Set(keys.slice(0, -1)).size).toBe(1);
    expect(keys.at(-1)).not.toBe(keys[0]);
    for (const [, request] of send.mock.calls) {
      expect(JSON.parse(request.body)).toEqual({ targetUserId: "Sam" });
    }
    expect(send.mock.calls.at(-2)?.[1].headers.get("Authorization")).toBe("Bearer renewed");
  });

  it.each([40, 41, 64])("TC-IDN-004-A keeps the full %i-character member ID through invitation and contact checks", async length => {
    const ownerUserId = "-" + "a".repeat(length - 2) + ".";
    const send = vi.fn().mockResolvedValueOnce(jsonResponse(invitationReceipt("viewer", ownerUserId), 201))
      .mockResolvedValueOnce(jsonResponse({ id: "request" }))
      .mockResolvedValueOnce(jsonResponse({ allowed: false }));
    vi.stubGlobal("fetch", send);
    const result = { targetUserId: ownerUserId, viewerId: "viewer", displayName: "Private name" };
    await requestConnection(result, "token", "search");
    await requestConsentAccess({ ownerUserId, connectionId: "pair", requestedFields: ["phone"], purpose: "Arrange visit" }, "token");
    await canViewConsent({ ownerUserId, field: "phone" }, "token");
    expect(send.mock.calls[0][0]).toBe("http://localhost:4000/api/connections/request");
    expect(JSON.parse(send.mock.calls[0][1].body)).toEqual({ targetUserId: ownerUserId });
    expect(JSON.parse(send.mock.calls[1][1].body).ownerUserId).toBe(ownerUserId);
    expect(JSON.parse(send.mock.calls[2][1].body)).toEqual({ ownerUserId, field: "phone" });
  });

  it("serializes consent and media mutations with bearer auth", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ allowed: true }))
      .mockResolvedValueOnce(jsonResponse({ id: "request-1" }))
      .mockResolvedValueOnce(rpcTicket())
      .mockResolvedValueOnce(rpcAsset("approved", "image", "profile"));
    vi.stubGlobal("fetch", fetchMock);

    await canViewConsent({ ownerUserId: "owner", field: "phone" }, "token");
    await requestConsentAccess({
      ownerUserId: "owner",
      connectionId: "connection",
      requestedFields: ["phone"],
      purpose: "Coordinate the job"
    }, "token");
    await createMediaUploadTicket({
      kind: "image",
      contentType: "image/jpeg",
      fileSizeBytes: 123,
      checksumSha256: "abc",
      originalFileName: "proof.jpg",
      purpose: "profile"
    }, "token");
    await completeMediaUpload("media/1", { etag: "etag" }, "token");

    expect(fetchMock.mock.calls[0][1]).toMatchObject({
      method: "POST",
      body: JSON.stringify({ ownerUserId: "owner", field: "phone" })
    });
    expect(fetchMock.mock.calls[0][1].headers.has("Idempotency-Key")).toBe(false);
    expect(fetchMock.mock.calls[1][0]).toBe("http://localhost:4000/api/consent/request-access");
    expect(fetchMock.mock.calls[2][1]).toMatchObject({ method: "POST" });
    expect(fetchMock.mock.calls[3][0]).toBe("http://localhost:9091/media.MediaService/CompleteUpload");
    expect(new Headers((fetchMock.mock.calls[3][1] as RequestInit).headers).get("Authorization"))
      .toBe("Bearer token");
  });

  it("adds request context to network failures and formats dates defensively", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("Network down")));

    await expect(listJobInventory("discover", "token")).rejects.toThrow("Couldn’t confirm the response.");
    expect(formatDate(null)).toBe("-");
    expect(formatDate("not-a-date")).toBe("not-a-date");
    expect(formatDate("2026-11-19 12:05:32.855548+03")).toBe(
      formatDate("2026-11-19T09:05:32.855Z")
    );
  });
});
