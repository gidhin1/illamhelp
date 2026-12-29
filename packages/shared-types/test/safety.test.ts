import { describe, expect, it } from "vitest";
import { checkedMemberBlock, checkedSafetyReport, checkedSafetyReportPage, SAFETY_COPY, safetySubjectError } from "../src/safety";

describe("confidential safety actions", () => {
  const receipt = {
    id: "e3edad2a-df4c-4b4f-9a22-46d4bdda2522",
    status: "received",
    createdAt: "2026-12-17T12:00:00.123456Z",
  };
  it("keeps only the block acknowledgement", () => {
    expect(checkedMemberBlock({ status: "blocked", member: "private" })).toEqual({ status: "blocked" });
  });
  it.each([
    ["received", "Received"],
    ["in_review", "Review in progress"],
    ["escalated", "Escalated"],
    ["closed", "Closed"],
  ])("accepts %s on replay and in the member’s history", (status, label) => {
    const item = { ...receipt, status };
    const replay = checkedSafetyReport(item);
    expect(replay).toEqual(item);
    expect(SAFETY_COPY.status[replay.status]).toBe(label);
    const page = { items: [item], nextCursor: "next_1-A" };
    expect(checkedSafetyReportPage(page)).toEqual(page);
  });
  it("rejects extra fields or unrecognized states on replay and across the entire page", () => {
    const other = { ...receipt, id: "7179befe-b601-4928-90ad-8617c73cd097" };
    for (const item of [
      ...["subjectId", "details", "reason", "reporter", "staffName", "internalNotes", "extra"]
        .map(field => ({ ...other, [field]: "private" })),
      ...[null, undefined, true, ["received"], "pending", "Closed", "in_review ", "toString", "__proto__"]
        .map(status => ({ ...other, status })),
    ]) {
      expect(() => checkedSafetyReport(item)).toThrow("We couldn’t confirm your report. Try again.");
      expect(() => checkedSafetyReportPage({ items: [receipt, item], nextCursor: null }))
        .toThrow("We couldn’t load your reports. Try again.");
    }
    expect(() => checkedSafetyReportPage({ items: [receipt], nextCursor: null, reporter: "private" }))
      .toThrow("We couldn’t load your reports. Try again.");
  });
  it("accepts an empty page or a complete five-item page", () => {
    expect(checkedSafetyReportPage({ items: [], nextCursor: null })).toEqual({ items: [], nextCursor: null });
    const items = Array.from({ length: 5 }, (_, i) => ({ ...receipt, id: receipt.id.slice(0, -1) + i }));
    const page = { items, nextCursor: "a".repeat(256) };
    expect(checkedSafetyReportPage(page)).toEqual(page);
  });
  it("rejects unusable history instead of displaying an empty or partial page", () => {
    for (const response of [null, {}, { items: [] }, { items: [], nextCursor: "more" },
      { items: [receipt, null], nextCursor: null }, { items: [receipt, receipt], nextCursor: null },
      { items: [receipt, { ...receipt, id: receipt.id.toUpperCase(), status: "closed" }], nextCursor: null },
      { items: Array.from({ length: 6 }, (_, i) => ({ ...receipt, id: receipt.id.slice(0, -1) + i })), nextCursor: null },
      ...["", 4, "not a cursor", "\nprivate", "a".repeat(257)].map(nextCursor => ({ items: [receipt], nextCursor }))]) {
      expect(() => checkedSafetyReportPage(response)).toThrow("Try again");
    }
  });
  it("checks only the format of a removed subject and rejects links or contact details", () => {
    for (const handle of [" A.b ", "a-_", "z".repeat(64)]) expect(safetySubjectError("member", handle)).toBe("");
    for (const handle of ["", "ab", "@member", "a@b.com", "z".repeat(65)]) expect(safetySubjectError("member", handle)).toBeTruthy();
    for (const type of ["job", "media", "interaction"] as const) {
      expect(safetySubjectError(type, " " + receipt.id.toUpperCase())).toBe("");
      expect(safetySubjectError(type, "https://example.invalid/" + receipt.id)).toBeTruthy();
      expect(safetySubjectError(type, receipt.id.slice(0, -1))).toBeTruthy();
    }
  });
  it("does not confirm incomplete or unrelated responses", () => {
    for (const response of [null, {}, { ...receipt, status: "pending" }, { ...receipt, id: "x" },
      { ...receipt, createdAt: "1" }, { ...receipt, createdAt: "2026-13-01T00:00:00Z" },
      { ...receipt, createdAt: "2026-02-29T00:00:00Z" }, { ...receipt, createdAt: "2026-12-01T24:00:00Z" }]) {
      expect(() => checkedSafetyReport(response)).toThrow("Try again");
    }
    expect(() => checkedMemberBlock(receipt)).toThrow("Try again");
  });
});
