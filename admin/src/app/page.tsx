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
      <h3>{copy.searchTitle}</h3>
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
  const unavailable = error ? copy.unavailable : copy.loading;
  const nextItem = pendingItems[0] ?? null;

  return (
    <div className="stack" style={{ gap: 0 }}>
      {/* Sticky Header */}
      <div className="top-header">
        <h1 className="display-title" style={{ fontSize: "1.5rem" }}>{copy.title}</h1>
        <div className="section-actions">
           <Link className="button secondary" href="/moderation">{copy.uploads}</Link>
        </div>
      </div>

      <div className="admin-workbench-shell">
        {error ? (
          <div className="admin-review-panel-header">
            <Banner tone="error">{error}</Banner>
            <Button type="button" variant="secondary" onClick={() => {
              setError(null);
              setRevision((current) => current + 1);
            }}>{copy.retry}</Button>
          </div>
        ) : null}

        <div className="stack" style={{ gap: "var(--spacing-2xl)" }}>
          <div className="admin-workbench-grid">
            <Card variant="review" className="stack admin-workbench-primary">
              <div className="admin-workbench-header">
                <div>
                  <span className="pill">{copy.waiting}</span>
                  <h2>{copy.oldest}</h2>
                  <p className="muted-text">{copy.instructions}</p>
                </div>
                <Link className="button" href="/moderation">{copy.openQueue}</Link>
              </div>

              {!summary ? <p role="status" className="muted-text">{unavailable}</p> : nextItem ? (
                <div className="admin-next-review-card">
                  <div>
                    <div className="admin-next-title">{nextItem.title}</div>
                    <div className="admin-review-id">{copy.mediaId} <bdi>{nextItem.id}</bdi></div>
                  </div>
                  <div className="admin-next-meta">
                    <span className="pill">{nextItem.state}</span>
                    <span className="muted-text">{nextItem.queued}</span>
                  </div>
                </div>
              ) : (
                <EmptyState
                  title={copy.empty}
                  body={copy.emptyHint}
                />
              )}
            </Card>

            <Card variant="summary" className="stack admin-workbench-side">
              <h3>{copy.mediaQueue}</h3>
              <div className="admin-queue-health">
                <div>
                  <strong>{summary ? formatStaffNumber(summary.total) : unavailable}</strong>
                  <span>{copy.total}</span>
                </div>
                <div>
                  <strong data-testid="dashboard-pending-count">{summary ? formatStaffNumber(summary.pending) : unavailable}</strong>
                  <span>{copy.pending}</span>
                </div>
                <div>
                  <strong>{summary ? formatStaffNumber(summary.approved) : unavailable}</strong>
                  <span>{copy.approved}</span>
                </div>
                <div>
                  <strong>{summary ? formatStaffNumber(summary.rejected) : unavailable}</strong>
                  <span>{copy.rejected}</span>
                </div>
              </div>
              <div><Link href="/moderation" className="button ghost">{copy.viewQueue}</Link></div>
              <VerificationLink />
              <SafetyLink />
            </Card>
          </div>

          <div className="grid two" style={{ alignItems: "start" }} aria-label={copy.operations}>
            <Card variant="action" className="stack">
              <div>
                 <h3>{copy.pendingTitle}</h3>
                 <p className="muted-text">
                   {!summary ? unavailable : summary.pending > 0 ? copy.decisions({ count: summary.pending }) : copy.noDecisions}
                 </p>
              </div>
              <div className="admin-pending-list" data-testid="dashboard-pending-list">
                <VisibleRows rows={pendingItems} label={copy.filter({ count: previewSize })}
                  hint={copy.filterHint} fields={item => [item.id, item.title, item.queued]}>
                  {items => items.length > 0 && (
                    <ul className="admin-pending-rows">
                      {items.map(item => (
                        <li key={item.id} className="admin-pending-item">
                          <strong>{item.title}</strong>
                          <div className="admin-review-id">{copy.mediaId} <bdi>{item.id}</bdi></div>
                          <span className="muted-text">{item.queued}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </VisibleRows>
              </div>
              {/* The rows move this link as they load. Keep the independent
                  queue links above available even when totals are unknown. */}
              {summary && summary.pending > 0 ? (
                <Link href="/moderation" className="button secondary" style={{ marginTop: 8, width: "100%" }}>{copy.reviewPending}</Link>
              ) : null}
            </Card>

            <ActivitySearch />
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
