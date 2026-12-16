import { afterEach, expect, it, vi } from "vitest";

vi.mock("react-native", () => ({ Platform: { OS: "android" } }));

import { needsPageRestart } from "@illamhelp/shared-types";
import { listJobApplications, listJobInventory, listPublicApprovedMediaPage } from "./api";

afterEach(() => vi.unstubAllGlobals());

it("routes Android API and media requests to the emulator host", async () => {
  const fetchMock = vi.fn().mockImplementation(async () => new Response(
    JSON.stringify({ items: [], limit: 50, nextCursor: null }),
    { status: 200, headers: { "Content-Type": "application/json" } }
  ));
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

it("cancels the pending page when the owner leaves the job", async () => {
  const controller = new AbortController();
  vi.stubGlobal("fetch", (_url: string, { signal }: { signal: AbortSignal }) =>
    new Promise((_resolve, reject) => signal.addEventListener("abort", () => reject(new Error("cancelled"))))
  );
  const page = listJobApplications("job", "poster", "next", controller.signal);
  controller.abort();
  await expect(page).rejects.toThrow("cancelled");
});
