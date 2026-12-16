export type AlertDestination = {
  route: "jobs-posted" | "jobs-assigned" | "jobs-applications" | "people" | "privacy" | "verify";
  href: string;
  jobId?: string;
  label: string;
};

type InboxRow = { id: string; read: boolean };

// An incoming alert and a read on a second device can cancel out in the total.
// Compare the first page without dropping older pages the member is reading.
export function alertPageChanged(
  loaded: readonly InboxRow[],
  unreadCount: number | null | undefined,
  latest: { items: readonly InboxRow[]; unreadCount: number; nextCursor: string | null }
): boolean {
  return latest.unreadCount !== unreadCount ||
    (!latest.nextCursor && latest.items.length !== loaded.length) ||
    latest.items.some((row, i) => row.id !== loaded[i]?.id || row.read !== loaded[i]?.read);
}

export function alertCategory(type: string): string {
  if (type.startsWith("job_")) return "Jobs";
  if (type.startsWith("connection_")) return "People";
  if (type.startsWith("verification_")) return "Verification";
  if (type.startsWith("consent_")) return "Contact sharing";
  if (type.startsWith("media_")) return "Media";
  return "IllamHelp";
}

export function alertDestination(type: string, data: Record<string, unknown>): AlertDestination | null {
  if (type.startsWith("connection_")) {
    return { route: "people", href: "/connections#current-people-heading", label: "Open People" };
  }
  if (type.startsWith("consent_")) {
    return { route: "privacy", href: "/consent", label: "Review contact sharing" };
  }
  if (type.startsWith("verification_")) {
    return { route: "verify", href: "/verification", label: "View verification" };
  }
  if (type === "job_application_rejected" || type === "job_application_cancelled") {
    return { route: "jobs-applications", href: "/jobs/applications", label: "View my applications" };
  }
  if (type === "job_booking_completed" || type === "job_payment_done" || type === "job_booking_closed") {
    return { route: "jobs-assigned", href: "/jobs/assigned", label: "View assigned jobs" };
  }
  if (type === "job_application_received" || type === "job_booking_started" || type === "job_payment_received") {
    const jobId = data.jobId;
    const jobHref = typeof jobId === "string" && /^[\w-]+$/.test(jobId) ? `/jobs/${jobId}` : "/jobs/posted";
    return {
      route: "jobs-posted",
      ...(typeof jobId === "string" && jobHref !== "/jobs/posted" ? { jobId } : {}),
      href: type === "job_application_received" && jobHref !== "/jobs/posted" ? `${jobHref}#job-applicants` : jobHref,
      label: type === "job_application_received" ? "Review applicants" : "Open posted jobs"
    };
  }
  return null;
}
