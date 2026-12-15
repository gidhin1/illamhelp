import { describe, expect, it, vi } from "vitest";
import { alertDestination } from "../src/alerts-ui";
import { contactShareStatus } from "../src/contact-sharing";
import { readJobInventory } from "../src/job-inventory";
import { readListPages } from "../src/list-pages";
import { pendingMediaReviewLabel } from "../src/media-review";
import { MemberCommands } from "../src/member-commands";

function response(data: unknown) {
  return async <T>(path: string): Promise<T> => {
    expect(path.startsWith("/jobs/")).toBe(true);
    return data as T;
  };
}

describe("shared member journey invariants", () => {
  it("TC-DSC-002-P01 retains mixed-script filters and an opaque cursor without query collisions", async () => {
    const input = { q: "  പൈപ്പ് + tap & fitting ", category: " Plumbing ", area: " पुणे ",
      sort: "newest" as const, radius: { latitude: 0, longitude: 0, radiusKm: 1 } };
    const paths: string[] = [];
    const result = await readJobInventory("discover", input, "a+b/==", async <T>(path: string) => {
      paths.push(path);
      return response({ items: [{ id: "job" }], partial: true, nextCursor: "more", limit: 1 })<T>(path);
    });
    expect(paths).toHaveLength(1);
    const url = new URL(paths[0], "https://fixture.invalid");
    expect(url.pathname).toBe("/jobs/discover");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      q: "പൈപ്പ് + tap & fitting", category: "Plumbing", area: "पुणे", sort: "newest",
      latitude: "0", longitude: "0", radiusKm: "1", cursor: "a+b/==",
    });
    expect(result).toMatchObject({ partial: true, nextCursor: "more", items: [{ id: "job" }] });
  });

  it("TC-JOB-007-P01 keeps concealed job references null and distinguishes unknown counts", async () => {
    const filters = { area: "Private area", q: "pending" };
    const paths: string[] = [];
    const read = (items: unknown[]) => async <T>(path: string) => {
      paths.push(path);
      return response({ items, nextCursor: null, limit: 25 })<T>(path);
    };
    const posted = await readJobInventory("posted", filters, undefined, read([
      { job: { id: "first" }, applicantCount: null }, { job: { id: "second" }, applicantCount: 0 },
    ]));
    const history = await readJobInventory("applications", filters, undefined, read([
      { id: "app", status: "withdrawn", createdAt: "2026-10-13T15:00:00Z", job: null },
    ]));
    expect(paths).toEqual(["/jobs/mine/posted", "/jobs/mine/applications"]);
    expect(posted.items.map(row => row.applicantCount)).toEqual([null, 0]);
    expect(history.items).toEqual([{ id: "app", applicationStatus: "withdrawn",
      submittedAt: "2026-10-13T15:00:00Z", job: null }]);
  });

  it("TC-LST-003-P01 refreshes a duplicate in place and stops before an unopened page", async () => {
    const read = vi.fn()
      .mockResolvedValueOnce({ items: [{ id: "a", count: 0 }, { id: "b", count: 1 }], nextCursor: "c1" })
      .mockResolvedValueOnce({ items: [{ id: "a", count: 2 }], nextCursor: "c2" });
    const result = await readListPages(read, 2, (row: { id: string }) => row.id, new AbortController().signal);
    expect(read.mock.calls).toEqual([[], ["c1"]]);
    expect(result).toEqual({ pages: 2, nextCursor: "c2", items: [{ id: "a", count: 2 }, { id: "b", count: 1 }] });
  });

  it("TC-LST-003-P02 stops page restoration when the caller leaves the list", async () => {
    const controller = new AbortController();
    const read = vi.fn(async () => {
      controller.abort();
      return { items: ["a"], nextCursor: "more" };
    });
    const result = await readListPages(read, 4, (id: string) => id, controller.signal);
    expect(read).toHaveBeenCalledTimes(1);
    expect(result.pages).toBe(1);
  });

  it("TC-REL-003-P01 preserves an action across renewable and temporary failures only", async () => {
    for (const status of [401, 408, 429, 503, 400, 403, 409]) {
      const commands = new MemberCommands();
      const uuid = vi.fn().mockReturnValueOnce("first").mockReturnValueOnce("second");
      const send = vi.fn<(key: string) => Promise<string>>()
        .mockRejectedValueOnce({ statusCode: status }).mockResolvedValue("ok");
      const submit = () => commands.send("/jobs", "same draft", uuid, send);
      await expect(submit()).rejects.toEqual({ statusCode: status });
      await expect(submit()).resolves.toBe("ok");
      const [first, second] = send.mock.calls;
      expect(first[0] === second[0]).toBe([401, 408, 429, 503].includes(status));
    }
  });

  it("TC-REL-003-P02 never sends an intent if it could not journal its retry key", async () => {
    const commands = new MemberCommands();
    const send = vi.fn().mockResolvedValue("sent");
    const write = vi.fn().mockRejectedValueOnce(new Error("storage full")).mockResolvedValue(undefined);
    commands.bind("member", { fingerprint: async () => "digest", read: async () => null,
      write, remove: async () => undefined });
    const submit = () => commands.send("/jobs", "private draft", () => "retry-id", send);
    await expect(submit()).rejects.toThrow(/storage/);
    expect(send).not.toHaveBeenCalled();
    await expect(submit()).resolves.toBe("sent");
    expect(send).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(write.mock.calls)).not.toContain("private draft");
  });

  it("TC-CON-004-P01 never reinstates revoked display state across timestamp formats", () => {
    const now = Date.parse("2026-12-15T00:00:00Z");
    for (const expiresAt of ["2026-12-15T05:30:00+05:30", "2026-12-14 19:00:00-05", "2026-12-15 00:00:00+00"]) {
      for (const delta of [-1, 0, 1]) {
        expect(contactShareStatus({ status: "revoked", expiresAt }, now + delta)).toBe("revoked");
        expect(contactShareStatus({ status: "active", expiresAt }, now + delta)).toBe(delta < 0 ? "active" : "expired");
      }
    }
  });

  it("TC-ALT-005-P01 keeps alert destinations independent of embedded untrusted navigation hints", () => {
    const data = { jobId: "job-1", href: "https://fixture.invalid/private", route: "admin" };
    for (const [kind, target] of [["verification_rejected", "verify"], ["consent_grant_revoked", "privacy"],
      ["connection_request_declined", "people"]]) {
      const link = alertDestination(kind, data);
      expect(link?.route).toBe(target);
      expect(link?.href).toMatch(/^\/(?!\/)/);
      expect(link?.jobId).toBeUndefined();
    }
    expect(alertDestination("unrecognized", data)).toBeNull();
  });

  it("TC-MOD-011-P01 keeps waiting, appeal and unknown review states distinct from publication", () => {
    expect(pendingMediaReviewLabel("scanning")).toBe("Checking upload");
    expect(pendingMediaReviewLabel("appeal_pending")).toBe("Review requested");
    for (const state of ["human_review_pending", "ai_reviewed", "unknown"]) {
      expect(pendingMediaReviewLabel(state)).toBe("Waiting for review");
    }
  });
});
