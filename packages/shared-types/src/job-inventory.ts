import type { JobApplicationDto, JobDto } from "./index";

export type JobListSection = "discover" | "posted" | "assigned" | "applications";
export type JobCard = Pick<JobDto, "id" | "title" | "category" | "status" | "visibility" | "createdAt"> & {
  locationLabel: string | null;
  reason?: string;
  action: "apply" | "manage" | "view_booking" | "start" | "payment-received" | "view_details";
};
export interface JobListEntry {
  id: string;
  job: JobCard | null;
  applicantCount?: number | null;
  applicationStatus?: JobApplicationDto["status"];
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
    const page = await request<Page<{ id: string; status: JobApplicationDto["status"]; createdAt: string; job: JobCard | null }>>(path);
    return { ...page, items: page.items.map(row => ({
      id: row.id, job: row.job, applicationStatus: row.status, submittedAt: row.createdAt
    })) };
  }
  const page = await request<Page<JobCard>>(path);
  return { ...page, items: page.items.map(job => ({ id: job.id, job })) };
}
