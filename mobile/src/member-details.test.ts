import { describe, expect, it } from "vitest";
import { formatShareEnd } from "@illamhelp/shared-types";
import { ownerStopReason, profileRating, visibleContacts } from "./member-details";

describe("contact visibility and history", () => {
  const contact = {
    phone: "unshared", alternatePhone: "alternate", email: "hidden", fullAddress: "hidden",
    phoneMasked: "****123", emailMasked: "m***@example.test"
  };
  const visibility = { phone: false, alternatePhone: false, email: false, fullAddress: false };

  it("keeps independent grants separate and hides ungranted values even if supplied", () => {
    expect(visibleContacts({ contact, visibility: { ...visibility, alternatePhone: true } })).toEqual({
      phone: "****123", alternatePhone: "alternate", email: "m***@example.test", fullAddress: "Not shared"
    });
    expect(visibleContacts({ contact, visibility }).alternatePhone).toBe("Not shared");
    expect(visibleContacts({ contact, visibility: { ...visibility, phone: true } }).alternatePhone).toBe("Not shared");
  });

  it("does not substitute a rating for a member without reviews", () => {
    expect(profileRating({ ratingAverage: 5, ratingCount: 0 })).toBe("No rating yet");
    expect(profileRating({ ratingAverage: null, ratingCount: 1 })).toBe("No rating yet");
    expect(profileRating({ ratingAverage: 4.5, ratingCount: 2 })).toBe("4.5 (2)");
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
