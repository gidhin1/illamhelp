import { describe, expect, it, vi } from "vitest";
import {
  applicantStatusLabel, applicationOutcome, applyForTitle, formatJobDate, jobApplicantCount,
  jobError, jobRecommendation, jobStatusLabel, jobVisibilityLabel, safeJobText
} from "../src/job-copy";
import { jobWordingReady, onJobWordingFailure, requireJobWording } from "../src/job-wording";
import { jobBooking } from "../src/messages/jobBooking";
import { jobPostError } from "../src/job-post";
import { jobLists } from "../src/messages/jobLists";
import { jobCommon } from "../src/messages/jobCommon";
import { jobDetails } from "../src/messages/jobDetails";
import { bookingActions, bookingConfirmation } from "../src/booking-ui";

describe("Discover and job details", () => {
  it("checks the exact API lengths and keeps private location distinct from the optional public area", () => {
    const minimum = { category: "ab", title: "abcd", description: "0123456789", locationText: "xy" };
    expect(jobPostError(minimum)).toBeNull();
    const cases = [
      ["category", 64, jobLists.categoryMaximum, jobLists.categoryMinimum],
      ["title", 120, jobLists.titleMaximum, jobLists.titleMinimum],
      ["description", 1000, jobLists.descriptionMaximum, jobLists.descriptionMinimum],
      ["locationText", 160, jobLists.locationMaximum, jobLists.locationMinimum],
      ["locationLabel", 160, jobLists.publicLocationMaximum, null]
    ] as const;
    for (const [key, max, tooLong, tooShort] of cases) {
      expect(jobPostError({ ...minimum, [key]: "a".repeat(max) })).toBeNull();
      expect(jobPostError({ ...minimum, [key]: "a".repeat(max + 1) })).toBe(tooLong);
      expect(jobPostError({ ...minimum, [key]: "    " })).toBe(tooShort);
    }
  });

  it("explains only structured matches, the public area and the requested radius", () => {
    expect(jobRecommendation({ match: "exact" })).toBe("Exact match");
    expect(jobRecommendation({ match: "keywords" })).toBe("Matches your keywords");
    expect(jobRecommendation({ match: "similar" })).toBe("Similar spelling");
    expect(jobRecommendation({ match: "related" })).toBe("Related trade");
    expect(jobRecommendation({ match: "posting_date" })).toBe("Posting date");
    expect(jobRecommendation({ match: "trade", area: "\u202eपुणे\u2069" }))
      .toBe("\u2068Matches your trade\u2069 · \u2068पुणे\u2069");
    expect(jobRecommendation({ radiusKm: 2.5 })).toContain("2.5");
    for (const radiusKm of [-1, 0, Infinity, 101, NaN]) expect(jobRecommendation({ radiusKm })).toBeNull();
    expect(jobRecommendation({ radiusKm: 5, area: "Pune" })).toBeNull();
    expect(jobRecommendation({ match: "untrusted" as never })).toBeNull();
    expect(jobRecommendation(null)).toBeNull();
  });

  it("isolates titles without substituting braces, changing joiners or exposing control sequences", () => {
    expect(applyForTitle(" \u202eടാ‍പ്പ് {title} 🛠\u2069 ")).toBe("Apply for \u2068ടാ‍പ്പ് {title} 🛠\u2069");
    expect(applyForTitle("\u2067\u200b")).toBe(jobCommon.applyGeneric);
    expect(safeJobText("A\u0000B\nC")).toBe("A B C");
    expect(safeJobText(null)).toBe(jobCommon.unavailable);
  });

  it("keeps shortlist status on the owner roster and distinguishes cancellation from withdrawal", () => {
    expect(applicationOutcome("shortlisted")).toBe(applicationOutcome("applied"));
    expect(applicantStatusLabel("shortlisted")).toBe("shortlisted");
    expect(applicationOutcome("cancelled")).toBe("Job cancelled");
    expect(applicationOutcome("withdrawn")).toBe("Application withdrawn");
    expect(applicationOutcome("rejected")).toBe("Application rejected");
    expect(applicationOutcome("pending_review")).toBe(jobCommon.unknownStatus);
    expect(jobVisibilityLabel("private_address")).toBe(jobCommon.unavailable);
    expect(jobStatusLabel("unrecognised")).toBe(jobCommon.unknownStatus);
  });

  it("keeps zero separate from missing counts and never displays an invalid date", () => {
    expect(jobApplicantCount(0)).toContain("0");
    for (const value of [null, undefined, NaN, -1, 0.1]) expect(jobApplicantCount(value)).toBe(jobCommon.applicantsMissing);
    expect(formatJobDate("not-a-date")).toBe(jobCommon.dateMissing);
    expect(formatJobDate("2026-05-01T12:00:00Z", true)).toContain("2026");
  });

  it("never echoes response detail in job errors", () => {
    const error = (props: object) => jobError(Object.assign(new Error("private-marker"), props), "Retry");
    expect(error({ code: "PAGE_RESTART_REQUIRED", status: 409 })).toBe(jobCommon.restart);
    expect(error({ code: "COMMAND_EXPIRED" })).toBe(jobCommon.refresh);
    expect(error({ statusCode: 422 })).toBe(jobCommon.invalid);
    expect(error({ status: 429 })).toBe(jobCommon.quota);
    expect(error({ code: 8 })).toBe(jobCommon.quota);
    expect(error({ status: 503, code: "COMMAND_EXPIRED" })).toBe("Retry");
    expect(error({})).toBe("Retry");
  });

  it("blocks stale confirmations, rejects replacement formatters and releases observers", () => {
    const listener = vi.fn();
    const unsubscribe = onJobWordingFailure(listener);
    const original = jobDetails.applicantTotal;
    const prompt = jobBooking.cancelPrompt;
    try {
      expect(jobWordingReady()).toBe(true);
      Reflect.set(jobDetails, "applicantTotal", () => "private-marker");
      expect(() => requireJobWording()).toThrow("MESSAGE_UNAVAILABLE");
      Reflect.set(jobDetails, "applicantTotal", original);
      Reflect.set(jobBooking, "cancelPrompt", "private-marker");
      expect(() => requireJobWording()).toThrow("MESSAGE_UNAVAILABLE");
      expect(listener).toHaveBeenCalledTimes(2);
      unsubscribe();
      expect(() => requireJobWording(false)).toThrow("MESSAGE_UNAVAILABLE");
      expect(listener).toHaveBeenCalledTimes(2);
    } finally {
      Reflect.set(jobDetails, "applicantTotal", original);
      Reflect.set(jobBooking, "cancelPrompt", prompt);
      unsubscribe();
    }
    expect(Reflect.set(bookingConfirmation.cancel, "prompt", "private-marker")).toBe(false);
    expect(Reflect.set(bookingActions.cancel, "label", "private-marker")).toBe(false);
    expect(jobWordingReady()).toBe(true);
  });
});
