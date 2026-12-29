import { alerts } from "./messages/alerts";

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
  if (type.startsWith("job_")) return alerts.jobs;
  if (type.startsWith("connection_")) return alerts.people;
  if (type.startsWith("verification_")) return alerts.verification;
  if (type.startsWith("consent_")) return alerts.contactSharing;
  if (type.startsWith("media_")) return alerts.media;
  return "IllamHelp";
}

export function alertDestination(type: string, data: Record<string, unknown>): AlertDestination | null {
  if (type.startsWith("connection_")) {
    return { route: "people", href: "/connections#current-people-heading", label: alerts.openPeople };
  }
  if (type.startsWith("consent_")) {
    return { route: "privacy", href: "/consent", label: alerts.reviewContact };
  }
  if (type.startsWith("verification_")) {
    return { route: "verify", href: "/verification", label: alerts.viewVerification };
  }
  if (type === "job_application_rejected" || type === "job_application_cancelled") {
    return { route: "jobs-applications", href: "/jobs/applications", label: alerts.applications };
  }
  if (type === "job_booking_completed" || type === "job_payment_done" || type === "job_booking_closed") {
    return { route: "jobs-assigned", href: "/jobs/assigned", label: alerts.assigned };
  }
  if (type === "job_application_received" || type === "job_booking_started" || type === "job_payment_received" ||
      type === "job_booking_paused" || type === "job_booking_resumed") {
    const jobId = data.jobId;
    const jobHref = typeof jobId === "string" && /^[\w-]+$/.test(jobId) ? `/jobs/${jobId}` : "/jobs/posted";
    return {
      route: "jobs-posted",
      ...(typeof jobId === "string" && jobHref !== "/jobs/posted" ? { jobId } : {}),
      href: type === "job_application_received" && jobHref !== "/jobs/posted" ? `${jobHref}#job-applicants` : jobHref,
      label: type === "job_application_received" ? alerts.reviewApplicants : alerts.posted
    };
  }
  return null;
}
