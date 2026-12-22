"use client";

import { formatUiError } from "@illamhelp/shared-types";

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
  ModerationQueueItem,
  listModerationQueue
} from "@/lib/api";

const previewSize = 5;
const summaryTimeoutMs = 8_000;

function formatQueuedDate(value: string): string {
  return new Intl.DateTimeFormat("en", {
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit"
  }).format(new Date(value));
}

function DashboardContent(): React.JSX.Element {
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
            ? "Uploads took too long to load. Check your connection and retry."
            : formatUiError(requestError, "Couldn’t load uploads. Refresh the queue to try again."));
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

  const pendingItems = (summary?.items ?? []).map(item => ({
    id: item.mediaId,
    state: item.mediaState.replaceAll("_", " "),
    title: `${item.kind === "image" ? "Photo" : "Video"} · ${item.purpose.replaceAll("_", " ")}`,
    queued: formatQueuedDate(item.moderationCreatedAt)
  }));
  const unavailable = error ? "Unavailable" : "Loading…";
  const nextItem = pendingItems[0] ?? null;

  return (
    <div className="stack" style={{ gap: 0 }}>
      {/* Sticky Header */}
      <div className="top-header">
        <h1 className="display-title" style={{ fontSize: "1.5rem" }}>Review work</h1>
        <div className="section-actions">
           <Link className="button secondary" href="/moderation">Review uploads</Link>
        </div>
      </div>

      <div className="admin-workbench-shell">
        {error ? (
          <div className="admin-review-panel-header">
            <Banner tone="error">{error}</Banner>
            <Button type="button" variant="secondary" onClick={() => {
              setError(null);
              setRevision((current) => current + 1);
            }}>Retry dashboard</Button>
          </div>
        ) : null}

        <div className="stack" style={{ gap: "var(--spacing-2xl)" }}>
          <div className="admin-workbench-grid">
            <Card variant="review" className="stack admin-workbench-primary">
              <div className="admin-workbench-header">
                <div>
                  <span className="pill">Uploads to review</span>
                  <h2>Review the oldest uploads first.</h2>
                  <p className="muted-text">Open the queue to review uploads and record decisions.</p>
                </div>
                <Link className="button" href="/moderation">Open moderation queue</Link>
              </div>

              {!summary ? <p role="status" className="muted-text">{unavailable}</p> : nextItem ? (
                <div className="admin-next-review-card">
                  <div>
                    <div className="admin-next-title">{nextItem.title}</div>
                    <div className="admin-review-id">Media ID: {nextItem.id}</div>
                  </div>
                  <div className="admin-next-meta">
                    <span className="pill">{nextItem.state}</span>
                    <span className="muted-text">Queued {nextItem.queued}</span>
                  </div>
                </div>
              ) : (
                <EmptyState
                  title="No pending media reviews"
                  body="Uploads appear here when automated checks send them for review."
                />
              )}
            </Card>

            <Card variant="summary" className="stack admin-workbench-side">
              <h3>Media queue</h3>
              <div className="admin-queue-health">
                <div>
                  <strong>{summary?.total ?? unavailable}</strong>
                  <span>Total items</span>
                </div>
                <div>
                  <strong data-testid="dashboard-pending-count">{summary?.pending ?? unavailable}</strong>
                  <span>Pending</span>
                </div>
                <div>
                  <strong>{summary?.approved ?? unavailable}</strong>
                  <span>Approved</span>
                </div>
                <div>
                  <strong>{summary?.rejected ?? unavailable}</strong>
                  <span>Rejected</span>
                </div>
              </div>
              <div><Link href="/moderation" className="button ghost">View media queue</Link></div>
              <div><Link href="/verifications" className="button ghost">Review verification requests</Link></div>
            </Card>
          </div>

          <div className="grid two" style={{ alignItems: "start" }} aria-label="Operations actions">
            <Card variant="action" className="stack">
              <div>
                 <h3>Pending review queue</h3>
                 <p className="muted-text">
                   {!summary ? unavailable : summary.pending > 0 ? `${summary.pending} item${summary.pending === 1 ? " needs" : "s need"} a human decision.` : "No uploads are waiting for a staff decision."}
                 </p>
              </div>
              <div className="admin-pending-list" data-testid="dashboard-pending-list">
                <VisibleRows rows={pendingItems} label={`Filter the ${previewSize} oldest uploads`}
                  placeholder="Media ID, type or purpose" fields={item => [item.id, item.title, item.queued]}>
                  {items => items.length > 0 && (
                    <ul className="admin-pending-rows">
                      {items.map(item => (
                        <li key={item.id} className="admin-pending-item">
                          <strong>{item.title}</strong>
                          <div className="admin-review-id">Media ID: {item.id}</div>
                          <span className="muted-text">Queued {item.queued}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </VisibleRows>
              </div>
              <Link href="/moderation" className="button secondary" style={{ marginTop: 8, width: "100%" }}>Review pending media</Link>
            </Card>

            <Card variant="action" className="stack">
              <h3>Search contact sharing and account activity</h3>
              <p className="muted-text">
                Use a member ID to check who requested contact details and when access changed.
              </p>
              <Link href="/audit" className="button secondary" style={{ marginTop: 8, width: "100%" }}>Search member activity</Link>
            </Card>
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
