import { jobBooking as words } from "./messages/jobBooking";
import { jobCommon } from "./messages/jobCommon";
import { jobDetails } from "./messages/jobDetails";
import type { JobDto } from "./index";

export type BookingAction = "start" | "complete" | "payment-done" | "payment-received" | "close" | "cancel" | "revoke";

export const bookingActions = {
  start: { label: words.start, success: words.startHint },
  complete: { label: words.complete, success: words.completeHint },
  "payment-done": { label: words.paymentDone, success: words.paymentDoneHint },
  "payment-received": { label: words.paymentReceived, success: words.paymentReceivedHint },
  close: { label: words.close, success: words.closeHint },
  cancel: { label: words.cancel, success: words.cancelHint },
  revoke: { label: words.revoke, success: words.revokeHint }
} satisfies Record<BookingAction, { label: string; success: string }>;

for (const item of Object.values(bookingActions)) Object.freeze(item);
Object.freeze(bookingActions);

const bookingProgress = {
  posted: { label: words.postedState, next: words.postedStateHint },
  accepted: { label: words.acceptedState, next: words.acceptedStateHint },
  in_progress: { label: words.inProgressState, next: words.inProgressStateHint },
  completed: { label: words.completedState, next: words.completedStateHint },
  payment_done: { label: words.paymentDoneState, next: words.paymentDoneStateHint },
  payment_received: { label: words.paymentReceivedState, next: words.paymentReceivedStateHint },
  closed: { label: words.closedState, next: words.closedStateHint },
  cancelled: { label: words.cancelledState, next: words.cancelledStateHint }
} satisfies Record<JobDto["status"], { label: string; next: string }>;

// Recovery can return a later booking state. Check the immutable details
// before showing a success link or releasing the original command key.
export function checkedJobPost<T extends JobDto>(
  job: T, draft: Pick<JobDto, "category" | "title" | "description" | "locationText" | "visibility">
): T {
  if (typeof job?.id !== "string" || !/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(job.id) ||
      typeof job.seekerUserId !== "string" || !job.seekerUserId.trim() ||
      typeof job.status !== "string" || !Object.prototype.hasOwnProperty.call(bookingProgress, job.status) ||
      job.title !== draft.title || job.category !== draft.category || job.description !== draft.description ||
      job.locationText !== draft.locationText || job.visibility !== draft.visibility) {
    throw new Error(jobCommon.postUnconfirmed);
  }
  return job;
}

export function jobPostConfirmation(status: JobDto["status"]) {
  return status === "posted"
    ? { message: words.postedSuccess, action: words.reviewApplicants }
    : { message: bookingProgress[status].label, action: words.view };
}

// Use the server's clock for both ends. A device's wall clock may be minutes out.
export function revokeRemainingMs(
  job: { assignmentRevokeUntil?: string | null; serverNow?: string | null },
  elapsedMs = 0
): number {
  if (!job.assignmentRevokeUntil || !job.serverNow || !Number.isFinite(elapsedMs) || elapsedMs < 0) return 0;
  const remaining = Date.parse(job.assignmentRevokeUntil) - Date.parse(job.serverNow) - elapsedMs;
  return Number.isFinite(remaining) ? Math.max(0, remaining) : 0;
}

// Only an assigned worker should see verification instructions. Never interpolate
// the server's response or the worker's document information into owner copy.
export function bookingConflict(
  action: BookingAction | "assign", owner: boolean, status: number, code: string | undefined, fallback: string
): string {
  if (status !== 409 || action === "cancel" || action === "revoke") return fallback;
  if (action === "assign") return owner && code === "APPLICANT_NOT_ELIGIBLE" ? jobDetails.applicantUnavailable : fallback;
  if (action === "start") return !owner && code === "WORKER_VERIFICATION_REQUIRED" ? words.pausedWorker : fallback;
  if (code !== "BOOKING_REVIEW_REQUIRED") return fallback;
  return owner ? words.pausedOwner : words.pausedWorker;
}

export function bookingControls(status: JobDto["status"], role: "owner" | "provider", remainingMs = 0, paused = false) {
  const owner = role === "owner";
  const ownerActions: Partial<Record<JobDto["status"], BookingAction>> = {
    in_progress: "complete", completed: "payment-done", payment_received: "close"
  };
  const providerActions: Partial<Record<JobDto["status"], BookingAction>> = {
    accepted: "start", payment_done: "payment-received"
  };
  const primary = (owner ? ownerActions : providerActions)[status];

  return {
    ...bookingProgress[status],
    next: paused ? (owner ? words.pausedOwner : words.pausedWorker) : bookingProgress[status].next,
    primary: paused ? undefined : primary,
    canCancel: status === "posted" || status === "accepted" || status === "in_progress",
    canRevoke: owner && status === "accepted" && remainingMs > 0 && Number.isFinite(remainingMs)
  };
}

export const bookingConfirmation = {
  cancel: {
    prompt: words.cancelPrompt,
    reason: words.cancelReason
  },
  revoke: {
    prompt: words.revokePrompt,
    reason: words.revokeReason
  }
};
for (const item of Object.values(bookingConfirmation)) Object.freeze(item);
Object.freeze(bookingConfirmation);
