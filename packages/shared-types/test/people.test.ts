import { describe, expect, it, vi } from "vitest";
import { PeoplePager, peoplePath } from "../src/people";

describe("People paging", () => {
  it("encodes the section, explicit filters and continuation", () => {
    expect(peoplePath("workers", { q: " plumber ", area: "Pune", widerArea: "Mumbai" }, "a/b"))
      .toBe("/people/workers?q=plumber&area=Pune&widerArea=Mumbai&cursor=a%2Fb");
    expect(peoplePath("incoming")).toBe("/people/incoming");
  });

  it("discards an older continuation after a block and deduplicates repeated rows", async () => {
    let finish!: (p: { items: string[]; nextCursor: string | null }) => void;
    const read = vi.fn()
      .mockResolvedValueOnce({ items: ["a"], nextCursor: "first" })
      .mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
      .mockResolvedValueOnce({ items: ["b"], nextCursor: "second" })
      .mockResolvedValueOnce({ items: ["b", "c"], nextCursor: null });
    const pager = new PeoplePager<string>(read, id => id);
    await pager.load();
    const stale = pager.load(true);
    await pager.load(true);
    expect(read).toHaveBeenCalledTimes(2);
    await pager.load();
    finish({ items: ["a"], nextCursor: null });
    await stale;
    await pager.load(true);
    expect(pager.snapshot().items).toEqual(["b","c"]);
    expect(read).toHaveBeenLastCalledWith("second", expect.any(AbortSignal));
  });

  it("coalesces refresh and cancels a superseded search before it can publish", async () => {
    let finish!: (value: { items: string[]; nextCursor: null }) => void;
    const read = vi.fn().mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
      .mockResolvedValueOnce({ items: ["current"], nextCursor: null });
    const pager = new PeoplePager<string>(read, id => id);
    const old = pager.load();
    await pager.load();
    expect(read).toHaveBeenCalledTimes(1);
    const signal = read.mock.calls[0][1];
    pager.cancel();
    expect(signal.aborted).toBe(true);
    await pager.load();
    finish({ items: ["outdated"], nextCursor: null });
    await old;
    expect(pager.snapshot().items).toEqual(["current"]);
  });

  it("rebuilds the visited depth using fresh cursors and removes revoked members", async () => {
    const read = vi.fn().mockResolvedValueOnce({ items: ["revoked"], nextCursor: "old" })
      .mockResolvedValueOnce({ items: ["other"], nextCursor: null })
      .mockResolvedValueOnce({ items: ["new"], nextCursor: "fresh" })
      .mockResolvedValueOnce({ items: ["other"], nextCursor: null });
    const pager = new PeoplePager<string>(read, id => id);
    await pager.load();
    await pager.load(true);
    await pager.load(false, pager.pages);
    expect(read).toHaveBeenLastCalledWith("fresh", expect.any(AbortSignal));
    expect(pager.snapshot().items).toEqual(["new", "other"]);
  });

  it("drops an expired window and reloads the first page without the old cursor", async () => {
    const expired = Object.assign(new Error("Refresh to start again."), { code: "PAGE_RESTART_REQUIRED" });
    const read = vi.fn().mockResolvedValueOnce({ items: ["old"], nextCursor: "expired" })
      .mockRejectedValueOnce(expired).mockResolvedValueOnce({ items: ["fresh"], nextCursor: null });
    const pager = new PeoplePager<string>(read, id => id);
    await pager.load();
    await pager.load(true);
    expect(pager.snapshot()).toMatchObject({ items: [], nextCursor: null, loaded: false, error: expired });
    await pager.load();
    expect(read).toHaveBeenLastCalledWith(undefined, expect.any(AbortSignal));
    expect(pager.snapshot()).toMatchObject({ items: ["fresh"], loaded: true, error: null });
  });

  it("keeps a failed continuation retryable and clears stale rows on a failed refresh", async () => {
    const read = vi.fn().mockResolvedValueOnce({ items: ["a"], nextCursor: "more" })
      .mockRejectedValueOnce(new Error("Offline")).mockRejectedValueOnce(new Error("Unavailable"));
    const pager = new PeoplePager<string>(read, id => id);
    await pager.load();
    await pager.load(true);
    expect(pager.snapshot()).toMatchObject({ items: ["a"], nextCursor: "more", loading: false });
    await pager.load();
    expect(pager.snapshot()).toMatchObject({ items: [], nextCursor: null, loaded: false });
  });
});
