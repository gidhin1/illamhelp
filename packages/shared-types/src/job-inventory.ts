import type { JobApplicationDto, JobDto } from "./index";

export type RecentJobFilter = "all" | "active" | "city";
const ongoingBookings = new Set(["accepted", "in_progress", "completed", "payment_done", "payment_received"]);

// Job locations are free text. Compare whole words without requesting coordinates.
function locationWords(value: string | null | undefined): string {
  return (value ?? "").normalize("NFC").toLowerCase().replace(/[\s,.;:()\/|–—-]+/g, " ").trim();
}

export function filterRecentJobs<T extends { status: string; locationText?: string | null }>(
  jobs: readonly T[], filter: RecentJobFilter, city: string | null | undefined
): T[] {
  if (filter === "all") return [...jobs];
  if (filter === "active") return jobs.filter(job => ongoingBookings.has(job.status));
  const phrase = locationWords(city);
  if (!phrase) return [];
  return jobs.filter(job => (` ${locationWords(job.locationText)} `).includes(` ${phrase} `));
}

export type JobListSection = "discover" | "posted" | "assigned" | "applications";
export type JobCard = Pick<JobDto, "id" | "title" | "category" | "status" | "visibility" | "createdAt"> & {
  locationLabel: string | null;
  reason?: {
    match?: "exact" | "keywords" | "similar" | "trade" | "related" | "posting_date";
    area?: string;
    radiusKm?: number;
  };
  action: "apply" | "manage" | "view_booking" | "start" | "payment-received" | "view_details";
};
export interface JobListEntry {
  id: string;
  job: JobCard | null;
  applicantCount?: number | null;
  // Only an owner's applicant roster can expose the private shortlist.
  applicationStatus?: Exclude<JobApplicationDto["status"], "shortlisted">;
  submittedAt?: string;
}
export type DiscoverSort = "newest" | "recommended";
export interface JobFilters {
  sort?: DiscoverSort;
  radius?: { latitude: number; longitude: number; radiusKm: number };
  q?: string;
  category?: string;
  area?: string;
}
interface Page<T> {
  asOf?: string;
  partial?: boolean;
  recommendedAvailable?: boolean;
  sort?: DiscoverSort;
  items: T[];
  nextCursor: string | null;
  limit: number;
}
export type ApplicantPage<T = JobApplicationDto> = Pick<Page<T>, "items" | "nextCursor" | "limit"> & {
  total: number;
};

export async function readApplicants<T = JobApplicationDto>(
  jobId: string, cursor: string | undefined, request: <R>(path: string) => Promise<R>, shortlistedOnly = false
): Promise<ApplicantPage<T>> {
  const params = new URLSearchParams();
  if (shortlistedOnly) params.set("shortlistedOnly", "true");
  if (cursor) params.set("cursor", cursor);
  const query = params.toString();
  const page = await request<ApplicantPage<T>>(`/jobs/${encodeURIComponent(jobId)}/applications${query ? "?" + query : ""}`);
  if (!Array.isArray(page?.items) || !Number.isSafeInteger(page.total) || page.total < page.items.length) {
    throw new Error("INVALID_APPLICANT_PAGE");
  }
  return page;
}

// Replaying a page refreshes the status in place without inflating the loaded count.
export function appendApplicants<T extends { id: string }>(current: T[], page: ApplicantPage<T>): T[] {
  const rows = new Map(current.map(row => [row.id, row]));
  for (const row of page.items) rows.set(row.id, row);
  return Array.from(rows.values());
}

export async function readJobInventory(
  section: JobListSection, filters: JobFilters, cursor: string | undefined,
  request: <T>(path: string) => Promise<T>
): Promise<Page<JobListEntry>> {
  const params = new URLSearchParams();
  if (section === "discover") {
    if (filters.sort) params.set("sort", filters.sort);
    if (filters.radius) {
      for (const [key, value] of Object.entries(filters.radius)) params.set(key, String(value));
    }
    if (filters.q?.trim()) params.set("q", filters.q.trim());
    if (filters.category?.trim()) params.set("category", filters.category.trim());
    if (filters.area?.trim()) params.set("area", filters.area.trim());
  }
  if (cursor) params.set("cursor", cursor);
  const query = params.toString();
  const path = (section === "discover" ? "/jobs/discover" : `/jobs/mine/${section}`) + (query ? `?${query}` : "");
  if (section === "posted") {
    const page = await request<Page<{ job: JobCard; applicantCount: number | null }>>(path);
    return { ...page, items: page.items.map(row => ({ ...row, id: row.job.id })) };
  }
  if (section === "applications") {
    const page = await request<Page<{ id: string; status: NonNullable<JobListEntry["applicationStatus"]>; createdAt: string; job: JobCard | null }>>(path);
    return { ...page, items: page.items.map(row => ({
      id: row.id, job: row.job, applicationStatus: row.status, submittedAt: row.createdAt
    })) };
  }
  const page = await request<Page<JobCard>>(path);
  return { ...page, items: page.items.map(job => ({ id: job.id, job })) };
}
