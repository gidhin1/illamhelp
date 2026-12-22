"use client";

import { formatUiError } from "@illamhelp/shared-types";

import { FormEvent, useRef, useState } from "react";
import { ColumnDef } from "@tanstack/react-table";
import { Search } from "lucide-react";

import { PageShell } from "@/components/PageShell";
import { RequireAdminSession } from "@/components/session/RequireAdminSession";
import { useSession } from "@/components/session/SessionProvider";
import { DataTable } from "@/components/ui/DataTable";
import { VisibleRows } from "@/components/ui/VisibleRows";
import {
  Banner,
  Button,
  Card,
  EmptyState,
  Field,
  TextInput
} from "@/components/ui/primitives";
import {
  AdminTimelineResponse,
  TimelineSection,
  fetchMemberTimeline,
  formatDate
} from "@/lib/api";
import { appendTimeline, mustClearRows, timelineCursor } from "@/lib/review";

const pageSize = 10;
const fetchLimit = 100;
const start = { accessRequests: 0, consentGrants: 0, auditEvents: 0 };

function AuditContent(): React.JSX.Element {
  const { accessToken } = useSession();
  const [memberId, setMemberId] = useState("");
  const [timeline, setTimeline] = useState<AdminTimelineResponse | null>(null);
  const [loading, setLoading] = useState<"search" | TimelineSection | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [starts, setStarts] = useState(start);
  const request = useRef(0);

  function clearTimeline() {
    request.current++;
    setLoading(null);
    setTimeline(null);
    setStarts(start);
    setError(null);
  }

  async function onSearch(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (!accessToken || !memberId.trim() || loading) return;
    clearTimeline();
    const id = request.current;
    setLoading("search");
    try {
      const result = await fetchMemberTimeline(memberId, accessToken, fetchLimit);
      if (id === request.current) setTimeline(result);
    } catch (err) {
      if (id === request.current) setError(formatUiError(err, "Couldn’t load member activity. Check the ID and try again."));
    } finally {
      if (id === request.current) setLoading(null);
    }
  }

  async function older(section: TimelineSection) {
    if (!accessToken || !timeline || loading) return;
    const next = starts[section] + pageSize;
    if (next < timeline[section].length) {
      setStarts({ ...starts, [section]: next });
      return;
    }

    const cursor = timeline[timelineCursor[section]];
    if (!cursor) return;
    const id = ++request.current;
    setLoading(section);
    setError(null);
    try {
      const result = await fetchMemberTimeline(memberId, accessToken, fetchLimit, { section, cursor });
      if (id !== request.current) return;
      const updated = appendTimeline(timeline, result, section);
      setTimeline(updated);
      if (next < updated[section].length) setStarts({ ...starts, [section]: next });
    } catch (err) {
      if (id !== request.current) return;
      if (mustClearRows(err)) clearTimeline();
      setError(formatUiError(err, "Couldn’t load older activity. Try again or search for the member again."));
    } finally {
      if (id === request.current) setLoading(null);
    }
  }

  function pager(section: TimelineSection, label: string) {
    if (!timeline || !timeline[section].length) return null;
    const from = starts[section];
    const end = Math.min(from + pageSize, timeline[section].length);
    const hasOlder = end < timeline[section].length || Boolean(timeline[timelineCursor[section]]);
    return (
      <div className="queue-page-actions">
        <Button type="button" variant="ghost" disabled={!!loading || !from}
          onClick={() => setStarts({ ...starts, [section]: Math.max(0, from - pageSize) })}>
          Newer {label}
        </Button>
        <span role="status" className="muted-text">{from + 1}–{end} · {pageSize} per page · {timeline.limit} per request</span>
        <Button type="button" variant="secondary" disabled={!!loading || !hasOlder}
          onClick={() => void older(section)}>
          {loading === section ? "Loading…" : `Load older ${label}`}
        </Button>
      </div>
    );
  }

  const accessColumns: ColumnDef<AdminTimelineResponse["accessRequests"][0]>[] = [
    {
      accessorKey: "status",
      header: "Status",
      cell: ({ row }) => <span className="pill">{row.original.status}</span>,
    },
    {
      id: "parties",
      header: "People",
      cell: ({ row }) => (
        <div>
          <div style={{ color: "var(--ink)", fontWeight: 600 }}>Requester: {row.original.requesterUserId}</div>
          <div className="muted-text">Details owner: {row.original.ownerUserId}</div>
        </div>
      )
    },
    {
      accessorKey: "requestedFields",
      header: "Fields",
      cell: ({ row }) => row.original.requestedFields.join(", ")
    },
    {
      accessorKey: "purpose",
      header: "Purpose",
      cell: ({ row }) => <span className="muted-text">{row.original.purpose}</span>
    },
    {
      accessorKey: "createdAt",
      header: "Date",
      cell: ({ row }) => formatDate(row.original.createdAt)
    }
  ];

  const grantColumns: ColumnDef<AdminTimelineResponse["consentGrants"][0]>[] = [
    {
      accessorKey: "status",
      header: "Status",
      cell: ({ row }) => <span className="pill">{row.original.status}</span>,
    },
    {
      id: "parties",
      header: "People",
      cell: ({ row }) => (
        <div>
          <div style={{ color: "var(--ink)", fontWeight: 600 }}>Shared by: {row.original.ownerUserId}</div>
          <div className="muted-text">Shared with: {row.original.granteeUserId}</div>
        </div>
      )
    },
    {
      accessorKey: "grantedFields",
      header: "Fields",
      cell: ({ row }) => row.original.grantedFields.join(", ")
    },
    {
      accessorKey: "purpose",
      header: "Purpose",
      cell: ({ row }) => <span className="muted-text">{row.original.purpose}</span>
    },
    {
      accessorKey: "grantedAt",
      header: "Date",
      cell: ({ row }) => formatDate(row.original.grantedAt)
    }
  ];

  const auditColumns: ColumnDef<AdminTimelineResponse["auditEvents"][0]>[] = [
    {
      accessorKey: "eventType",
      header: "Event",
      cell: ({ row }) => <span style={{ fontWeight: 600, color: "var(--ink)" }}>{row.original.eventType}</span>
    },
    {
      id: "actors",
      header: "Actor → Target",
      cell: ({ row }) => `${row.original.actorUserId ?? "system"} → ${row.original.targetUserId ?? "n/a"}`
    },
    {
      accessorKey: "purpose",
      header: "Context",
      cell: ({ row }) => <span className="muted-text">{row.original.purpose || "-"}</span>
    },
    {
      accessorKey: "createdAt",
      header: "Date",
      cell: ({ row }) => formatDate(row.original.createdAt)
    }
  ];

  return (
    <div className="stack" style={{ gap: 0 }}>
      <div className="top-header">
        <div>
           <h1 className="display-title" style={{ fontSize: "1.5rem" }}>Contact sharing and account activity</h1>
        </div>
      </div>

      <div className="stack audit-timeline">
        <Card variant="summary" className="stack" style={{ background: "var(--surface)", border: "1px solid var(--line)" }}>
          <form className="grid timeline-search-form" onSubmit={onSearch}>
            <Field label="Member ID" hint="Use the public member ID shown in profile, consent, or verification records.">
              <TextInput
                data-testid="timeline-member-id"
                value={memberId}
                onChange={(event) => { clearTimeline(); setMemberId(event.target.value); }}
                placeholder="member_abc123"
                required
                style={{ fontSize: "1.1rem", padding: "12px 16px" }}
              />
            </Field>
            <div>
              <Button type="submit" data-testid="timeline-search" disabled={!!loading || !memberId.trim()} style={{ height: "48px" }}>
                <Search size={18} /> {loading === "search" ? "Searching..." : "Search"}
              </Button>
            </div>
          </form>
          {error && <div style={{ marginTop: "10px" }}><Banner tone="error">{error}</Banner></div>}
        </Card>

        {!timeline && !loading && !error ? (
          <EmptyState
            headingLevel={2}
            title="Search member activity"
            body="Enter a member ID to see their contact requests, sharing history, and recorded actions."
          />
        ) : null}

        {timeline && (
          <div className="stack" key={timeline.member.userId}>
            <Card variant="summary" className="stack" data-testid="timeline-member-summary" style={{ borderColor: "color-mix(in srgb, var(--brand) 36%, var(--line))" }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "10px" }}>
                 <div className="stack" style={{ gap: "4px" }}>
                    <h2 style={{ fontFamily: "var(--font-display)", fontSize: "1.4rem" }}>{timeline.member.publicUserId}</h2>
                    <div className="muted-text">Role: <span style={{ color: "var(--ink)", fontWeight: 600, textTransform: "capitalize" }}>{timeline.member.role}</span></div>
                 </div>
                 <div className="muted-text" style={{ fontSize: "0.9rem" }}>
                    Member since {formatDate(timeline.member.createdAt)}
                 </div>
              </div>
            </Card>

            <div className="stack">
              <Card variant="summary" className="stack" data-testid="timeline-access-requests" style={{ overflow: "hidden" }}>
                <h2 style={{ fontFamily: "var(--font-display)" }}>Contact detail requests</h2>
                <p className="muted-text" style={{ fontSize: "0.9rem", marginBottom: "8px" }}>Requests this member sent or received.</p>
                {timeline.accessRequests.length === 0 ? (
                  <EmptyState title="No contact detail requests" body="No request history found." />
                ) : (
                  <VisibleRows key={starts.accessRequests} label="Filter requests on this page"
                    placeholder="Member ID, status, field or purpose"
                    rows={timeline.accessRequests.slice(starts.accessRequests, starts.accessRequests + pageSize)}
                    fields={row => [row.requesterUserId, row.ownerUserId, row.status, row.requestedFields.join(", "), row.purpose, formatDate(row.createdAt)]}>
                    {rows => <DataTable ariaLabel="Contact detail requests" columns={accessColumns} manualPagination data={rows} />}
                  </VisibleRows>
                )}
                {pager("accessRequests", "requests")}
              </Card>

              <Card variant="summary" className="stack" data-testid="timeline-consent-grants" style={{ overflow: "hidden" }}>
                <h2 style={{ fontFamily: "var(--font-display)" }}>Contact sharing history</h2>
                <p className="muted-text" style={{ fontSize: "0.9rem", marginBottom: "8px" }}>See who received access to contact details and when.</p>
                {timeline.consentGrants.length === 0 ? (
                  <EmptyState title="No sharing approvals" body="No contact-sharing history found." />
                ) : (
                  <VisibleRows key={starts.consentGrants} label="Filter grants on this page"
                    placeholder="Member ID, status, field or purpose"
                    rows={timeline.consentGrants.slice(starts.consentGrants, starts.consentGrants + pageSize)}
                    fields={row => [row.ownerUserId, row.granteeUserId, row.status, row.grantedFields.join(", "), row.purpose, formatDate(row.grantedAt)]}>
                    {rows => <DataTable ariaLabel="Contact sharing approvals" columns={grantColumns} manualPagination data={rows} />}
                  </VisibleRows>
                )}
                {pager("consentGrants", "grants")}
              </Card>
            </div>

            <Card variant="summary" className="stack" data-testid="timeline-audit-events" style={{ overflow: "hidden" }}>
              <h2 style={{ fontFamily: "var(--font-display)" }}>Recorded account actions</h2>
               <p className="muted-text" style={{ fontSize: "0.9rem", marginBottom: "8px" }}>Actions recorded for this member in the audit log.</p>
              {timeline.auditEvents.length === 0 ? (
                <EmptyState title="No audit events" body="No audit records for this member." />
              ) : (
                <VisibleRows key={starts.auditEvents} label="Filter events on this page"
                  placeholder="Event, member ID or context"
                  rows={timeline.auditEvents.slice(starts.auditEvents, starts.auditEvents + pageSize)}
                  fields={row => [row.actorUserId ?? "system", row.targetUserId ?? "n/a", row.eventType, row.purpose || "-", formatDate(row.createdAt)]}>
                  {rows => <DataTable ariaLabel="Recorded account actions" columns={auditColumns} manualPagination data={rows} />}
                </VisibleRows>
              )}
                {pager("auditEvents", "events")}
            </Card>
          </div>
        )}
      </div>
    </div>
  );
}

export default function AuditPage(): React.JSX.Element {
  return (
    <PageShell>
      <RequireAdminSession>
        <AuditContent />
      </RequireAdminSession>
    </PageShell>
  );
}
