import { rpcPage } from "../../packages/media-client/test/fixture";
import { afterEach, expect, it, vi } from "vitest";

vi.mock("react-native", () => ({ Platform: { OS: "android" } }));
vi.mock("expo-crypto", () => ({ randomUUID: () => crypto.randomUUID() }));

import { needsPageRestart, revokeRemainingMs } from "@illamhelp/shared-types";
import { blockMember, cancelBooking, getJob, listJobApplications, listJobInventory, listPublicApprovedMediaPage, listSafetyReports, reportSafety, resolveConsentRequest, revokeJobAssignment, setApplicantShortlisted } from "./api";

afterEach(() => vi.unstubAllGlobals());

it("TC-HLP-004-A keeps Android receipt paging private and distinguishes expiry from revoked access", async () => {
  const item = { id: crypto.randomUUID(), status: "closed", createdAt: new Date().toISOString() };
  const send = vi.fn()
    .mockResolvedValueOnce(Response.json({ code: "PAGE_RESTART_REQUIRED" }, { status: 400 }))
    .mockResolvedValueOnce(Response.json({ message: "internal text" }, { status: 401 }))
    .mockResolvedValueOnce(Response.json({ items: [{ ...item, status: "internal text" }], nextCursor: null }))
    .mockResolvedValueOnce(Response.json({ items: [item], nextCursor: null }));
  vi.stubGlobal("fetch", send);
  await expect(listSafetyReports("actor", "expired").catch(needsPageRestart)).resolves.toBe(true);
  await expect(listSafetyReports("actor")).rejects.toMatchObject({ status: 401 });
  await expect(listSafetyReports("actor")).rejects.toThrow("We couldn’t load your reports. Try again.");
  await expect(listSafetyReports("actor")).resolves.toEqual({ items: [item], nextCursor: null });
  expect(send).toHaveBeenCalledTimes(4);
  for (const [url, options] of send.mock.calls) {
    expect(url).toBe("http://10.0.2.2:4000/api/safety/reports");
    expect(options.method).toBe("GET");
    expect(options.headers.get("Authorization")).toBe("Bearer actor");
  }
  expect(send.mock.calls[0][1].headers.get("X-Report-Cursor")).toBe("expired");
  expect(send.mock.calls[1][1].headers.has("X-Report-Cursor")).toBe(false);
});

it("TC-SUP-002-A retries the same Android report after a lost response and throttling, independently of blocking", async () => {
  const request = { subjectType: "member", subjectId: "neighbour_11", reason: "threat", details: "  Synthetic note. " } as const;
  const receipt = { id: crypto.randomUUID(), status: "escalated", createdAt: new Date().toISOString() };
  const send = vi.fn()
    .mockRejectedValueOnce(new Error("private transport error"))
    .mockResolvedValueOnce(Response.json({ status: "blocked" }))
    .mockResolvedValueOnce(Response.json({ message: "private" }, { status: 429 }))
    .mockResolvedValueOnce(Response.json(receipt, { status: 201 }));
  vi.stubGlobal("fetch", send);
  await expect(reportSafety(request, "actor")).rejects.toThrow("confirm the response");
  await expect(blockMember(request.subjectId, "actor")).resolves.toEqual({ status: "blocked" });
  await expect(reportSafety(request, "actor")).rejects.toMatchObject({ status: 429 });
  await expect(reportSafety({ ...request, details: request.details.trim() }, "renewed")).resolves.toEqual(receipt);
  expect(send).toHaveBeenCalledTimes(4);
  const [[url, first], [blockUrl, block], [retryUrl, retry], [lastUrl, last]] = send.mock.calls;
  expect(url).toBe("http://10.0.2.2:4000/api/safety/reports");
  expect(retryUrl).toBe(url);
  expect(lastUrl).toBe(url);
  expect(JSON.parse(first.body)).toEqual({ ...request, details: "Synthetic note." });
  expect(retry.body).toBe(first.body);
  expect(last.body).toBe(first.body);
  const key = first.headers.get("Idempotency-Key");
  expect(key).toBeTruthy();
  expect(retry.headers.get("Idempotency-Key")).toBe(key);
  expect(last.headers.get("Idempotency-Key")).toBe(key);
  expect(last.headers.get("Authorization")).toBe("Bearer renewed");
  expect(blockUrl).toBe("http://10.0.2.2:4000/api/people/block");
  expect(JSON.parse(block.body)).toEqual({ targetUserId: request.subjectId });
  expect(block.headers.get("Idempotency-Key")).toBeTruthy();
  expect(block.headers.get("Idempotency-Key")).not.toBe(key);
});

it.each([null, "9dce24d7-66e8-4ba5-99c3-f96c623b8b45"])(
  "keeps Android cancellation bound to the reviewed application (%s) on a stale confirmation",
  async applicationId => {
    const replacement = { id: "job", status: "accepted", acceptedApplicationId: "replacement" };
    const send = vi.fn()
      .mockResolvedValueOnce(Response.json({ message: "Assignment changed." }, { status: 409 }))
      .mockResolvedValueOnce(Response.json(replacement));
    vi.stubGlobal("fetch", send);
    await expect(cancelBooking("job", { applicationId }, "owner")).rejects.toMatchObject({ status: 409 });
    await expect(getJob("job", "owner")).resolves.toEqual(replacement);
    expect(send).toHaveBeenCalledTimes(2);
    const [url, request] = send.mock.calls[0];
    expect(url).toBe("http://10.0.2.2:4000/api/jobs/job/booking/cancel");
    expect(request.method).toBe("POST");
    expect(JSON.parse(request.body)).toEqual({ applicationId });
    expect(request.headers.get("Idempotency-Key")).toBeTruthy();
  }
);

it("uses the server deadline and only revokes the assignment confirmed on Android", async () => {
  const first = {
    id: "job", acceptedApplicationId: "assignment", status: "accepted",
    serverNow: "2026-12-16T15:04:58Z", assignmentRevokeUntil: "2026-12-16T15:05:00Z"
  };
  const send = vi.fn().mockResolvedValueOnce(Response.json(first))
    .mockResolvedValueOnce(Response.json({ code: "ASSIGNMENT_REVOKE_EXPIRED" }, { status: 409 }))
    .mockResolvedValueOnce(Response.json({ ...first, serverNow: first.assignmentRevokeUntil }));
  vi.stubGlobal("fetch", send);
  const job = await getJob("job", "owner");
  expect(revokeRemainingMs(job, 250)).toBe(1_750);
  expect(revokeRemainingMs(job, 2_000)).toBe(0);
  await expect(revokeJobAssignment(job.id, { applicationId: job.acceptedApplicationId! }, "owner"))
    .rejects.toMatchObject({ status: 409, code: "ASSIGNMENT_REVOKE_EXPIRED" });
  const [url, request] = send.mock.calls[1];
  expect(url).toBe("http://10.0.2.2:4000/api/jobs/job/booking/revoke-assignment");
  expect(JSON.parse(request.body)).toEqual({ applicationId: "assignment" });
  expect(request.headers.get("Idempotency-Key")).toBeTruthy();
  expect(revokeRemainingMs(await getJob("job", "owner"))).toBe(0);
});

it.each([["decline", "rejected"], ["withdraw", "cancelled"]] as const)(
  "keeps a %s conflict distinct from a confirmed contact decision on Android", async (decision, status) => {
    const final = { id: "pending", status, resolvedAt: "2026-12-16T12:00:00Z" };
    const send = vi.fn()
      .mockResolvedValueOnce(Response.json({ message: "Already resolved." }, { status: 409 }))
      .mockResolvedValueOnce(Response.json(final));
    vi.stubGlobal("fetch", send);
    await expect(resolveConsentRequest("stale", decision, "token")).rejects.toMatchObject({ status: 409 });
    await expect(resolveConsentRequest("pending", decision, "token")).resolves.toEqual(final);
    const [[, previous], [url, current]] = send.mock.calls;
    expect(url).toBe(`http://10.0.2.2:4000/api/consent/pending/${decision}`);
    expect(current).toMatchObject({ method: "POST", body: "{}" });
    expect(current.headers.get("Authorization")).toBe("Bearer token");
    expect(current.headers.get("Idempotency-Key")).toBeTruthy();
    expect(current.headers.get("Idempotency-Key")).not.toBe(previous.headers.get("Idempotency-Key"));
  }
);

it("routes Android API and media requests to the emulator host", async () => {
  const fetchMock = vi.fn()
    .mockResolvedValueOnce(Response.json({ items: [], limit: 50, nextCursor: null }))
    .mockResolvedValueOnce(rpcPage(50));
  vi.stubGlobal("fetch", fetchMock);

  await listJobInventory("discover", "token");
  await listPublicApprovedMediaPage("member", "token");

  expect(fetchMock.mock.calls[0][0]).toBe("http://10.0.2.2:4000/api/jobs/discover");
  expect(fetchMock.mock.calls[1][0]).toBe("http://10.0.2.2:9091/media.MediaService/ListProfileMedia");
});

it("sends one authenticated request per requested page and keeps the actor's total", async () => {
  const first = { items: [{ id: "worker" }], total: 101, limit: 20, nextCursor: "a/b+=?" };
  const last = { items: [{ id: "oldest" }], total: 101, limit: 20, nextCursor: null };
  const send = vi.fn().mockResolvedValueOnce(Response.json(first)).mockResolvedValueOnce(Response.json(last));
  vi.stubGlobal("fetch", send);
  const page = await listJobApplications("job", "poster");
  expect(page).toEqual(first);
  expect(send).toHaveBeenCalledTimes(1);
  expect(await listJobApplications("job", "poster", page.nextCursor!)).toEqual(last);
  expect(send.mock.calls.map(([url]) => url)).toEqual([
    "http://10.0.2.2:4000/api/jobs/job/applications",
    "http://10.0.2.2:4000/api/jobs/job/applications?cursor=a%2Fb%2B%3D%3F"
  ]);
  for (const [, options] of send.mock.calls) {
    expect(options.headers.get("Authorization")).toBe("Bearer poster");
  }
});

it("reports an expired continuation separately from an interrupted request", async () => {
  const send = vi.fn().mockResolvedValueOnce(Response.json({ code: "PAGE_RESTART_REQUIRED" }, { status: 400 }));
  vi.stubGlobal("fetch", send);
  const restart = await listJobApplications("job", "poster", "expired").catch(needsPageRestart);
  expect(restart).toBe(true);
  expect(send).toHaveBeenCalledTimes(1);
});

it("keeps the Android shortlist filter on continuation and refreshes from page one after a conflict", async () => {
  const first = { items: [{ id: "a", status: "shortlisted" }], total: 2, limit: 1, nextCursor: "next/a" };
  const last = { ...first, items: [{ id: "b", status: "shortlisted" }], nextCursor: null };
  const send = vi.fn()
    .mockResolvedValueOnce(Response.json(first)).mockResolvedValueOnce(Response.json(last))
    .mockResolvedValueOnce(Response.json({ message: "Changed." }, { status: 409 }))
    .mockResolvedValueOnce(Response.json({ ...last, total: 1 }));
  vi.stubGlobal("fetch", send);
  const load = (cursor?: string) => listJobApplications("job", "owner", cursor, undefined, true);
  const page = await load();
  await expect(load(page.nextCursor!)).resolves.toEqual(last);
  await expect(setApplicantShortlisted("a", false, "owner")).rejects.toMatchObject({ status: 409 });
  await expect(load()).resolves.toMatchObject({ total: 1 });
  const url = "http://10.0.2.2:4000/api/jobs/job/applications?shortlistedOnly=true";
  expect(send.mock.calls.map(([path]) => path)).toEqual([
    url, url + "&cursor=next%2Fa", "http://10.0.2.2:4000/api/jobs/applications/a/unshortlist", url
  ]);
  expect(send.mock.calls[2][1].headers.get("Idempotency-Key")).toBeTruthy();
  for (const [, options] of send.mock.calls) expect(options.headers.get("Authorization")).toBe("Bearer owner");
});

it("cancels the pending page when the owner leaves the job", async () => {
  const controller = new AbortController();
  vi.stubGlobal("fetch", (_url: string, { signal }: { signal: AbortSignal }) =>
    new Promise((_resolve, reject) => signal.addEventListener("abort", () => reject(new Error("cancelled"))))
  );
  const page = listJobApplications("job", "poster", "next", controller.signal);
  controller.abort();
  await expect(page).rejects.toThrow("cancelled");
});
