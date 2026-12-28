import { describe, expect, it } from "vitest";
import { formatShareEnd } from "@illamhelp/shared-types";
import { applicantPreview, localShareExpiry, ownerStopReason, memberDetails } from "./member-details";

describe("contact visibility and history", () => {
  const contact = {
    phone: "unshared", alternatePhone: "alternate", email: "hidden", fullAddress: "hidden",
    phoneMasked: "****123", emailMasked: "m***@example.test"
  };
  const visibility = { phone: false, alternatePhone: false, email: false, fullAddress: false };

  it("only retains the visible phone with an applicant’s public details", () => {
    const member = { userId: "worker", displayName: "Worker", area: null, city: "Pune", serviceCategories: ["plumbing"] };
    expect(applicantPreview({ ...member, contact, visibility })).toEqual({ ...member, phone: "****123" });
    expect(applicantPreview({ ...member, contact, visibility: { ...visibility, phone: true, email: true } }))
      .toEqual({ ...member, phone: contact.phone });
    expect(applicantPreview({ ...member, contact: { ...contact, phoneMasked: null }, visibility }))
      .toEqual({ ...member, phone: "Hidden" });
    expect(applicantPreview({ ...member, contact: { ...contact, phone: null }, visibility: { ...visibility, phone: true } }))
      .toEqual({ ...member, phone: "Not provided" });
  });

  it("converts local sharing deadlines once and rejects calendar dates that roll over", () => {
    expect(localShareExpiry("2090-05-01 18:31")).toBe(new Date(2090, 4, 1, 18, 31).toISOString());
    expect(localShareExpiry("2092-02-29T00:00")).toBe(new Date(2092, 1, 29, 0, 0).toISOString());
    for (const date of ["2090-02-29 12:00", "2090-04-31 11:59", "2090-02-28 24:00", "2090-02-28 10:60", ""]) {
      expect(localShareExpiry(date)).toBeUndefined();
    }
  });

  it("keeps independent grants separate and hides ungranted values even if supplied", () => {
    expect(memberDetails({ contact, visibility: { ...visibility, alternatePhone: true } })).toEqual({
      phone: "****123", alternatePhone: "alternate", email: "m***@example.test", fullAddress: "Not shared", rating: "No rating yet"
    });
    expect(memberDetails({ contact, visibility }).alternatePhone).toBe("Not shared");
    expect(memberDetails({ contact, visibility: { ...visibility, phone: true } }).alternatePhone).toBe("Not shared");
  });

  it("TC-REP-001-A never treats aggregate fields as a verified review", () => {
    for (const rating of [{ ratingAverage: null, ratingCount: 0 }, { ratingAverage: 5, ratingCount: 0 },
      { ratingAverage: null, ratingCount: 1 }, { ratingAverage: 4.5, ratingCount: 2 }]) {
      const profile = { contact, visibility, ...rating };
      expect(memberDetails(profile).rating).toBe("No rating yet");
    }
  });

  it("only shows a manually entered stop reason to the member who shared", () => {
    const grant = { ownerUserId: "owner", status: "revoked" as const, revokeReason: "The repair is done." };
    expect(ownerStopReason(grant, "owner")).toBe(grant.revokeReason);
    expect(ownerStopReason(grant, "recipient")).toBeNull();
    expect(ownerStopReason({ ...grant, status: "expired" }, "owner")).toBeNull();
    expect(ownerStopReason({ ...grant, revokeReason: null }, "owner")).toBeNull();
  });

  it("uses the effective end and rechecks a live share at its exact expiry", () => {
    const now = Date.parse("2027-01-05T12:00:00Z");
    const share = { status: "active" as const, expiresAt: "2027-01-05 12:00:00+00", revokedAt: null };
    expect(formatShareEnd(share, now - 1)).toMatch(/^Ends .*2027/);
    expect(formatShareEnd(share, now)).toMatch(/^Expired .*2027/);
    expect(formatShareEnd({ ...share, status: "expired", revokedAt: "2028-01-01T00:00:00Z" }, now)).toMatch(/^Expired .*2027/);
    expect(formatShareEnd({ ...share, status: "revoked", revokedAt: "2026-06-09T00:00:00Z" }, now)).toMatch(/^Stopped .*2026/);
    expect(formatShareEnd({ ...share, expiresAt: null }, now)).toBe("No end date");
  });
});
