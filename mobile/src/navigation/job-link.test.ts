import { describe, expect, it } from "vitest";
import { jobIdFromLink } from "./job-link";

const id = "ca4195cd-d226-4710-8200-d6aa91ade7ae";

describe("native job links", () => {
  it("opens a canonical job ID from a job or applicant link", () => {
    expect(jobIdFromLink(`illamhelp://jobs/${id}`)).toBe(id);
    expect(jobIdFromLink(`illamhelp://jobs/${id.toUpperCase()}/#job-applicants`)).toBe(id);
  });

  it("ignores authentication callbacks, other hosts, and malformed job routes", () => {
    for (const url of [
      "illamhelp://auth/android/callback", "illamhelp://jobs/invalid",
      `https://jobs/${id}`, `illamhelp://jobs.example/${id}`, `illamhelp://jobs/${id}/extra`
    ]) expect(jobIdFromLink(url)).toBeNull();
  });
});
