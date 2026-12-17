import type { buildProfileEdit, ProfileSharingPage, ProfilePatch } from "@illamhelp/shared-types";
import { ApiRequestError, getProfileSharingImpact } from "./api";

type Edit = ReturnType<typeof buildProfileEdit>;
export type EditReview = { edit: Edit; page: ProfileSharingPage | null; number: number };
export type EditStage = "preview" | "save" | "reload";

// A failed read can be retried. A lost write response must first be reconciled
// against the server, even if the editor was closed in the meantime.
export function profileEditRecovery(cause: unknown, stage: EditStage | null) {
  if (cause instanceof ApiRequestError) {
    if (cause.status === 401) return "sign-out";
    if (cause.code === "SHARING_REVIEW_REQUIRED" || cause.code === "PAGE_RESTART_REQUIRED") return "review";
    if (cause.status === 409) return "stale";
    if (cause.status >= 400 && cause.status < 500 && cause.status !== 408) return "retry";
  }
  return stage === "save" ? "uncertain" : "retry";
}

// Each press reads at most one page. Only the final page can authorize a
// contact change, and editing the draft starts a new review.
export async function prepareProfileEdit(
  edit: Edit,
  review: EditReview | null,
  accessToken: string
): Promise<{ review: EditReview } | { patch: ProfilePatch }> {
  let page = review?.page ?? null;
  if (edit.contacts.length && (!page || page.nextCursor)) {
    page = await getProfileSharingImpact(edit.contacts, accessToken, page?.nextCursor);
    if (page.editToken !== edit.patch.editToken) {
      throw new ApiRequestError("Reload your profile before saving changes.", 409, "PROFILE_CHANGED");
    }
    if (!page.nextCursor && !page.sharingToken) {
      throw new Error("Couldn’t check sharing. Review your changes again.");
    }
    if (page.items.length || page.nextCursor || review) {
      return { review: { edit, page, number: (review?.number ?? 0) + 1 } };
    }
  }
  if (!review && edit.patch.clearFields?.length) return { review: { edit, page, number: 1 } };
  return { patch: page?.sharingToken ? { ...edit.patch, sharingToken: page.sharingToken } : edit.patch };
}
