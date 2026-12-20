import { describe, expect, it } from "vitest";
import { checkedMemberBlock, checkedSafetyReport, checkedSafetyReportPage, safetySubjectError } from "../src/safety";

describe("confidential safety actions", () => {
  const receipt = {
    id: "e3edad2a-df4c-4b4f-9a22-46d4bdda2522",
    status: "received",
    createdAt: "2026-12-17T12:00:00.123456Z",
  };
  it("keeps only the receipt fields", () => {
    expect(checkedSafetyReport({ ...receipt, details: "private" })).toEqual(receipt);
    expect(checkedMemberBlock({ status: "blocked", member: "private" })).toEqual({ status: "blocked" });
  });
  it("keeps receipt history separate from evidence and private identifiers", () => {
    expect(checkedSafetyReportPage({
      items: [{ ...receipt, subjectId: "private", details: "sensitive", reason: "threat" }],
      nextCursor: "next_1-A", reporter: "private",
    })).toEqual({ items: [receipt], nextCursor: "next_1-A" });
    expect(checkedSafetyReportPage({ items: [], nextCursor: null })).toEqual({ items: [], nextCursor: null });
  });
  it("rejects unusable history instead of displaying an empty or partial page", () => {
    for (const response of [null, {}, { items: [] }, { items: [], nextCursor: "more" },
      { items: [receipt, null], nextCursor: null }, { items: [receipt, receipt], nextCursor: null },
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
      { ...receipt, createdAt: "1" }, { ...receipt, createdAt: "2026-13-01T00:00:00Z" }]) {
      expect(() => checkedSafetyReport(response)).toThrow("Try again");
    }
    expect(() => checkedMemberBlock(receipt)).toThrow("Try again");
  });
});
