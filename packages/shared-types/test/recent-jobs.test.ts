import { describe, expect, it } from "vitest";
import { filterRecentJobs } from "../src";

describe("TC-PRF-003-A recent posts", () => {
  const jobs = [
    { id: "a", status: "posted", locationText: "Kothrud, PUNE" },
    { id: "b", status: "accepted", locationText: "Pune" },
    { id: "c", status: "closed", locationText: "Chennai" }
  ];
  it("filters the given posts in order without losing the ID for navigation", () => {
    expect(filterRecentJobs(jobs, "all", "Pune")).toEqual(jobs);
    expect(filterRecentJobs(jobs, "active", "Pune")).toEqual([jobs[1]]);
    expect(filterRecentJobs(jobs, "city", " Pune ")).toEqual(jobs.slice(0, 2));
    for (const city of [undefined, null, "", "   "]) {
      expect(filterRecentJobs(jobs, "city", city)).toEqual([]);
    }
  });

  it("keeps cancelled history out of ongoing bookings and leaves payment actions visible", () => {
    const ongoing = ["accepted", "in_progress", "completed", "payment_done", "payment_received"];
    const posts = [...ongoing, "cancelled", "posted", "closed", "unknown"].map(status => ({ status }));
    expect(filterRecentJobs(posts, "active", null).map(job => job.status)).toEqual(ongoing);
    expect(filterRecentJobs(posts, "all", null)).toEqual(posts);
  });

  it("matches a whole city phrase in free text, including local scripts", () => {
    const posts = ["Puneri", null, "South-West Delhi", "West   Delhi, India", "കലൂർ, കൊച്ചി"]
      .map(locationText => ({ status: "posted", locationText }));
    expect(filterRecentJobs(posts, "city", "Pune")).toEqual([]);
    expect(filterRecentJobs(posts, "city", "west Delhi")).toEqual(posts.slice(2, 4));
    expect(filterRecentJobs(posts, "city", "കൊച്ചി")).toEqual([posts[4]]);
  });
});
