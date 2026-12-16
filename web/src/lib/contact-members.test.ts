// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { formatShareEnd } from "@illamhelp/shared-types";
import { contactAccessChanged, memberContact, useContactMembers } from "./contact-members";
import { ApiRequestError, type ConsentGrantRecord } from "./api";

const member = (id: number) => ({
  id: String(id), status: "accepted", displayName: "Sam", userAId: "me", userBId: `member-${id}`, locationLabel: "Pune"
});

afterEach(() => {
  cleanup();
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

it("keeps alternate phone independent of every other permission and hides unearned ratings", () => {
  const profile = {
    contact: { email: "private", emailMasked: "masked", phone: "main", phoneMasked: null, alternatePhone: "other", fullAddress: "home" },
    visibility: { email: false, phone: false, alternatePhone: true, fullAddress: false },
    ratingCount: 0, ratingAverage: 5
  };
  expect(memberContact(profile)).toEqual({ email: "masked", phone: "Not shared", alternatePhone: "other", address: "Not shared", rating: "No rating yet" });
  profile.visibility = { email: true, phone: true, alternatePhone: false, fullAddress: true };
  expect(memberContact({ ...profile, ratingCount: 2 })).toEqual({
    email: "private", phone: "main", alternatePhone: false, address: "home", rating: "5.0 (2)"
  });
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
