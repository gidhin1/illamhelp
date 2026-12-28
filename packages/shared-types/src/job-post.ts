import { jobLists } from "./messages/jobLists";

// Keep the same field names and UTF-16 length limits as JobsService.CreateJobRequest.
// Check trimmed minimums, but include any submitted whitespace in the API maximum.
export function jobPostError(payload: {
  category: string;
  title: string;
  description: string;
  locationText: string;
  locationLabel?: string | null;
  visibility?: string;
}): string | null {
  const errors: string[] = [];
  if (payload.category.trim().length < 2) errors.push(jobLists.categoryMinimum);
  else if (payload.category.length > 64) errors.push(jobLists.categoryMaximum);
  if (payload.title.trim().length < 4) errors.push(jobLists.titleMinimum);
  else if (payload.title.length > 120) errors.push(jobLists.titleMaximum);
  if (payload.description.trim().length < 10) errors.push(jobLists.descriptionMinimum);
  else if (payload.description.length > 1000) errors.push(jobLists.descriptionMaximum);
  if (payload.locationText.trim().length < 2) errors.push(jobLists.locationMinimum);
  else if (payload.locationText.length > 160) errors.push(jobLists.locationMaximum);
  if ((payload.locationLabel?.length ?? 0) > 160) errors.push(jobLists.publicLocationMaximum);
  return errors.length ? errors.join(", ") : null;
}
