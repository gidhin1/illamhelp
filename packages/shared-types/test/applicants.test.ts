import { describe, expect, it } from "vitest";
import { appendApplicants, readApplicants } from "../src/job-inventory";

describe("Applicant review", () => {
  it.each([null, -1, 1.2, "1", 0, Number.MAX_SAFE_INTEGER + 1])("rejects invalid owner totals (%s) before formatting", async total => {
    await expect(readApplicants("job", undefined, async <R>() => ({ items: [{}], total }) as R))
      .rejects.toThrow("INVALID_APPLICANT_PAGE");
  });

  it("requests only the selected page and treats the cursor as opaque", async () => {
    const paths: string[] = [];
    const request = async <R>(path: string): Promise<R> => {
      paths.push(path);
      return { items: [], nextCursor: null, limit: 20, total: 0 } as R;
    };
    expect(await readApplicants("job", undefined, request)).toMatchObject({ total: 0, nextCursor: null });
    expect(paths).toEqual(["/jobs/job/applications"]);
    await readApplicants("job", "a+b/==?limit=100&other", request);
    expect(paths[1]).toBe("/jobs/job/applications?cursor=a%2Bb%2F%3D%3D%3Flimit%3D100%26other");
    await readApplicants("job", undefined, request, true);
    await readApplicants("job", "a+b/=", request, true);
    expect(paths.slice(2)).toEqual([
      "/jobs/job/applications?shortlistedOnly=true",
      "/jobs/job/applications?shortlistedOnly=true&cursor=a%2Bb%2F%3D"
    ]);
  });

  it("preserves the order and the exact count after a page retry and a status change", () => {
    const rows = Array.from({ length: 101 }, (_, n) => ({ id: String(101 - n), status: "applied" }));
    let loaded: typeof rows = [];
    for (let start = 0; start < rows.length; start += 20) {
      const page = { items: rows.slice(start, start + 20), limit: 20, total: 101, nextCursor: null };
      loaded = appendApplicants(appendApplicants(loaded, page), page);
      expect(loaded).toEqual(rows.slice(0, start + page.limit));
    }
    const refreshed = appendApplicants(loaded, {
      items: [{ id: "1", status: "accepted" }], nextCursor: null, total: 101, limit: 20
    });
    expect(refreshed).toHaveLength(101);
    expect(refreshed[100]).toEqual({ id: "1", status: "accepted" });
    expect(loaded[100]?.status).toBe("applied");
  });
});
