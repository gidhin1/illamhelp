import { rpcAsset, rpcResponse, rpcTicket } from "../../../packages/media-client/test/fixture";
import { formatUiError, memberCommands, mustRecheckMutation } from "@illamhelp/shared-types";
import directoryCards from "../../../tests/postgres/fixtures/people-search-response.json";
import { invitationReceipt } from "../../../packages/shared-types/test/connection-fixture";
import { afterEach, describe, expect, it, vi } from "vitest";
import { hostedSession, WEB_SESSION_MARKER } from "./member-session";
import { subscribeMemberExpiry } from "./session-expiry";

import {
  ApiRequestError,
  blockMember,
  cancelBooking,
  canViewConsent,
  completeMediaUpload,
  createMediaUploadTicket,
  createJob,
  type JobRecord,
  formatDate,
  getJob,
  getMyVerification,
  requestAccountDeletion,
  submitVerification,
  getProfileByUserId,
  getProfileSharingImpact,
  grantConsent,
  listConnections,
  listConsentRequests,
  listConsentRequestsPage,
  listJobInventory,
  listMyMediaPage,
  listNotifications,
  login,
  markAllNotificationsRead,
  register,
  reportSafetyConcern,
  requestConsentAccess,
  requestConnection,
  resolveConsentRequest,
  revokeConsent,
  revokeJobAssignment,
  searchPeople,
  setJobApplicationShortlisted,
  updateMyProfile
} from "./api";

const hostedHandle = hostedSession("a".repeat(43));

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json" }
  });
}

describe("web API client", () => {
  it("does not journal or dispatch a job under another login while loading instructions", async () => {
    const send = vi.fn();
    const storage = { fingerprint: vi.fn(), read: vi.fn(), write: vi.fn(), remove: vi.fn() };
    vi.stubGlobal("fetch", send);
    try {
      const cancel = cancelBooking("job", { applicationId: null, reason: "changed" }, hostedHandle);
      const ticket = createMediaUploadTicket({
        kind: "image", contentType: "image/png", fileSizeBytes: 12, checksumSha256: "c".repeat(64),
        originalFileName: "photo.png", purpose: "job", jobId: "job"
      }, hostedHandle);
      memberCommands.clear();
      memberCommands.bind("another-member", storage);
      await Promise.all([cancel, ticket].map(write => expect(write).rejects.toThrow("sign-in changed")));
      expect(storage.fingerprint).not.toHaveBeenCalled();
      expect(send).not.toHaveBeenCalled();
    } finally {
      memberCommands.clear();
    }
  });

  it("blocks job commands and upload tickets when the packaged instructions change", async () => {
    const { jobLists } = await import("@illamhelp/shared-types/messages/jobLists");
    const original = jobLists.discoverTitle;
    const send = vi.fn();
    vi.stubGlobal("fetch", send);
    try {
      Reflect.set(jobLists, "discoverTitle", "unexpected");
      await expect(cancelBooking("job", { applicationId: null, reason: "changed" }, "owner"))
        .rejects.toThrow("MESSAGE_UNAVAILABLE");
      await expect(createMediaUploadTicket({
        kind: "image", contentType: "image/png", fileSizeBytes: 12, checksumSha256: "a".repeat(64),
        originalFileName: "photo.png", purpose: "job", jobId: "job"
      }, "owner")).rejects.toThrow("MESSAGE_UNAVAILABLE");
      expect(send).not.toHaveBeenCalled();
    } finally {
      Reflect.set(jobLists, "discoverTitle", original);
      vi.unstubAllGlobals();
    }
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("TC-PPL-010-A reuses the block key after a dropped response and rejects an unconfirmed status", async () => {
    const send = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(jsonResponse({}))
      .mockResolvedValueOnce(jsonResponse({ status: "blocked" }));
    vi.stubGlobal("fetch", send);
    await expect(blockMember("IH-12345", "token")).rejects.toThrow();
    await expect(blockMember("IH-12345", "token")).rejects.toThrow();
    await expect(blockMember("IH-12345", "renewed")).resolves.toEqual({ status: "blocked" });
    const headers = send.mock.calls.map(([, options]) => new Headers(options.headers));
    const keys = headers.map(h => h.get("Idempotency-Key"));
    expect(keys[0]).toMatch(/^\d{10}\.[a-f0-9-]{36}$/);
    expect(new Set(keys).size).toBe(1);
    expect(headers[2].get("Authorization")).toBe("Bearer renewed");
  });

  it("TC-SUP-002-A safely retries a report with no receipt or account leaks", async () => {
    const receipt = { status: "in_review", id: "73f45ed9-7021-493e-8c49-7e6fb90e9a55", createdAt: "2026-12-17T09:00:00Z" };
    const input = { subjectType: "job" as const, subjectId: "job-id", reason: "threat" as const };
    const send = vi.fn().mockRejectedValueOnce(new Error("timeout"))
      .mockResolvedValueOnce(jsonResponse({ ...receipt, reporterId: "private" }, 201))
      .mockResolvedValueOnce(jsonResponse(receipt, 201));
    vi.stubGlobal("fetch", send);
    await expect(reportSafetyConcern(input, hostedHandle)).rejects.toThrow();
    expect(send).not.toHaveBeenCalled();
    await expect(reportSafetyConcern(input, "token")).rejects.toThrow();
    await expect(reportSafetyConcern(input, "token")).rejects.toThrow("We couldn’t confirm your report. Try again.");
    await expect(reportSafetyConcern(input, "token")).resolves.toEqual(receipt);
    const keys = send.mock.calls.map(([, options]) => new Headers(options.headers).get("Idempotency-Key"));
    expect(keys[0]).toBeTruthy();
    expect(keys).toEqual([keys[0], keys[0], keys[0]]);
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
    await expect(createJob(draft, "restricted-token")).rejects.toMatchObject({ statusCode: status });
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
    await expect(createJob(draft, "member")).resolves.toEqual(posted);
    const keys = send.mock.calls.map(([, options]) => options.headers.get("Idempotency-Key"));
    expect(keys[0]).toBeTruthy();
    expect(keys[1]).toBe(keys[0]);
  });

  it("retries the same shortlist command after a lost reply and uses a new key for removal", async () => {
    const request = vi.fn().mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce(jsonResponse({ status: "shortlisted" }, 201))
      .mockResolvedValueOnce(jsonResponse({ status: "applied" }, 201));
    vi.stubGlobal("fetch", request);
    const update = (add: boolean) => setJobApplicationShortlisted("application", add, hostedHandle);
    await expect(update(true)).rejects.toThrow();
    await expect(update(true)).resolves.toEqual({ status: "shortlisted" });
    await expect(update(false)).resolves.toEqual({ status: "applied" });
    const paths = ["shortlist", "shortlist", "unshortlist"];
    const keys = request.mock.calls.map(([path, options], index) => {
      expect(path).toBe(`/api/member/jobs/applications/application/${paths[index]}`);
      expect(options.method).toBe("POST");
      return options.headers.get("Idempotency-Key");
    });
    expect(keys[0]).toBeTruthy();
    expect(keys[1]).toBe(keys[0]);
    expect(keys[2]).toBeTruthy();
    expect(keys[2]).not.toBe(keys[0]);
  });

  it("binds a retry to the same accepted application, keeping a replacement assignment distinct", async () => {
    const request = vi.fn().mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce(jsonResponse({ status: "posted" }))
      .mockResolvedValueOnce(jsonResponse({ status: "posted" }));
    vi.stubGlobal("fetch", request);
    const revoke = (applicationId: string) => revokeJobAssignment("job", { applicationId }, hostedHandle);
    await expect(revoke("original")).rejects.toThrow();
    await revoke("original");
    await revoke("replacement");
    const keys = request.mock.calls.map(([path, options], index) => {
      expect(path).toBe("/api/member/jobs/job/booking/revoke-assignment");
      expect(options.method).toBe("POST");
      expect(JSON.parse(options.body)).toEqual({ applicationId: index < 2 ? "original" : "replacement" });
      return options.headers.get("Idempotency-Key");
    });
    expect(keys[0]).toBeTruthy();
    expect(keys[1]).toBe(keys[0]);
    expect(keys[2]).toBeTruthy();
    expect(keys[2]).not.toBe(keys[0]);
  });

  it("cancels only the reviewed assignment, including a null assignment for an open posting", async () => {
    const request = vi.fn().mockResolvedValueOnce(jsonResponse({ status: "cancelled" }))
      .mockResolvedValueOnce(jsonResponse({ message: "Booking changed" }, 409))
      .mockResolvedValueOnce(jsonResponse({ status: "cancelled" }));
    vi.stubGlobal("fetch", request);
    const cancel = (applicationId: string | null) => cancelBooking("job", { applicationId, reason: "Plans changed" }, hostedHandle);
    await cancel(null);
    await expect(cancel("original")).rejects.toMatchObject({ statusCode: 409 });
    await cancel("replacement");
    const keys = request.mock.calls.map(([path, options], index) => {
      expect(path).toBe("/api/member/jobs/job/booking/cancel");
      expect(options.method).toBe("POST");
      expect(JSON.parse(options.body)).toEqual({
        applicationId: [null, "original", "replacement"][index], reason: "Plans changed"
      });
      return options.headers.get("Idempotency-Key");
    });
    expect(keys.every(Boolean)).toBe(true);
    expect(new Set(keys).size).toBe(3);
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

  it("retries each contact action with its own key through the member proxy", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const commands = [
      ["request-access", () => requestConsentAccess({
        ownerUserId: "owner", connectionId: "connection", requestedFields: ["email"], purpose: "Plan visit"
      }, hostedHandle)],
      ["request/grant", () => grantConsent("request", { grantedFields: ["email"], purpose: "Plan visit" }, hostedHandle)],
      ["request/decline", () => resolveConsentRequest("request", "decline", hostedHandle)],
      ["request/withdraw", () => resolveConsentRequest("request", "withdraw", hostedHandle)],
      ["grant/revoke", () => revokeConsent("grant", { reason: "Visit finished" }, hostedHandle)]
    ] as const;
    const keys = new Set<string>();
    for (const [path, send] of commands) {
      fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"))
        .mockResolvedValueOnce(jsonResponse({ id: "current", resolvedAt: "2026-12-16T12:00:00Z" }));
      await expect(send()).rejects.toThrow("Failed to fetch");
      await expect(send()).resolves.toMatchObject({ id: "current" });
      const [first, retry] = fetchMock.mock.calls.slice(-2);
      const key = first[1].headers.get("Idempotency-Key");
      expect(key).toMatch(/^\d{10}\.[a-f0-9-]{36}$/);
      keys.add(key);
      expect(retry[0]).toBe(`/api/member/consent/${path}`);
      expect(retry[1].method).toBe("POST");
      expect(retry[1].headers.get("Idempotency-Key")).toBe(key);
      expect(retry[1].headers.has("Authorization")).toBe(false);
      expect(retry[1].body).toBe(first[1].body);
    }
    expect(keys.size).toBe(commands.length);
  });

  it("surfaces a final contact decision conflict instead of retrying automatically", async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(jsonResponse({ message: "Request already resolved." }, 409));
    vi.stubGlobal("fetch", fetchMock);
    await expect(resolveConsentRequest("old", "decline", "token")).rejects.toMatchObject({ statusCode: 409 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("sends bearer authentication and keyset pagination for jobs", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({
      items: [],
      partial: true,
      limit: 25,
      nextCursor: null
    }));
    vi.stubGlobal("fetch", fetchMock);

    const page = await listJobInventory("discover", "access-token", { sort: "newest", q: " pipe repair ", area: "Pune" }, "time/id");
    expect(page.partial).toBe(true);

    const [url, options] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("http://localhost:4000/api/jobs/discover?sort=newest&q=pipe+repair&area=Pune&cursor=time%2Fid");
    expect(new Headers(options.headers).get("Authorization")).toBe("Bearer access-token");
  });

  it("constructs notification filters and cursor requests", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({
      items: [],
      limit: 50,
      nextCursor: null,
      unreadCount: 3
    }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await listNotifications({ unreadOnly: true, limit: 50, cursor: "next page" }, "token");

    expect(result.unreadCount).toBe(3);
    expect(fetchMock.mock.calls[0][0]).toBe(
      "http://localhost:4000/api/notifications?unreadOnly=true&limit=50&cursor=next+page"
    );
  });

  it("reads the first page of consent requests", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse({
      items: [{ id: "request-1" }],
      limit: 50,
      nextCursor: "next"
    })));

    await expect(listConsentRequests("token")).resolves.toEqual([{ id: "request-1" }]);
  });

  it("TC-INT-004-A keeps the validation status without forwarding rejected values", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse({
      message: ["Username is required", "Password rejected for private@example.test"]
    }, 400)));

    await expect(login({ username: "", password: "" })).rejects.toMatchObject({
      name: "ApiRequestError",
      statusCode: 400,
      message: "Request failed with 400"
    } satisfies Partial<ApiRequestError>);
  });

  it("TC-REL-004-A reconciles a lost verification response with an uncached read", async () => {
    const details = { documentType: "government_id", documentMediaIds: ["owned"] };
    const pending = { ...details, id: "submitted", status: "pending", bookingEligible: false, createdAt: "2026-06-15 11:59:59.920112+00" };
    const send = vi.fn()
      .mockRejectedValueOnce(new TypeError("network failed at private URL"))
      .mockResolvedValueOnce(jsonResponse(pending));
    vi.stubGlobal("fetch", send);
    const error = await submitVerification(details, "token").catch((failure) => failure);
    expect(mustRecheckMutation(error)).toBe(true);
    expect(formatUiError(error, "Check verification.")).toBe("Check verification.");
    await expect(getMyVerification("token")).resolves.toEqual(pending);
    expect(send.mock.calls.map(([, options]) => options.method ?? "GET")).toEqual(["POST", "GET"]);
    expect(send.mock.calls[1][1].cache).toBe("no-store");
  });

  it("TC-REL-004-A refuses uncertain deletion and verification receipts", async () => {
    const send = vi.fn().mockResolvedValueOnce(jsonResponse({ accepted: false }))
      .mockResolvedValueOnce(jsonResponse({ id: "other", status: "pending", bookingEligible: false, documentType: "government_id", documentMediaIds: ["other"], createdAt: "2026-06-15T12:00:00Z" }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(jsonResponse(null));
    vi.stubGlobal("fetch", send);
    await expect(requestAccountDeletion("DELETE", "token")).rejects.toThrow();
    await expect(submitVerification({ documentType: "government_id", documentMediaIds: ["owned"] }, "token")).rejects.toThrow();
    await expect(getMyVerification("token")).rejects.toThrow();
    await expect(getMyVerification("token")).resolves.toBeNull();
    expect(send).toHaveBeenCalledTimes(4);
  });

  it("VER-003 rejects incomplete decisions before preparing a resubmission", async () => {
    const prior = { id: "previous", status: "rejected", bookingEligible: false, documentType: "government_id", documentMediaIds: ["old"] };
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(jsonResponse(prior))
      .mockResolvedValueOnce(jsonResponse({ ...prior, createdAt: "invalid" }))
      .mockResolvedValueOnce(jsonResponse({ ...prior, createdAt: "2026-06-15T12:00:00Z", documentType: "" })));
    for (let read = 0; read < 3; read++) await expect(getMyVerification("token")).rejects.toThrow();
  });

  it("serializes policy acceptance during registration", async () => {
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
      acceptanceSource: "web"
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
        acceptanceSource: "web"
      })
    });
  });

  it.each(["REST", "media HTTP", "media gRPC"])("TC-SES-007-A ignores %s expiry after member credential rotation", async transport => {
    const expire = vi.fn();
    const cookie = { cookie: "illamhelp_access_token=first" };
    vi.stubGlobal("window", {});
    vi.stubGlobal("document", cookie);
    const unsubscribe = subscribeMemberExpiry(expire);
    const request = (token: string) => transport === "REST" ? listConnections(token) : listMyMediaPage(token);
    vi.stubGlobal("fetch", vi.fn(async () => {
      cookie.cookie = "illamhelp_access_token=rotated";
      return transport === "media gRPC" ? rpcResponse([], "16") : jsonResponse({}, 401);
    }));
    try {
      await expect(request("first")).rejects.toMatchObject({ statusCode: 401 });
      expect(expire).not.toHaveBeenCalled();
      await expect(request("rotated")).rejects.toMatchObject({ statusCode: 401 });
      expect(expire).toHaveBeenCalledExactlyOnceWith();
    } finally {
      unsubscribe();
    }
  });

  it.each(["REST", "media gRPC"])("TC-SES-005-B binds %s to the caller even when a sibling tab has switched", async transport => {
    vi.stubGlobal("document", { cookie: WEB_SESSION_MARKER + "=" + "b".repeat(43) });
    const send = vi.fn().mockResolvedValue(jsonResponse({}, 401));
    vi.stubGlobal("fetch", send);
    const request = transport === "REST" ? listConnections(hostedHandle) : listMyMediaPage(hostedHandle);
    await expect(request).rejects.toMatchObject({ statusCode: 401 });
    const [url, init] = send.mock.calls[0];
    const headers = new Headers(init.headers);
    expect(url).toMatch(/^\/api\/member\//);
    expect(url).not.toContain("a".repeat(43));
    expect(headers.has("Authorization")).toBe(false);
    expect(headers.get("X-IllamHelp-Confirmed-Login")).toBe("a".repeat(43));
    expect(init.cache).toBe("no-store");
  });

  it.each(["REST", "media gRPC"])("TC-SES-007-A ignores %s expiry after hosted login in another tab", async transport => {
    const expire = vi.fn();
    const cookie = { cookie: WEB_SESSION_MARKER + "=" + "a".repeat(43) };
    vi.stubGlobal("window", {});
    vi.stubGlobal("document", cookie);
    const unsubscribe = subscribeMemberExpiry(expire);
    const denied = vi.fn(async () => {
      cookie.cookie = WEB_SESSION_MARKER + "=" + "b".repeat(43);
      return transport === "REST" ? jsonResponse({}, 401) : rpcResponse([], "16");
    });
    vi.stubGlobal("fetch", denied);
    try {
      const request = transport === "REST" ? listConnections(hostedHandle) : listMyMediaPage(hostedHandle);
      await expect(request).rejects.toMatchObject({ statusCode: 401 });
      expect(denied).toHaveBeenCalledTimes(1);
      expect(expire).not.toHaveBeenCalled();
    } finally {
      unsubscribe();
    }
  });

  it.each([200, 401, 503])("TC-SES-007-A checks hosted credentials after an in-place refresh and expires only on confirmed 401 (got %i)", async status => {
    const expire = vi.fn();
    vi.stubGlobal("window", {});
    vi.stubGlobal("document", { cookie: WEB_SESSION_MARKER + "=" + "a".repeat(43) });
    const unsubscribe = subscribeMemberExpiry(expire);
    const request = vi.fn()
      .mockResolvedValueOnce(rpcResponse([], "16"))
      .mockResolvedValueOnce(jsonResponse({}, status));
    vi.stubGlobal("fetch", request);
    try {
      await expect(listMyMediaPage(hostedHandle)).rejects.toMatchObject({ statusCode: 401 });
      expect(request).toHaveBeenLastCalledWith("/api/member/auth/me", { cache: "no-store", headers: { "X-IllamHelp-Confirmed-Login": "a".repeat(43) } });
      await new Promise(resolve => setTimeout(resolve, 0));
      expect(expire).toHaveBeenCalledTimes(status === 401 ? 1 : 0);
    } finally {
      unsubscribe();
    }
  });

  it.each(["hosted", "direct"])("TC-SES-007-A ignores delayed hosted confirmation after a new %s login", async login => {
    const expire = vi.fn();
    const cookie = { cookie: WEB_SESSION_MARKER + "=" + "a".repeat(43) };
    vi.stubGlobal("window", {});
    vi.stubGlobal("document", cookie);
    const unsubscribe = subscribeMemberExpiry(expire);
    let confirm!: (response: Response) => void;
    const confirmation = new Promise<Response>(resolve => { confirm = resolve; });
    const fetchMock = vi.fn((url: string) => url === "/api/member/auth/me" ? confirmation : Promise.resolve(jsonResponse({}, 401)));
    vi.stubGlobal("fetch", fetchMock);
    try {
      await expect(listConnections(hostedHandle)).rejects.toMatchObject({ statusCode: 401 });
      await expect(listMyMediaPage(hostedHandle)).rejects.toMatchObject({ statusCode: 401 });
      expect(fetchMock.mock.calls.filter(([url]) => url === "/api/member/auth/me")).toHaveLength(1);
      cookie.cookie = login === "direct" ? "illamhelp_access_token=another" : WEB_SESSION_MARKER + "=" + "b".repeat(43);
      confirm(jsonResponse({}, 401));
      await new Promise(resolve => setTimeout(resolve, 0));
      expect(expire).not.toHaveBeenCalled();
    } finally {
      unsubscribe();
    }
  });

  it("encodes IDs and cursor parameters for profile and consent pages", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ userId: "member/name" }))
      .mockResolvedValueOnce(jsonResponse({ items: [], limit: 50, nextCursor: null }));
    vi.stubGlobal("fetch", fetchMock);

    await getProfileByUserId("member/name", "token");
    await listConsentRequestsPage("token", "request/id");

    expect(fetchMock.mock.calls[0][0]).toBe("http://localhost:4000/api/profiles/member%2Fname");
    expect(fetchMock.mock.calls[1][0]).toBe(
      "http://localhost:4000/api/consent/requests?cursor=request%2Fid"
    );
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("builds search requests and profile patches from trimmed customer input", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ items: directoryCards, limit: 20, nextCursor: null }))
      .mockResolvedValueOnce(jsonResponse({ userId: "me" }))
      .mockResolvedValueOnce(jsonResponse([]));
    vi.stubGlobal("fetch", fetchMock);

    const matches = await searchPeople("workers", { q: "  plumbing  ", area: "Pune" }, "token");
    expect(matches.items).toEqual(directoryCards);
    await updateMyProfile({ editToken: "edit", city: "Kochi", serviceCategories: ["cleaner"] }, "token");
    await searchPeople("members", { q: "Anita" }, "token");

    expect(fetchMock.mock.calls[0][0]).toBe(
      "http://localhost:4000/api/people/workers?q=plumbing&area=Pune"
    );
    expect(fetchMock.mock.calls[1][1]).toMatchObject({
      method: "PATCH",
      body: JSON.stringify({ editToken: "edit", city: "Kochi", serviceCategories: ["cleaner"] })
    });
    expect(fetchMock.mock.calls[2][0]).toBe("http://localhost:4000/api/people/members?q=Anita");
  });

  it("keeps contact values out of preview URLs and carries proof only on the explicit save", async () => {
    const preview = { editToken: "edit", sharingToken: "reviewed", nextCursor: null, items: [] };
    const request = vi.fn().mockResolvedValueOnce(jsonResponse(preview))
      .mockResolvedValueOnce(jsonResponse({ message: "Reload", code: "PROFILE_CHANGED" }, 409));
    vi.stubGlobal("fetch", request);
    await expect(getProfileSharingImpact(["email", "alternatePhone"], hostedHandle, "next/id"))
      .resolves.toEqual(preview);
    expect(request.mock.calls[0][0]).toBe("/api/member/profiles/me/sharing-impact?fields=email%2CalternatePhone&cursor=next%2Fid");
    expect(request.mock.calls[0][1]).toMatchObject({ cache: "no-store" });
    await expect(updateMyProfile({
      editToken: "edit", sharingToken: "reviewed", email: "work@example.test", clearFields: ["alternatePhone"]
    }, hostedHandle)).rejects.toMatchObject({ statusCode: 409, code: "PROFILE_CHANGED" });
    expect(request).toHaveBeenCalledTimes(2);
    expect(JSON.parse(request.mock.calls[1][1].body)).toEqual({
      editToken: "edit", sharingToken: "reviewed", email: "work@example.test", clearFields: ["alternatePhone"]
    });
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

  it("serializes consent, media, and notification mutations", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ allowed: true }))
      .mockResolvedValueOnce(jsonResponse({ id: "request-1" }))
      .mockResolvedValueOnce(rpcTicket())
      .mockResolvedValueOnce(rpcAsset("approved", "image", "profile"))
      .mockResolvedValueOnce(jsonResponse({ updated: 3 }));
    vi.stubGlobal("fetch", fetchMock);

    await canViewConsent({ ownerUserId: "owner", field: "email" }, "token");
    await requestConsentAccess({
      ownerUserId: "owner",
      connectionId: "connection",
      requestedFields: ["email"],
      purpose: "Coordinate service"
    }, "token");
    await createMediaUploadTicket({
      kind: "image",
      contentType: "image/png",
      fileSizeBytes: 456,
      checksumSha256: "checksum",
      originalFileName: "proof.png",
      purpose: "profile"
    }, "token");
    await completeMediaUpload("media-1", { etag: "etag" }, "token");
    await markAllNotificationsRead("token");

    expect(fetchMock.mock.calls[0][1]).toMatchObject({
      method: "POST",
      body: JSON.stringify({ ownerUserId: "owner", field: "email" })
    });
    expect(fetchMock.mock.calls[0][1].headers.has("Idempotency-Key")).toBe(false);
    expect(fetchMock.mock.calls[1][0]).toBe("http://localhost:4000/api/consent/request-access");
    expect(fetchMock.mock.calls[1][1].headers.has("Idempotency-Key")).toBe(true);
    expect(fetchMock.mock.calls[2][1]).toMatchObject({ method: "POST" });
    expect(fetchMock.mock.calls[3][0]).toBe("http://localhost:9091/media.MediaService/CompleteUpload");
    expect(fetchMock.mock.calls[4][1]).toMatchObject({ method: "PATCH" });
  });

  it("does not push analytics events without web analytics configuration", async () => {
    const dataLayer: unknown[] = [];
    vi.stubGlobal("window", {
      localStorage: {
        getItem: () => JSON.stringify({ analytics: "granted", ads: "denied", updatedAt: "2026-07-01T00:00:00Z" }),
        setItem: vi.fn()
      },
      dataLayer
    });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(rpcAsset("approved", "video", "job")));

    await completeMediaUpload("media-1", { etag: "etag" }, "token");

    expect(dataLayer).toEqual([]);
  });

  it("formats missing and invalid dates defensively", () => {
    expect(formatDate(null)).toBe("-");
    expect(formatDate("not-a-date")).toBe("not-a-date");
  });
});
