"use client";

import { useLayoutEffect, useMemo, useSyncExternalStore } from "react";
import { jobAddressReview } from "@illamhelp/shared-types";
import { safeJobText } from "@illamhelp/shared-types/job-copy";
import { jobDetails as copy } from "@illamhelp/shared-types/messages/jobDetails";
import { changeJobAddressSharing, getJobAddress, type JobRecord } from "@/lib/api";
import { watchContactVisibility } from "@/lib/contact-members";
import { Banner, Button } from "@/components/ui/primitives";

export function JobAddressPanel({ job, viewer, accessToken, onChanged }: {
  job: JobRecord; viewer: string; accessToken: string; onChanged: () => void;
}) {
  const review = useMemo(() => jobAddressReview(job, viewer, {
    read: signal => getJobAddress(job.id, accessToken, signal),
    write: choice => changeJobAddressSharing(job.id, choice, accessToken)
  }), [job, viewer, accessToken]);
  const { busy, record, failed } = useSyncExternalStore(review.subscribe, review.snapshot, review.snapshot);

  useLayoutEffect(() => {
    if (!review.available) return;
    const stop = watchContactVisibility(review.close);
    window.addEventListener("blur", review.close);
    return () => {
      window.removeEventListener("blur", review.close);
      stop();
    };
  }, [review]);

  if (!review.available) return null;
  const run = async (operation: typeof review.read) => {
    if (document.visibilityState !== "visible") return;
    if (await operation() === "changed") onChanged();
  };

  return (
    <div className="stack job-review-panel" data-testid="job-address">
      {failed && <Banner tone="error">{copy.addressError}</Banner>}
      {record?.address ? (
        <>
          <h4>{copy.addressJob({ title: safeJobText(job.title) })}</h4>
          {review.owner && <p>{copy.addressRecipient({ member: safeJobText(job.assignedProviderUserId) })}</p>}
          <p dir="auto" data-testid="job-address-value">{safeJobText(record.address)}</p>
          {review.owner && (
            <>
              <p role="status">
                {!record.shared ? copy.addressPrivate : record.canShare && !job.bookingPaused ? copy.addressShared : copy.addressPaused}
              </p>
              <p className="muted-text">{copy.addressScope}</p>
            </>
          )}
          <div className="job-action-row">
            {review.canUpdate(record) && (
              <Button type="button" onClick={() => void run(review.update)}>
                {record.shared ? copy.stopAddress : copy.shareAddress}
              </Button>
            )}
            <Button type="button" variant="ghost" onClick={review.close}>{copy.hideAddress}</Button>
          </div>
        </>
      ) : (
        <>
          {record && <p role="status">{copy.addressDenied}</p>}
          <Button type="button" variant="secondary" disabled={busy} onClick={() => void run(review.read)}>
            {busy ? copy.addressLoading : review.owner ? copy.reviewAddress : copy.viewAddress}
          </Button>
        </>
      )}
    </div>
  );
}
