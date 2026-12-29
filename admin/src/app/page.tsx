"use client";

import { staffDashboard as copy } from "@illamhelp/shared-types/messages/staffDashboard";
import { staffVerification } from "@illamhelp/shared-types/messages/staffVerification";

import { useEffect, useState } from "react";
import Link from "next/link";

import { PageShell } from "@/components/PageShell";
import { RequireAdminSession } from "@/components/session/RequireAdminSession";
import { useSession } from "@/components/session/SessionProvider";
import { VisibleRows } from "@/components/ui/VisibleRows";
import {
  Banner,
  Button,
  Card,
  EmptyState,
} from "@/components/ui/primitives";
import {
  formatDate,
  formatStaffNumber,
  formatUiError,
  type ModerationQueueItem,
  listModerationQueue
} from "@/lib/api";

const previewSize = 5;
const summaryTimeoutMs = 8_000;

function mediaSummary(item: ModerationQueueItem) {
  const state = {
    uploaded: copy.uploaded,
    scanning: copy.scanning,
    ai_reviewed: copy.screened,
    human_review_pending: copy.human,
    approved: copy.approved,
    rejected: copy.rejected,
    appeal_pending: copy.appealPending,
    appeal_resolved: copy.appealResolved
  };
  const kind = item.kind === "image" ? copy.photo : item.kind === "video" ? copy.video : copy.unknownFile;
  const purpose = item.purpose === "profile" ? copy.profile : item.purpose === "job" ? copy.job
    : item.purpose === "verification_document" ? copy.verification : copy.unknownPurpose;
  return {
    id: item.mediaId,
    state: Object.hasOwn(state, item.mediaState) ? state[item.mediaState] : copy.unknownState,
    title: copy.summary({ kind, purpose }),
    queued: copy.queued({ date: formatDate(item.moderationCreatedAt) })
  };
}

function VerificationLink() {
  const { reviewAccess } = useSession();
  if (!reviewAccess?.verification && !reviewAccess?.assignment) return null;
  return <div><Link href="/verifications" className="button ghost">
    {reviewAccess.verification ? copy.reviewVerification : staffVerification.assignTitle}
  </Link></div>;
}

function ActivitySearch() {
  return (
    <Card variant="action" className="stack">
      <h2>{copy.searchTitle}</h2>
      <p className="muted-text">{copy.searchHint}</p>
      <Link href="/audit" className="button secondary" style={{ marginTop: 8, width: "100%" }}>{copy.search}</Link>
    </Card>
  );
}

function SafetyLink() {
  const { reviewAccess } = useSession();
  if (!reviewAccess?.safetyLead && !reviewAccess?.safety) return null;
  return <div><Link href="/safety" className="button ghost">{copy.safety}</Link></div>;
}

function DashboardContent() {
  const { reviewAccess } = useSession();
  if (reviewAccess?.moderation) return <ModerationDashboard />;
  return (
    <div className="stack admin-workbench-shell">
      <h1 className="display-title">{copy.title}</h1>
      <VerificationLink />
      <SafetyLink />
      <ActivitySearch />
    </div>
  );
}

function ModerationDashboard(): React.JSX.Element {
  const { accessToken } = useSession();
  const [summary, setSummary] = useState<{
    items: ModerationQueueItem[];
    pending: number;
    approved: number;
    rejected: number;
    total: number;
  } | null>(null);
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [summaryToken, setSummaryToken] = useState(accessToken);

  // Renewal keeps the workspace mounted. Clear the previous read before paint
  // without remounting the queue link or the other staff shortcuts.
  if (summaryToken !== accessToken) {
    setSummaryToken(accessToken);
    setSummary(null);
    setError(null);
  }

  useEffect(() => {
    if (!accessToken) return;

    let cancelled = false;
    const controller = new AbortController();
    const { signal } = controller;
    const deadline = window.setTimeout(() => controller.abort(), summaryTimeoutMs);
    void (async () => {
      try {
        const [pending, approved, rejected, all] = await Promise.all([
          listModerationQueue(accessToken, { signal, status: "pending", limit: previewSize, newestFirst: false }),
          listModerationQueue(accessToken, { signal, status: "approved", limit: 1 }),
          listModerationQueue(accessToken, { signal, status: "rejected", limit: 1 }),
          listModerationQueue(accessToken, { signal, limit: 1 })
        ]);
        // A missing preview is not evidence of an empty queue.
        if ((pending.total === 0) !== (pending.items.length === 0)) throw new Error(copy.loadError);
        if (!cancelled) {
          setSummary({
            items: pending.items,
            pending: pending.total,
            approved: approved.total,
            rejected: rejected.total,
            total: all.total
          });
          setError(null);
        }
      } catch (requestError) {
        if (!cancelled) {
          setSummary(null);
          setError(signal.aborted
            ? copy.timeout
            : formatUiError(requestError, copy.loadError));
        }
        controller.abort();
      } finally {
        window.clearTimeout(deadline);
      }
    })();

    return () => {
      cancelled = true;
      controller.abort();
      window.clearTimeout(deadline);
    };
  }, [accessToken, revision]);

  const pendingItems = (summary?.items ?? []).map(mediaSummary);

  return (
    <div className="stack" style={{ gap: 0 }}>
      <div className="top-header">
        <h1 className="display-title" style={{ fontSize: "1.5rem" }}>{copy.title}</h1>
        <Link className="button" href="/moderation">{copy.openQueue}</Link>
      </div>

      <div className="admin-workbench-shell stack">
        {summary && (
          <Card as="section" variant="summary" className="stack">
            <h2>{copy.mediaQueue}</h2>
            <div className="admin-queue-health">
              <div>
                <strong>{formatStaffNumber(summary.total)}</strong>
                <span>{copy.total}</span>
              </div>
              <div>
                <strong data-testid="dashboard-pending-count">{formatStaffNumber(summary.pending)}</strong>
                <span>{copy.pending}</span>
              </div>
              <div>
                <strong>{formatStaffNumber(summary.approved)}</strong>
                <span>{copy.approved}</span>
              </div>
              <div>
                <strong>{formatStaffNumber(summary.rejected)}</strong>
                <span>{copy.rejected}</span>
              </div>
            </div>
          </Card>
        )}

        <div className="grid two" style={{ alignItems: "start" }}>
          {error ? (
            <div className="stack">
              <Banner tone="error">{error}</Banner>
              <div>
                <Button type="button" variant="secondary" onClick={() => {
                  setError(null);
                  setRevision((current) => current + 1);
                }}>{copy.retry}</Button>
              </div>
            </div>
          ) : !summary ? (
            <p role="status" className="muted-text">{copy.loading}</p>
          ) : summary.pending === 0 ? (
            <EmptyState headingLevel={2} title={copy.empty} body={copy.emptyHint} />
          ) : (
            <Card as="section" variant="review" className="stack">
              <div>
                <h2>{copy.pendingTitle}</h2>
                <p className="muted-text">{copy.decisions({ count: summary.pending })}</p>
              </div>
              <div className="admin-pending-list" data-testid="dashboard-pending-list">
                <VisibleRows rows={pendingItems} label={copy.filter({ count: previewSize })}
                  hint={copy.filterHint} fields={item => [item.id, item.title, item.state, item.queued]}>
                  {items => (
                    <ul className="admin-pending-rows">
                      {items.map(item => (
                        <li key={item.id} className="admin-pending-item">
                          <strong>{item.title}</strong>
                          <div className="admin-review-id">{copy.mediaId} <bdi>{item.id}</bdi></div>
                          <span>{item.state}</span>
                          <span>{item.queued}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </VisibleRows>
              </div>
            </Card>
          )}
          <div className="stack">
            <ActivitySearch />
            <VerificationLink />
            <SafetyLink />
          </div>
        </div>
      </div>
    </div>
  );
}

export default function HomePage(): React.JSX.Element {
  return (
    <PageShell>
      <RequireAdminSession>
        <DashboardContent />
      </RequireAdminSession>
    </PageShell>
  );
}
