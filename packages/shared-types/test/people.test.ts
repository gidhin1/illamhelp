import { describe, expect, it, vi } from "vitest";
import { checkedConnectionRequest, connectionRequestResult, PeoplePager, peoplePath } from "../src/people";
import { invitationReceipt } from "./connection-fixture";

describe("Connection request results", () => {
  const outgoing = { status: "pending", userAId: "Sam", userBId: "Ellie", requestedByUserId: "ellie" };

  it("reports the pending state for both a new and a repeated outbound invitation", () => {
    const expected = { tone: "success", label: "Request pending", message: "Your connection request is pending." };
    expect(connectionRequestResult(outgoing, "Ellie", "sam")).toEqual(expected);
    expect(connectionRequestResult({ ...outgoing, userAId: "Ellie", userBId: "Sam" }, "ellie", "SAM")).toEqual(expected);
  });

  it("recognizes a competing inbound invitation and an accepted relationship from either direction", () => {
    const incoming = { ...outgoing, requestedByUserId: "Sam" };
    expect(connectionRequestResult(incoming, "ellie", "sam")).toEqual({
      tone: "success", label: "Request received", message: "This member has already invited you to connect."
    });
    for (const row of [outgoing, incoming]) {
      expect(connectionRequestResult({ ...row, status: "accepted" }, "ellie", "sam")).toEqual({
        tone: "success", label: "Connected", message: "You’re already connected."
      });
    }
  });

  it.each(["blocked", "unknown"])("does not confirm a %s reply or replay", status => {
    expect(connectionRequestResult({ ...outgoing, status }, "ellie", "sam")).toBeNull();
  });

  const receipt = invitationReceipt("ellie", "Sam");

  it("recognizes a declined replay in either direction without asserting which member closed it", () => {
    for (const requestedByUserId of ["Sam", "Ellie"]) {
      const row = { ...receipt, requestedByUserId, status: "declined", decidedAt: "2026-12-22 15:11:00+00" };
      expect(checkedConnectionRequest(row, "ellie", "sam")).toEqual(row);
      expect(connectionRequestResult(row, "ellie", "sam")).toEqual({
        tone: "info", label: "Request closed", message: "This connection request is no longer pending."
      });
    }
  });

  it("requires the relationship, invitation, matching participants and a consistent decision before retiring the key", () => {
    expect(checkedConnectionRequest(receipt, "ellie", "SAM")).toEqual(receipt);
    for (const change of [
      { id: "wrong" }, { invitationId: "" }, { requestedAt: "" }, { decidedAt: "2026-12-22 15:11:00+00" },
      { userAId: "Alex" }, { requestedByUserId: "Alex" }, { status: "accepted" }, { status: "declined" },
      { status: "blocked", decidedAt: "2026-12-22 15:11:00+00" }
    ]) expect(() => checkedConnectionRequest({ ...receipt, ...change }, "ellie", "sam")).toThrow();
  });

  it("rejects missing, stale, unrelated, self and malformed participants before reporting success", () => {
    for (const row of [
      null, undefined, { ...outgoing, userAId: "Other" }, { ...outgoing, userBId: "Other" },
      { ...outgoing, userAId: " Sam " }, { ...outgoing, requestedByUserId: "" },
      { ...outgoing, requestedByUserId: "Other", status: "accepted" }
    ]) expect(connectionRequestResult(row, "ellie", "sam")).toBeNull();
    expect(connectionRequestResult({ ...outgoing, userAId: "ellie" }, "Ellie", "ellie")).toBeNull();
    expect(connectionRequestResult({ ...outgoing, userAId: "Kim" }, "Ellie", "kim")).toBeNull();
  });
});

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
