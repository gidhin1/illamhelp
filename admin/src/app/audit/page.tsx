"use client";

import { staffAudit } from "@illamhelp/shared-types/messages/staffAudit";
import { staffTools } from "@illamhelp/shared-types/messages/staffTools";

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
  ApiRequestError,
  TimelineSection,
  fetchMemberTimeline,
  formatDate,
  formatStaffNumber,
  formatUiError
} from "@/lib/api";
import { appendTimeline, checkTimelineMember, mustClearRows, TimelineMemberChangedError, timelineCursor } from "@/lib/review";

// IDs, event types and member-entered purposes stay literal audit evidence.
// Contact field and status codes have labels. Filter on those same labels.
const memberIdExample = "member_abc123";
const roleLabels = new Map([
  ["pending_email", staffAudit.pendingEmail],
  ["both", staffAudit.both],
  ["seeker", staffAudit.seeker],
  ["provider", staffAudit.provider],
  ["admin", staffAudit.admin],
  ["support", staffAudit.support]
]);
const statusLabels = new Map([
  ["pending", staffAudit.pending],
  ["approved", staffAudit.approved],
  ["rejected", staffAudit.rejected],
  ["cancelled", staffAudit.cancelled],
  ["closed", staffAudit.closed],
  ["active", staffAudit.active],
  ["revoked", staffAudit.revoked],
  ["expired", staffAudit.expired]
]);
const fieldLabels = new Map([
  ["phone", staffAudit.phone],
  ["alternate_phone", staffAudit.alternatePhone],
  ["email", staffAudit.email],
  ["full_address", staffAudit.fullAddress]
]);
const statusLabel = (status: string) => statusLabels.get(status) ?? status;
const fieldList = (fields: string[]) => fields.map(field => fieldLabels.get(field) ?? field).join(", ");

const pageActions = {
  accessRequests: { newer: staffAudit.newerRequests, older: staffAudit.olderRequests },
  consentGrants: { newer: staffAudit.newerGrants, older: staffAudit.olderGrants },
  auditEvents: { newer: staffAudit.newerEvents, older: staffAudit.olderEvents }
};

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

  function handleTimelineError(err: unknown, fallback: string) {
    if (err instanceof TimelineMemberChangedError) {
      clearTimeline();
      setError(staffTools.memberChanged);
      return;
    }
    if (mustClearRows(err)) clearTimeline();
    setError(err instanceof ApiRequestError && err.statusCode === 404
      ? staffAudit.searchError
      : formatUiError(err, fallback));
  }

  async function onSearch(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (!accessToken || !memberId.trim() || loading) return;
    clearTimeline();
    const id = request.current;
    setLoading("search");
    try {
      const result = await fetchMemberTimeline(memberId, accessToken, fetchLimit);
      if (id !== request.current) return;
      checkTimelineMember(memberId, result.member);
      setTimeline(result);
    } catch (err) {
      if (id === request.current) handleTimelineError(err, staffAudit.searchError);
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
      if (id === request.current) handleTimelineError(err, staffAudit.olderError);
    } finally {
      if (id === request.current) setLoading(null);
    }
  }

  function pager(section: TimelineSection) {
    if (!timeline || !timeline[section].length) return null;
    const from = starts[section];
    const end = Math.min(from + pageSize, timeline[section].length);
    const hasOlder = end < timeline[section].length || Boolean(timeline[timelineCursor[section]]);
    return (
      <div className="queue-page-actions">
        <Button type="button" variant="ghost" disabled={!!loading || !from}
          onClick={() => setStarts({ ...starts, [section]: Math.max(0, from - pageSize) })}>
          {pageActions[section].newer}
        </Button>
        <span role="status" className="muted-text">
          {staffAudit.range({
            first: formatStaffNumber(from + 1), last: formatStaffNumber(end),
            pageSize: formatStaffNumber(pageSize), limit: formatStaffNumber(timeline.limit)
          })}
        </span>
        <Button type="button" variant="secondary" disabled={!!loading || !hasOlder}
          onClick={() => void older(section)}>
          {loading === section ? staffAudit.loading : pageActions[section].older}
        </Button>
      </div>
    );
  }

  const accessColumns: ColumnDef<AdminTimelineResponse["accessRequests"][0]>[] = [
    {
      accessorKey: "status",
      header: staffAudit.status,
      cell: ({ row }) => <bdi className="pill">{statusLabel(row.original.status)}</bdi>,
    },
    {
      id: "parties",
      header: staffAudit.people,
      cell: ({ row }) => (
        <div>
          <div style={{ color: "var(--ink)", fontWeight: 600 }}>{staffAudit.requester({ memberId: row.original.requesterUserId })}</div>
          <div className="muted-text">{staffAudit.detailsOwner({ memberId: row.original.ownerUserId })}</div>
        </div>
      )
    },
    {
      accessorKey: "requestedFields",
      header: staffAudit.fields,
      cell: ({ row }) => <bdi>{fieldList(row.original.requestedFields)}</bdi>
    },
    {
      accessorKey: "purpose",
      header: staffAudit.purpose,
      cell: ({ row }) => <bdi className="muted-text">{row.original.purpose}</bdi>
    },
    {
      accessorKey: "createdAt",
      header: staffAudit.date,
      cell: ({ row }) => <bdi>{formatDate(row.original.createdAt)}</bdi>
    }
  ];

  const grantColumns: ColumnDef<AdminTimelineResponse["consentGrants"][0]>[] = [
    {
      accessorKey: "status",
      header: staffAudit.status,
      cell: ({ row }) => <bdi className="pill">{statusLabel(row.original.status)}</bdi>,
    },
    {
      id: "parties",
      header: staffAudit.people,
      cell: ({ row }) => (
        <div>
          <div style={{ color: "var(--ink)", fontWeight: 600 }}>{staffAudit.sharedBy({ memberId: row.original.ownerUserId })}</div>
          <div className="muted-text">{staffAudit.sharedWith({ memberId: row.original.granteeUserId })}</div>
        </div>
      )
    },
    {
      accessorKey: "grantedFields",
      header: staffAudit.fields,
      cell: ({ row }) => <bdi>{fieldList(row.original.grantedFields)}</bdi>
    },
    {
      accessorKey: "purpose",
      header: staffAudit.purpose,
      cell: ({ row }) => <bdi className="muted-text">{row.original.purpose}</bdi>
    },
    {
      accessorKey: "grantedAt",
      header: staffAudit.date,
      cell: ({ row }) => <bdi>{formatDate(row.original.grantedAt)}</bdi>
    }
  ];

  const auditColumns: ColumnDef<AdminTimelineResponse["auditEvents"][0]>[] = [
    {
      accessorKey: "eventType",
      header: staffAudit.event,
      cell: ({ row }) => <bdi style={{ fontWeight: 600, color: "var(--ink)" }}>{row.original.eventType}</bdi>
    },
    {
      id: "actors",
      header: staffAudit.actorTarget,
      cell: ({ row }) => (
        <bdi dir="ltr">
          <bdi>{row.original.actorUserId ?? staffAudit.system}</bdi> → <bdi>{row.original.targetUserId ?? staffAudit.notApplicable}</bdi>
        </bdi>
      )
    },
    {
      accessorKey: "purpose",
      header: staffAudit.context,
      cell: ({ row }) => <bdi className="muted-text">{row.original.purpose || "-"}</bdi>
    },
    {
      accessorKey: "createdAt",
      header: staffAudit.date,
      cell: ({ row }) => <bdi>{formatDate(row.original.createdAt)}</bdi>
    }
  ];

  const requestPager = pager("accessRequests");
  const grantPager = pager("consentGrants");
  const eventPager = pager("auditEvents");

  return (
    <div className="stack" style={{ gap: 0 }}>
      <div className="top-header">
        <div>
          <h1 className="display-title" style={{ fontSize: "1.5rem" }}>{staffAudit.title}</h1>
        </div>
      </div>

      <div className="stack audit-timeline">
        <Card variant="summary" className="stack" style={{ background: "var(--surface)", border: "1px solid var(--line)" }}>
          <form className="grid timeline-search-form" onSubmit={onSearch}>
            <Field label={staffAudit.memberId} hint={staffAudit.memberIdHint}>
              <TextInput
                data-testid="timeline-member-id"
                value={memberId}
                onChange={(event) => { clearTimeline(); setMemberId(event.target.value); }}
                placeholder={memberIdExample}
                autoComplete="off"
                spellCheck={false}
                dir="ltr"
                required
                style={{ fontSize: "1.1rem", padding: "12px 16px" }}
              />
            </Field>
            <div>
              <Button type="submit" data-testid="timeline-search" disabled={!!loading || !memberId.trim()} style={{ minHeight: "48px", maxWidth: "100%", gap: 6 }}>
                <Search size={18} aria-hidden="true" /> {loading === "search" ? staffAudit.searching : staffAudit.search}
              </Button>
            </div>
          </form>
          {error && <div style={{ marginTop: "10px" }}><Banner tone="error">{error}</Banner></div>}
        </Card>

        {!timeline && !loading && !error ? (
          <EmptyState
            headingLevel={2}
            title={staffAudit.emptyTitle}
            body={staffAudit.emptyBody}
          />
        ) : null}

        {timeline && (
          <div className="stack" key={timeline.member.userId}>
            <Card variant="summary" className="stack timeline-member-summary" data-testid="timeline-member-summary">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "10px" }}>
                 <div className="stack" style={{ gap: "4px" }}>
                    <h2 style={{ fontFamily: "var(--font-display)", fontSize: "1.4rem" }}><bdi>{timeline.member.publicUserId}</bdi></h2>
                    <div className="muted-text">
                      {staffAudit.role} <bdi style={{ color: "var(--ink)", fontWeight: 600 }}>{roleLabels.get(timeline.member.role) ?? timeline.member.role}</bdi>
                    </div>
                 </div>
                 <div className="muted-text" style={{ fontSize: "0.9rem" }}>
                    {staffAudit.memberSince({ date: formatDate(timeline.member.createdAt) })}
                 </div>
              </div>
            </Card>

            <div className="stack">
              <Card variant="summary" className="stack" data-testid="timeline-access-requests" style={{ overflow: "hidden" }}>
                <h2 style={{ fontFamily: "var(--font-display)" }}>{staffAudit.requests}</h2>
                <p className="muted-text" style={{ fontSize: "0.9rem", marginBottom: "8px" }}>{staffAudit.requestHint}</p>
                {timeline.accessRequests.length === 0 ? (
                  <EmptyState title={staffAudit.noRequests} body={staffAudit.noRequestHistory} />
                ) : (
                  <VisibleRows key={starts.accessRequests} label={staffAudit.filterRequests}
                    hint={staffAudit.findSharing}
                    rows={timeline.accessRequests.slice(starts.accessRequests, starts.accessRequests + pageSize)}
                    fields={row => [row.requesterUserId, row.ownerUserId, statusLabel(row.status), fieldList(row.requestedFields), row.purpose, formatDate(row.createdAt)]}>
                    {rows => <DataTable ariaLabel={staffAudit.requests} columns={accessColumns} manualPagination data={rows} />}
                  </VisibleRows>
                )}
                {requestPager}
              </Card>

              <Card variant="summary" className="stack" data-testid="timeline-consent-grants" style={{ overflow: "hidden" }}>
                <h2 style={{ fontFamily: "var(--font-display)" }}>{staffAudit.sharing}</h2>
                <p className="muted-text" style={{ fontSize: "0.9rem", marginBottom: "8px" }}>{staffAudit.sharingHint}</p>
                {timeline.consentGrants.length === 0 ? (
                  <EmptyState title={staffAudit.noGrants} body={staffAudit.noGrantHistory} />
                ) : (
                  <VisibleRows key={starts.consentGrants} label={staffAudit.filterGrants}
                    hint={staffAudit.findSharing}
                    rows={timeline.consentGrants.slice(starts.consentGrants, starts.consentGrants + pageSize)}
                    fields={row => [row.ownerUserId, row.granteeUserId, statusLabel(row.status), fieldList(row.grantedFields), row.purpose, formatDate(row.grantedAt)]}>
                    {rows => <DataTable ariaLabel={staffAudit.approvals} columns={grantColumns} manualPagination data={rows} />}
                  </VisibleRows>
                )}
                {grantPager}
              </Card>
            </div>

            <Card variant="summary" className="stack" data-testid="timeline-audit-events" style={{ overflow: "hidden" }}>
              <h2 style={{ fontFamily: "var(--font-display)" }}>{staffAudit.events}</h2>
              <p className="muted-text" style={{ fontSize: "0.9rem", marginBottom: "8px" }}>{staffAudit.eventHint}</p>
              {timeline.auditEvents.length === 0 ? (
                <EmptyState title={staffAudit.noEvents} body={staffAudit.noEventHistory} />
              ) : (
                <VisibleRows key={starts.auditEvents} label={staffAudit.filterEvents}
                  hint={staffAudit.findEvents}
                  rows={timeline.auditEvents.slice(starts.auditEvents, starts.auditEvents + pageSize)}
                  fields={row => [row.actorUserId ?? staffAudit.system, row.targetUserId ?? staffAudit.notApplicable, row.eventType, row.purpose || "-", formatDate(row.createdAt)]}>
                  {rows => <DataTable ariaLabel={staffAudit.events} columns={auditColumns} manualPagination data={rows} />}
                </VisibleRows>
              )}
              {eventPager}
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
