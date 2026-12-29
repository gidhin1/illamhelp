const pendingLabels: Record<string, string> = {
  uploaded: "Waiting for checks",
  scanning: "Checking upload",
  ai_reviewed: "Waiting for review",
  human_review_pending: "Waiting for review",
  appeal_pending: "Review requested"
};

export function pendingMediaReviewLabel(state: string): string {
  return pendingLabels[state] ?? "Waiting for review";
}

export const mediaAppealReceipt = "Review requested. Your upload stays hidden while we review it.";
export function mediaAppealError(error: unknown): string {
  return error instanceof Error && "statusCode" in error && error.statusCode === 429
    ? "We couldn’t queue your review. Wait for a review to finish or try again later."
    : "We couldn’t request a review. Try again.";
}
