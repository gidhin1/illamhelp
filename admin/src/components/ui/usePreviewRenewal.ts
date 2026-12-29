"use client";

import { useEffect, useRef, useState } from "react";
import { getModerationDetails, type ModerationDetails } from "@/lib/api";
import { hasPreview } from "@/lib/review";
import { staffWordingReady } from "@/lib/staff-wording";

type Media = ModerationDetails["media"];

export function checkedFile(media: Media) {
  return {
    mediaId: media.id,
    reviewedSha256: media.checksumSha256,
    video: media.kind === "video",
    expiresAt: Date.parse(media.previewUrlExpiresAt)
  };
}

type ReviewCase = Pick<Media, "ownerUserId" | "purpose" | "state"> & {
  requestId?: string;
  moderationJobId?: string;
};

// A 60-second signed link can expire during one permitted clip. Recheck only
// on reviewer activity. Eight 45-second extensions cover five full clips.
export function usePreviewRenewal(scope: string | null, accessToken: string | null) {
  const [renewing, setRenewing] = useState(false);
  const checking = useRef(false);
  const counts = useRef(new Map<string, number>());
  const revision = useRef(0);

  useEffect(() => {
    const currentCounts = counts.current;
    return () => currentCounts.clear();
  }, [scope]);

  useEffect(() => {
    const currentRevision = revision.current;
    return () => {
      revision.current = currentRevision + 1;
      checking.current = false;
      setRenewing(false);
    };
  }, [scope, accessToken]);

  async function renew(
    files: ReturnType<typeof checkedFile>[],
    review: ReviewCase,
    accept: (media: Media[]) => void,
    revoke: (error: unknown) => void
  ) {
    if (!scope || !accessToken || checking.current || document.visibilityState !== "visible" || !staffWordingReady()) return;
    const now = Date.now();
    const due = files.filter(file => file.expiresAt > now && file.expiresAt - now <= 15_000 &&
      (counts.current.get(file.mediaId) ?? 0) < 8);
    if (!due.length) return;

    const current = revision.current;
    checking.current = true;
    setRenewing(true);
    try {
      const refreshed = await Promise.all(due.map(async file => {
        const { media, moderationJobs } = await getModerationDetails(file.mediaId, accessToken, review.requestId);
        if (!hasPreview(media, file.mediaId, !!review.requestId) || media.ownerUserId !== review.ownerUserId ||
            media.purpose !== review.purpose || media.state !== review.state ||
            media.kind !== (file.video ? "video" : "image") || media.checksumSha256 !== file.reviewedSha256 ||
            Date.parse(media.previewUrlExpiresAt) <= file.expiresAt ||
            (review.moderationJobId && !moderationJobs.some(job => job.id === review.moderationJobId &&
              job.mediaAssetId === file.mediaId && job.stage === "human_review" && job.status === "pending"))) {
          throw new Error("Preview changed");
        }
        return media;
      }));
      if (current !== revision.current) return;
      if (document.visibilityState !== "visible" || !staffWordingReady() ||
          due.some(file => file.expiresAt <= Date.now())) throw new Error("Preview expired");
      for (const file of due) counts.current.set(file.mediaId, (counts.current.get(file.mediaId) ?? 0) + 1);
      accept(refreshed);
    } catch (error) {
      if (current === revision.current) revoke(error);
    } finally {
      if (current === revision.current) {
        checking.current = false;
        setRenewing(false);
      }
    }
  }

  // A manual reopen requires a fresh read and a new review of this file.
  function resetRenewals(mediaId: string) {
    counts.current.delete(mediaId);
  }

  return { renew, renewing, resetRenewals };
}
