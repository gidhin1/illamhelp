// @vitest-environment jsdom
import { jobDetails } from "@illamhelp/shared-types/messages/jobDetails";
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { JobApplicationRecord } from "./api";
import { useJobApplications } from "./use-job-applications";

const application = (id: string): JobApplicationRecord => ({
  id, jobId: "post", providerUserId: "worker" + id, status: "applied", message: null,
  createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z"
});
const page = (ids: string[], nextCursor: string | null = null, total = 3) =>
  Response.json({ items: ids.map(application), nextCursor, limit: 2, total });

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("applicant review", () => {
  it("starts a fresh shortlist, pages only that filter and restarts on removal", async () => {
    const filtered = (id: string, nextCursor: string | null = null) =>
      Response.json({ items: [{ ...application(id), status: "shortlisted" }], nextCursor, limit: 1, total: 2 });
    const request = vi.fn().mockResolvedValueOnce(page(["3", "2"], "all"))
      .mockResolvedValueOnce(filtered("2", "short")).mockResolvedValueOnce(filtered("1"))
      .mockResolvedValueOnce(page([], null, 0)).mockResolvedValueOnce(page(["3", "2"], "fresh"));
    vi.stubGlobal("fetch", request);
    const { result } = renderHook(() => useJobApplications("post", "owner-token"));
    await act(() => result.current.load());
    act(() => result.current.record({ ...application("2"), status: "shortlisted" }));
    expect(result.current.page?.items.map(item => item.status)).toEqual(["applied", "shortlisted"]);
    expect(result.current.page?.nextCursor).toBe("all");
    await act(() => result.current.load(undefined, true));
    expect(result.current.shortlistedOnly).toBe(true);
    expect(result.current.page?.items.map(item => item.id)).toEqual(["2"]);
    await act(() => result.current.load(result.current.page!.nextCursor!, result.current.shortlistedOnly));
    expect(result.current.page?.items.map(item => item.id)).toEqual(["2", "1"]);
    await act(async () => { await result.current.record(application("1")); });
    expect(result.current.page).toMatchObject({ total: 0, items: [], nextCursor: null });
    await act(() => result.current.load());
    expect(result.current.shortlistedOnly).toBe(false);
    expect(request.mock.calls.map(([path]) => new URL(path).search))
      .toEqual(["", "?shortlistedOnly=true", "?shortlistedOnly=true&cursor=short", "?shortlistedOnly=true", ""]);
  });

  it("keeps pages in submission order on retry and updates the oldest decision in place", async () => {
    const request = vi.fn().mockResolvedValueOnce(page(["3", "2"], "a+b/="))
      .mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(page(["1"]));
    vi.stubGlobal("fetch", request);
    const { result } = renderHook(() => useJobApplications("post", "member-token"));
    await act(() => result.current.load());
    const cursor = result.current.page!.nextCursor!;
    await act(() => result.current.load(cursor));
    expect(result.current.error).toBe(jobDetails.loadMoreError);
    expect(result.current.page?.items).toHaveLength(2);
    expect(result.current.page?.nextCursor).toBe(cursor);
    await act(() => result.current.load(cursor));
    for (const [path, options] of request.mock.calls.slice(1)) {
      expect(path).toMatch(/\/jobs\/post\/applications\?cursor=a%2Bb%2F%3D$/);
      expect(options.headers.get("Authorization")).toBe("Bearer member-token");
    }
    act(() => result.current.record({ ...application("1"), status: "rejected" }));
    expect(result.current.error).toBeNull();
    expect(result.current.page?.total).toBe(3);
    expect(result.current.page?.items.map(({id, status}) => [id, status]))
      .toEqual([["3", "applied"], ["2", "applied"], ["1", "rejected"]]);
  });

  it.each([400, 401, 403, 404])("clears rows after expiry or lost access (%i)", async status => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(page(["3", "2"], "next"))
      .mockResolvedValueOnce(Response.json(status === 400 ? { code: "PAGE_RESTART_REQUIRED" } : {}, { status }))
      .mockResolvedValueOnce(page([], null, 0)));
    const { result } = renderHook(() => useJobApplications("post", "member-token"));
    await act(() => result.current.load());
    await act(() => result.current.load("next"));
    expect(result.current.page).toBeNull();
    expect(result.current.error).toBe(jobDetails.listChanged);
    await act(() => result.current.load());
    expect(result.current.page?.total).toBe(0);
    expect(result.current.error).toBeNull();
  });

  it("suppresses double taps and ignores a late reply after refresh", async () => {
    let finish!: (value: Response) => void;
    const delayed = new Promise<Response>(resolve => { finish = resolve; });
    const request = vi.fn().mockResolvedValueOnce(page(["3", "2"], "next"))
      .mockReturnValueOnce(delayed).mockResolvedValueOnce(page(["4"], null, 1));
    vi.stubGlobal("fetch", request);
    const { result } = renderHook(() => useJobApplications("post", "member-token"));
    await act(() => result.current.load());
    await act(async () => {
      const pending = result.current.load("next");
      await result.current.load("next");
      expect(request).toHaveBeenCalledTimes(2);
      await result.current.load();
      expect(request.mock.calls[1][1].signal.aborted).toBe(true);
      finish(page(["1"]));
      await pending;
    });
    expect(result.current.page?.items).toEqual([application("4")]);
    expect(result.current.loading).toBe(false);
  });

  it("keeps a worker's own submission and withdrawal in the same scoped row", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(page([], null, 0)));
    const { result } = renderHook(() => useJobApplications("post", "worker-token"));
    await act(() => result.current.load());
    act(() => result.current.record(application("1")));
    act(() => result.current.record({ ...application("1"), status: "withdrawn" }));
    expect(result.current.page).toMatchObject({ total: 1, items: [{ id: "1", status: "withdrawn" }] });
  });
});
