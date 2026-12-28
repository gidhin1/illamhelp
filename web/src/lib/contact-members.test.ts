// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { jobDetails } from "@illamhelp/shared-types/messages/jobDetails";
import { formatShareEnd } from "@illamhelp/shared-types";
import {
  contactAccessChanged, memberContact, profileSummary, useApplicantPreview, useContactMembers, watchContactVisibility
} from "./contact-members";
import { ApiRequestError, type ConsentGrantRecord } from "./api";

const member = (id: number) => ({
  id: String(id), status: "accepted", displayName: "Sam", userAId: "me", userBId: `member-${id}`, locationLabel: "Pune"
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("pages accepted connections alone and reaches the older member without profile reads", async () => {
  const request = vi.fn().mockImplementation(async (path: string) => {
    const cursor = Number(new URL(path).searchParams.get("cursor") ?? 0);
    return Response.json({
      items: Array.from({ length: 20 }, (_, i) => member(cursor + i)),
      nextCursor: cursor < 100 ? String(cursor + 20) : null
    });
  });
  vi.stubGlobal("fetch", request);
  const { result } = renderHook(() => useContactMembers("token", "me"));
  await waitFor(() => expect(result.current.page.loaded).toBe(true));
  for (let page = 0; page < 5; page++) await act(() => result.current.pager.load(true));
  expect(result.current.people[101]).toMatchObject({ memberId: "member-101", label: "Sam · member-101 · Pune" });
  expect(result.current.page.nextCursor).toBeNull();
  expect(request).toHaveBeenCalledTimes(6);
  for (const [path] of request.mock.calls) expect(new URL(path).pathname).toBe("/api/people/accepted");
});

it("keeps eligible choices on a page failure and retries without duplicates", async () => {
  const request = vi.fn()
    .mockResolvedValueOnce(Response.json({ items: [member(1), { ...member(2), status: "blocked" }], nextCursor: "b" }))
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce(Response.json({ items: [member(1), { ...member(3), userAId: "peer", userBId: "me" }], nextCursor: null }));
  vi.stubGlobal("fetch", request);
  const { result } = renderHook(() => useContactMembers("token", "me"));
  await waitFor(() => expect(result.current.page.loaded).toBe(true));
  await act(() => result.current.pager.load(true));
  expect(result.current.page.error).toBeTruthy();
  expect(result.current.people.map(p => p.memberId)).toEqual(["member-1"]);
  await act(() => result.current.pager.load(true));
  expect(result.current.people.map(p => p.memberId)).toEqual(["member-1", "peer"]);
});

it("resets stale sharing decisions without discarding retries for a transient failure", () => {
  for (const status of [403, 404, 409]) expect(contactAccessChanged(new ApiRequestError("Changed", status))).toBe(true);
  for (const status of [400, 429, 503]) expect(contactAccessChanged(new ApiRequestError("Retry", status))).toBe(false);
  expect(contactAccessChanged(new Error("offline"))).toBe(false);
});

it("TC-REP-001-A keeps contact permissions separate and hides unearned ratings", () => {
  const profile = {
    contact: { email: "private", emailMasked: "masked", phone: "main", phoneMasked: null, alternatePhone: "other", fullAddress: "home" },
    visibility: { email: false, phone: false, alternatePhone: true, fullAddress: false },
    ratingCount: 0, ratingAverage: 5
  };
  expect(memberContact(profile)).toEqual({ email: "masked", phone: "Not shared", alternatePhone: "other", address: "Not shared", rating: "No rating yet" });
  profile.visibility = { email: true, phone: true, alternatePhone: false, fullAddress: true };
  const unsupportedScore = { ...profile, ratingCount: 2 };
  expect(memberContact(unsupportedScore)).toEqual({
    email: "private", phone: "main", alternatePhone: false, address: "home", rating: "No rating yet"
  });
});

const summary = { userId: "worker", displayName: "Sam", city: "Pune", area: null, serviceCategories: ["Repairs"] };
const applicant = {
  ...summary,
  editToken: "private",
  contact: { phone: "shared", phoneMasked: "masked", fullAddress: "private" },
  visibility: { phone: true }
};

it.each([
  [false, jobDetails.hidden], [true, jobDetails.notProvided]
] as const)("uses permission-specific applicant copy when a phone is unavailable (shared: %s)", async (phone, expected) => {
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({
    ...applicant, visibility: { phone }, contact: { phone: phone ? null : "private", phoneMasked: null }
  })));
  const { result } = renderHook(() => useApplicantPreview("token"));
  await act(() => result.current.openPreview("worker"));
  expect(result.current.preview?.profile).toEqual({ ...summary, phone: expected });
});

it("keeps job summaries contact-free and requires a new applicant read after hiding or a history restore", async () => {
  expect(profileSummary(applicant)).toEqual(summary);
  const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  const request = vi.fn()
    .mockResolvedValueOnce(Response.json(applicant))
    .mockResolvedValueOnce(Response.json({ ...applicant, visibility: { phone: false } }));
  vi.stubGlobal("fetch", request);
  const { result } = renderHook(() => useApplicantPreview("token"));
  await act(() => result.current.openPreview("worker"));
  expect(result.current.preview?.profile).toEqual({ ...summary, phone: "shared" });
  visibility.mockReturnValue("hidden");
  act(() => { document.dispatchEvent(new Event("visibilitychange")); });
  expect(result.current.preview).toBeNull();
  await act(() => result.current.openPreview("worker"));
  expect(request).toHaveBeenCalledTimes(1);
  visibility.mockReturnValue("visible");
  act(() => { document.dispatchEvent(new Event("visibilitychange")); });
  expect(result.current.preview).toBeNull();
  await act(() => result.current.openPreview("worker"));
  expect(result.current.preview?.profile).toEqual({ ...summary, phone: "masked" });
  act(() => {
    window.dispatchEvent(new Event("pagehide"));
    window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
  });
  expect(result.current.preview).toBeNull();
  expect(request).toHaveBeenCalledTimes(2);
});

it.each(["close", "hide", "account change", "navigation"])("discards late applicant contacts after %s", async (reason) => {
  let resolve!: (value: Response) => void;
  const request = vi.fn<(url: string, options: RequestInit) => Promise<Response>>(
    () => new Promise<Response>(done => { resolve = done; })
  );
  vi.stubGlobal("fetch", request);
  const { result, rerender, unmount } = renderHook(token => useApplicantPreview(token), { initialProps: "a" });
  let pending!: Promise<void>;
  act(() => { pending = result.current.openPreview("worker"); });
  expect(result.current.preview).toEqual({});
  if (reason === "account change") rerender("b");
  else if (reason === "navigation") unmount();
  else if (reason === "hide") act(() => { window.dispatchEvent(new Event("pagehide")); });
  else act(() => { result.current.closePreview(); });
  expect(request.mock.calls[0][1].signal?.aborted).toBe(true);
  await act(async () => {
    resolve(Response.json(applicant));
    await pending;
  });
  expect(result.current.preview?.profile).toBeUndefined();
});

it("refreshes public contact permissions on return and never starts a hidden read", () => {
  const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
  const clear = vi.fn();
  const refresh = vi.fn();
  const stop = watchContactVisibility(clear, refresh);
  expect(refresh).not.toHaveBeenCalled();
  visibility.mockReturnValue("visible");
  document.dispatchEvent(new Event("visibilitychange"));
  expect(refresh).toHaveBeenCalledTimes(1);
  window.dispatchEvent(new Event("pagehide"));
  expect(clear).toHaveBeenCalledTimes(2);
  window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
  expect(refresh).toHaveBeenCalledTimes(2);
  stop();
  document.dispatchEvent(new Event("visibilitychange"));
  expect(refresh).toHaveBeenCalledTimes(2);
});

it("describes the effective expiry even when a share ends while the page is open", () => {
  const grant: ConsentGrantRecord = { id: "g", accessRequestId: "request", ownerUserId: "owner", granteeUserId: "peer",
    connectionId: "c", grantedFields: ["alternate_phone"], purpose: "Visit", status: "active",
    grantedAt: "2026-01-01 12:00:00+00", expiresAt: "2026-02-01 12:00:00+00", revokedAt: null, revokeReason: null };
  const expiry = Date.parse("2026-02-01T12:00:00Z");
  expect(formatShareEnd(grant, expiry - 1)).toMatch(/^Ends ./);
  expect(formatShareEnd(grant, expiry)).toMatch(/^Expired ./);
  expect(formatShareEnd({ ...grant, status: "expired" }, expiry - 1)).toMatch(/^Expired ./);
  expect(formatShareEnd({ ...grant, status: "revoked", revokedAt: grant.grantedAt }, expiry)).toMatch(/^Stopped ./);
  expect(formatShareEnd({ ...grant, expiresAt: null }, expiry)).toBe("No end date");
});
