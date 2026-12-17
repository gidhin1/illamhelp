import { describe, expect, it } from "vitest";
import { checkedMemberBlock, checkedSafetyReport } from "../src/safety";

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
  it("does not confirm incomplete or unrelated responses", () => {
    for (const response of [null, {}, { ...receipt, status: "pending" }, { ...receipt, id: "x" },
      { ...receipt, createdAt: "1" }, { ...receipt, createdAt: "2026-13-01T00:00:00Z" }]) {
      expect(() => checkedSafetyReport(response)).toThrow("Try again");
    }
    expect(() => checkedMemberBlock(receipt)).toThrow("Try again");
  });
});
