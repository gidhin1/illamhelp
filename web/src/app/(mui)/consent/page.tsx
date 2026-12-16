"use client";

import {
  contactRequestStatusLabel, contactShareStatus, formatContactDecisionTime, formatUiError, validateStopSharingReason
} from "@illamhelp/shared-types";
import { ActionControl, CheckboxInput } from "@illamhelp/ui-web";
import { Dialog } from "@illamhelp/ui-web/dialog";

import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import { ColumnDef } from "@tanstack/react-table";

import { PageShell } from "@/components/PageShell";
import { PersonSummary, personLabel, type SummaryProfile } from "@/components/PersonSummary";
import { RequireSession } from "@/components/session/RequireSession";
import { useSession } from "@/components/session/SessionProvider";
import { DataTable } from "@/components/ui/DataTable";
import {
  Banner,
  Button,
  Card,
  EmptyState,
  Field,
  SectionHeader,
  SelectInput,
  Skeleton,
  StatusLabel,
  TextInput
} from "@/components/ui/primitives";
import {
  AccessRequestRecord,
  ApiRequestError,
  canViewConsent,
  ConnectionRecord,
  CONSENT_FIELDS,
  ConsentField,
  ConsentGrantRecord,
  formatDate,
  getProfileByUserId,
  grantConsent,
  listConnections,
  listConsentGrantsPage,
  listConsentRequestsPage,
  requestConsentAccess,
  resolveConsentRequest,
  revokeConsent
} from "@/lib/api";

type PrivacyView = "sharing" | "requests" | "ask" | "history";

function toggleFieldSelection(fields: ConsentField[], field: ConsentField): ConsentField[] {
  return fields.includes(field) ? fields.filter((item) => item !== field) : [...fields, field];
}

function toOptionalIsoString(localDateTime: string): string | undefined {
  if (!localDateTime.trim()) return undefined;
  const date = new Date(localDateTime);
  if (Number.isNaN(date.getTime())) return undefined;
  return date.toISOString();
}

const CONSENT_FIELD_LABELS: Record<ConsentField, string> = {
  phone: "Phone number",
  alternate_phone: "Alternate phone",
  email: "Email address",
  full_address: "Home address"
};

export default function ConsentPage(): JSX.Element {
  const { user } = useSession();
  return <ContactSharing key={user?.userId} />;
}

function ContactSharing(): JSX.Element {
  const { accessToken, user } = useSession();
  const [requests, setRequests] = useState<AccessRequestRecord[]>([]);
  const [grants, setGrants] = useState<ConsentGrantRecord[]>([]);
  const [requestsCursor, setRequestsCursor] = useState<string | null>(null);
  const [grantsCursor, setGrantsCursor] = useState<string | null>(null);
  const [connections, setConnections] = useState<ConnectionRecord[]>([]);
  const [profilesByUserId, setProfilesByUserId] = useState<Record<string, SummaryProfile | null>>({});
  const [listLoading, setListLoading] = useState(true);
  const [listError, setListError] = useState<string | null>(null);

  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  const [requestConnectionId, setRequestConnectionId] = useState("");
  const [requestPurpose, setRequestPurpose] = useState("");
  const [requestFields, setRequestFields] = useState<ConsentField[]>(["phone"]);

  const [grantRequestId, setGrantRequestId] = useState("");
  const [grantPurpose, setGrantPurpose] = useState("");
  const [grantExpiresAt, setGrantExpiresAt] = useState("");
  const [grantFields, setGrantFields] = useState<ConsentField[]>(["phone"]);
  const [decision, setDecision] = useState<AccessRequestRecord | null>(null);
  const [decisionError, setDecisionError] = useState<string | null>(null);

  const [revokeGrantId, setRevokeGrantId] = useState("");
  const [revokeReason, setRevokeReason] = useState("");
  const [revokeError, setRevokeError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(timer);
  }, []);

  const [checkConnectionId, setCheckConnectionId] = useState("");
  const [checkField, setCheckField] = useState<ConsentField>("phone");
  const [checkResult, setCheckResult] = useState<boolean | null>(null);
  const [activeView, setActiveView] = useState<PrivacyView>("sharing");

  const [submitting, setSubmitting] = useState(false);

  const loadConsentData = useCallback(async (): Promise<void> => {
    if (!accessToken) return;
    setCheckResult(null);
    setGrantRequestId("");
    setRevokeGrantId("");
    setListLoading(true);
    setListError(null);
    try {
      const [requestPage, grantPage, connectionResult] = await Promise.all([
        listConsentRequestsPage(accessToken),
        listConsentGrantsPage(accessToken),
        listConnections(accessToken)
      ]);
      setProfilesByUserId({});
      setRequests(requestPage.items);
      setRequestsCursor(requestPage.nextCursor);
      setGrants(grantPage.items);
      setGrantsCursor(grantPage.nextCursor);
      setConnections(connectionResult.items);
    } catch (requestError) {
      setListError(formatUiError(requestError, "Couldn’t load contact sharing. Refresh and try again."));
    } finally {
      setListLoading(false);
    }
  }, [accessToken]);

  const loadMoreRequests = async (): Promise<void> => {
    if (!accessToken || !requestsCursor || listLoading || submitting) return;
    setListLoading(true);
    setListError(null);
    try {
      const page = await listConsentRequestsPage(accessToken, requestsCursor);
      setRequests((previous) => [...previous, ...page.items]);
      setRequestsCursor(page.nextCursor);
    } catch (requestError) {
      setListError(formatUiError(requestError, "Couldn’t load more requests. Try again."));
    } finally {
      setListLoading(false);
    }
  };

  const loadMoreGrants = async (): Promise<void> => {
    if (!accessToken || !grantsCursor || listLoading || submitting) return;
    setListLoading(true);
    setListError(null);
    try {
      const page = await listConsentGrantsPage(accessToken, grantsCursor);
      setGrants((previous) => [...previous, ...page.items]);
      setGrantsCursor(page.nextCursor);
    } catch (requestError) {
      setListError(formatUiError(requestError, "Couldn’t load more shares. Try again."));
    } finally {
      setListLoading(false);
    }
  };

  useEffect(() => {
    void loadConsentData();
  }, [loadConsentData]);

  const currentUserId = user?.publicUserId ?? null;
  const acceptedConnections = useMemo(
    () => connections.filter((connection) => connection.status === "accepted"),
    [connections]
  );
  
  const connectionPeople = useMemo(
    () =>
      acceptedConnections.map((connection) => {
        const memberId =
          connection.userAId === currentUserId ? connection.userBId : connection.userAId;
        return { connectionId: connection.id, memberId };
      }),
    [acceptedConnections, currentUserId]
  );

  useEffect(() => {
    if (!accessToken) return;
    const ids = Array.from(
      new Set([
        ...connectionPeople.map((connection) => connection.memberId),
        ...requests.flatMap((request) => [request.requesterUserId, request.ownerUserId]),
        ...grants.flatMap((grant) => [grant.ownerUserId, grant.granteeUserId])
      ])
    ).filter((userId) => userId && !Object.hasOwn(profilesByUserId, userId));
    if (ids.length === 0) return;

    let cancelled = false;
    void (async () => {
      const entries = await Promise.all(
        ids.map(async (userId) => {
          try {
            // The sharing list needs a name and context, never the contact values.
            const profile = await getProfileByUserId(userId, accessToken);
            const { displayName, city, area, serviceCategories } = profile;
            return [userId, { userId: profile.userId, displayName, city, area, serviceCategories }] as const;
          } catch {
            return [userId, null] as const;
          }
        })
      );
      if (!cancelled) {
        setProfilesByUserId((previous) => ({
          ...previous,
          ...Object.fromEntries(entries)
        }));
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [accessToken, connectionPeople, grants, profilesByUserId, requests]);

  const memberOptionLabel = useCallback(
    (userId: string): string => {
      const profile = profilesByUserId[userId];
      if (!profile) return `IllamHelp member (${userId})`;
      const location = profile ? [profile.city, profile.area].filter(Boolean).join(", ") : "";
      const context = [location, profile?.serviceCategories.slice(0, 1).join(", ")].filter(Boolean).join(" · ");
      return context ? `${personLabel(profile)} (${context})` : personLabel(profile);
    },
    [profilesByUserId]
  );

  const pendingIncomingRequests = useMemo(
    () => requests.filter((request) => request.status === "pending" && request.ownerUserId === currentUserId),
    [requests, currentUserId]
  );
  const pendingOutgoingRequests = useMemo(
    () => requests.filter((request) => request.status === "pending" && request.requesterUserId === currentUserId),
    [requests, currentUserId]
  );

  const activeOwnedGrants = useMemo(
    () => grants.filter((grant) => contactShareStatus(grant, now) === "active" && grant.ownerUserId === currentUserId),
    [grants, currentUserId, now]
  );
  const activeSharedWithMe = useMemo(
    () => grants.filter((grant) => contactShareStatus(grant, now) === "active" && grant.granteeUserId === currentUserId),
    [grants, currentUserId, now]
  );
  const privacyViews = useMemo(
    () => [
      {
        key: "sharing" as const,
        label: "Shared by you",
        count: activeOwnedGrants.length
      },
      {
        key: "requests" as const,
        label: "Requests to you",
        count: pendingIncomingRequests.length
      },
      {
        key: "ask" as const,
        label: "Request details",
        count: pendingOutgoingRequests.length
      },
      {
        key: "history" as const,
        label: "History",
        count: requests.length + grants.length
      }
    ],
    [activeOwnedGrants.length, pendingOutgoingRequests.length, grants.length, pendingIncomingRequests.length, requests.length]
  );

  function fieldList(fields: ConsentField[]): string {
    return fields.map((field) => CONSENT_FIELD_LABELS[field]).join(", ");
  }

  const withSubmission = async (action: () => Promise<void>, showError = setActionError): Promise<void> => {
    if (submitting || listLoading) return;
    setSubmitting(true);
    setActionError(null);
    setActionSuccess(null);
    try {
      await action();
    } catch (requestError) {
      if (requestError instanceof ApiRequestError && requestError.statusCode === 409) {
        setDecision(null);
        setActionError("This request has changed. Check your history for the latest status.");
        await loadConsentData();
      } else {
        showError(formatUiError(requestError, "We couldn’t confirm the update. Try again with the same choices."));
      }
    } finally {
      setSubmitting(false);
    }
  };

  const onRequestAccess = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (!accessToken) return;
    await withSubmission(async () => {
      const selectedConnection = connectionPeople.find((connection) => connection.connectionId === requestConnectionId);
      if (!selectedConnection) throw new Error("Select a connected person first.");
      const created = await requestConsentAccess(
        {
          ownerUserId: selectedConnection.memberId,
          connectionId: selectedConnection.connectionId,
          requestedFields: requestFields,
          purpose: requestPurpose.trim()
        },
        accessToken
      );
      setRequests((previous) => [created, ...previous.filter((item) => item.id !== created.id)]);
      setActionSuccess(created.status === "pending" ? "Contact request sent." : "This request has already been resolved. Check History.");
      setRequestPurpose("");
      setRequestConnectionId("");
    });
  };

  const busy = submitting || listLoading;
  const declining = decision?.ownerUserId === currentUserId;
  const decisionLabel = declining ? "Decline request" : "Withdraw request";
  const otherMember = decision && (declining ? decision.requesterUserId : decision.ownerUserId);

  const confirmDecision = async (): Promise<void> => {
    if (!accessToken || !decision) return;
    setDecisionError(null);
    await withSubmission(async () => {
      const result = await resolveConsentRequest(decision.id, declining ? "decline" : "withdraw", accessToken);
      setRequests((previous) => previous.map((request) => request.id === result.id ? result : request));
      if (grantRequestId === result.id) setGrantRequestId("");
      setDecision(null);
      setActionSuccess(declining ? "Request declined." : "Request withdrawn.");
    }, setDecisionError);
  };

  const onGrant = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (!accessToken) return;
    await withSubmission(async () => {
      const expiresAt = toOptionalIsoString(grantExpiresAt);
      if (grantExpiresAt.trim() && (!expiresAt || Date.parse(expiresAt) <= Date.now())) {
        throw new Error("Choose a future end date and time, or leave it blank.");
      }
      const grant = await grantConsent(
        grantRequestId.trim(),
        {
          grantedFields: grantFields,
          purpose: grantPurpose.trim(),
          expiresAt
        },
        accessToken
      );
      setGrants((previous) => [grant, ...previous.filter((item) => item.id !== grant.id)]);
      setRequests((previous) =>
        previous.map((request) =>
          request.id === grant.accessRequestId ? { ...request, status: "approved", resolvedAt: grant.grantedAt } : request
        )
      );
      setActionSuccess(contactShareStatus(grant, Date.now()) === "active"
        ? "Contact details shared." : "This share is no longer active.");
      setGrantRequestId("");
      setGrantPurpose("");
      setGrantExpiresAt("");
    });
  };

  const onRevoke = async (event: FormEvent<HTMLFormElement>, grant: ConsentGrantRecord): Promise<void> => {
    event.preventDefault();
    if (!accessToken) return;
    const validationError = validateStopSharingReason(revokeReason);
    setRevokeError(validationError);
    if (validationError) return;
    if (contactShareStatus(grant, Date.now()) !== "active") {
      setNow(Date.now());
      return;
    }
    await withSubmission(async () => {
      const updated = await revokeConsent(grant.id, { reason: revokeReason.trim() }, accessToken);
      setGrants((previous) => previous.map((item) => item.id === updated.id ? updated : item));
      setRevokeGrantId("");
      setRevokeReason("");
      setActionSuccess("Contact sharing stopped.");
    }, setRevokeError);
  };

  const onCanView = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (!accessToken) return;
    setCheckResult(null);
    await withSubmission(async () => {
      const selectedConnection = connectionPeople.find(
        (connection) => connection.connectionId === checkConnectionId
      );
      if (!selectedConnection) throw new Error("Select a connected person first.");
      const result = await canViewConsent(
        { ownerUserId: selectedConnection.memberId, field: checkField },
        accessToken
      );
      setCheckResult(result.allowed);
      setActionSuccess("Sharing check completed.");
    });
  };

  const requestColumns: ColumnDef<AccessRequestRecord>[] = [
    {
      accessorKey: "status",
      header: "Status",
      cell: ({ row }) => (
        <div className="privacy-decision-status">
          <StatusLabel tone={row.original.status === "approved" ? "success" : "info"}>
            {contactRequestStatusLabel(row.original.status)}
          </StatusLabel>
          {row.original.resolvedAt && (
            <span className="muted-text">Resolved {formatContactDecisionTime(row.original.resolvedAt)}</span>
          )}
        </div>
      ),
    },
    {
      id: "parties",
      header: "People",
      cell: ({ row }) => (
        <div className="stack" style={{ gap: "8px" }}>
          <PersonSummary userId={row.original.requesterUserId} profile={profilesByUserId[row.original.requesterUserId]} compact />
          <span className="muted-text">asked to view details from</span>
          <PersonSummary userId={row.original.ownerUserId} profile={profilesByUserId[row.original.ownerUserId]} compact />
        </div>
      ),
    },
    {
      id: "fields",
      header: "Requested Details",
      cell: ({ row }) => row.original.requestedFields.map(f => CONSENT_FIELD_LABELS[f]).join(", "),
    },
    {
      accessorKey: "purpose",
      header: "Purpose",
    },
    {
      accessorKey: "createdAt",
      header: "Date",
      cell: ({ row }) => formatDate(row.original.createdAt).split(",")[0],
    }
  ];

  const grantColumns: ColumnDef<ConsentGrantRecord>[] = [
    {
      accessorKey: "status",
      header: "Status",
      cell: ({ row }) => <StatusLabel tone="success">{contactShareStatus(row.original, now).replaceAll("_", " ")}</StatusLabel>,
    },
    {
      id: "parties",
      header: "People",
      cell: ({ row }) => (
        <div className="stack" style={{ gap: "8px" }}>
          <PersonSummary userId={row.original.granteeUserId} profile={profilesByUserId[row.original.granteeUserId]} compact />
          <span className="muted-text">can view details shared by</span>
          <PersonSummary userId={row.original.ownerUserId} profile={profilesByUserId[row.original.ownerUserId]} compact />
        </div>
      ),
    },
    {
      id: "fields",
      header: "Shared details",
      cell: ({ row }) => row.original.grantedFields.map(f => CONSENT_FIELD_LABELS[f]).join(", "),
    },
    {
      accessorKey: "purpose",
      header: "Purpose",
    },
    {
      accessorKey: "grantedAt",
      header: "Shared",
      cell: ({ row }) => formatDate(row.original.grantedAt).split(",")[0],
    }
  ];

  const moreRequests = requestsCursor ? (
    <div>
      <Button type="button" variant="secondary" disabled={busy} onClick={() => void loadMoreRequests()}>
        Load more requests
      </Button>
    </div>
  ) : null;

  function renderPendingRequests(items: AccessRequestRecord[]) {
    if (items.length === 0) return null;
    return (
      <div className="privacy-person-list">
        {items.map((request) => {
          const incoming = request.ownerUserId === currentUserId;
          const member = incoming ? request.requesterUserId : request.ownerUserId;
          const reviewing = incoming && request.id === grantRequestId;
          return (
            <Card key={request.id} as="article" variant="record" className="stack">
              <PersonSummary userId={member} profile={profilesByUserId[member]} compact />
              <div>
                <p>{incoming ? "Asking for" : "You requested"}: {fieldList(request.requestedFields)}</p>
                <p className="muted-text">{request.purpose}</p>
              </div>
              <div className="privacy-decision-actions">
                {incoming && (
                  <Button
                    type="button"
                    variant="secondary"
                    aria-expanded={reviewing}
                    disabled={busy}
                    onClick={() => {
                      setGrantRequestId(reviewing ? "" : request.id);
                      setGrantFields(request.requestedFields);
                      setGrantPurpose(request.purpose);
                      setGrantExpiresAt("");
                    }}
                  >
                    {reviewing ? "Close review" : "Review details"}
                  </Button>
                )}
                <Button
                  type="button"
                  variant={incoming ? "ghost" : "secondary"}
                  disabled={busy}
                  onClick={() => { setDecisionError(null); setDecision(request); }}
                >
                  {incoming ? "Decline request" : "Withdraw request"}
                </Button>
              </div>
              {reviewing && (
                <form className="stack privacy-action-form" onSubmit={onGrant}>
                  <Field label="Why are you sharing?" hint="Explain why this person needs the details.">
                    <TextInput value={grantPurpose} onChange={(e) => setGrantPurpose(e.target.value)} required minLength={3} maxLength={200} disabled={busy} />
                  </Field>
                  <Field label="Access end date and time (optional)" hint="Leave blank to share until you stop access.">
                    <TextInput type="datetime-local" value={grantExpiresAt} onChange={(e) => setGrantExpiresAt(e.target.value)} disabled={busy} />
                  </Field>
                  <fieldset className="check-fieldset" disabled={busy}>
                    <legend className="field-label">Details to share</legend>
                    <span className="field-hint">Only approve what this person needs.</span>
                    <div className="check-grid privacy-check-grid">
                      {request.requestedFields.map((field) => (
                        <label key={field} className="privacy-check-option">
                          <CheckboxInput type="checkbox" checked={grantFields.includes(field)} onChange={() => setGrantFields((prev) => toggleFieldSelection(prev, field))} />
                          <span>{CONSENT_FIELD_LABELS[field]}</span>
                        </label>
                      ))}
                    </div>
                  </fieldset>
                  <Button type="submit" disabled={busy || grantFields.length === 0 || !grantPurpose.trim()}>
                    {submitting && !decision ? "Sharing details..." : "Share selected details"}
                  </Button>
                </form>
              )}
            </Card>
          );
        })}
      </div>
    );
  }

  return (
    <PageShell>
      <section className="section">
        <div className="container stack">
          <SectionHeader
            title="Contact sharing"
            subtitle="Request contact details from a connection, or choose what to share with them."
            actions={
              <Button type="button" variant="ghost" disabled={busy} onClick={() => void loadConsentData()}>
                Refresh
              </Button>
            }
          />
          <RequireSession>
            <div className="stack">
              {actionError ? <Banner tone="error">{actionError}</Banner> : null}
              {actionSuccess ? <Banner tone="success">{actionSuccess}</Banner> : null}

              {listError ? <Banner tone="error">{listError}</Banner> : null}

              {decision && otherMember && (
                <Dialog open titleId="contact-decision" onClose={() => { if (!busy) setDecision(null); }}>
                  <h2 id="contact-decision">{decisionLabel}?</h2>
                  <PersonSummary userId={otherMember} profile={profilesByUserId[otherMember]} compact />
                  <div>
                    <p>{fieldList(decision.requestedFields)}</p>
                    <p className="muted-text">{decision.purpose}</p>
                  </div>
                  <p>{declining
                    ? "This closes the request without sharing your details."
                    : "They won’t be able to approve this request. You can ask again later."}</p>
                  {decisionError && <Banner tone="error">{decisionError}</Banner>}
                  <div className="privacy-decision-actions">
                    <Button type="button" variant="ghost" disabled={busy} onClick={() => setDecision(null)}>Keep request</Button>
                    <Button type="button" variant="danger" loading={submitting} disabled={busy} onClick={() => void confirmDecision()}>
                      {decisionLabel}
                    </Button>
                  </div>
                </Dialog>
              )}

              <nav className="privacy-view-tabs" aria-label="Contact sharing tasks">
                {privacyViews.map((view) => {
                  const active = activeView === view.key;
                  return (
                    <ActionControl
                      key={view.key}
                      type="button"
                      className={active ? "active" : ""}
                      aria-pressed={active}
                      disabled={submitting}
                      onClick={() => setActiveView(view.key)}
                    >
                      <span>{view.label}</span>
                      <strong>{view.count}</strong>
                    </ActionControl>
                  );
                })}
              </nav>

              {activeView === "sharing" ? (
              <div className="privacy-wallet-layout single">
                <Card variant="review" className="stack privacy-wallet-panel">
                  <div className="privacy-panel-header">
                    <div>
                      <h3>People who can see your details</h3>
                      <p className="muted-text">Stop sharing as soon as the visit or job is complete.</p>
                    </div>
                    <StatusLabel tone={activeOwnedGrants.length > 0 ? "warning" : "success"}>
                      {activeOwnedGrants.length > 0 ? "Active sharing" : "Shared by you"}
                    </StatusLabel>
                  </div>

                  {listLoading ? <Skeleton lines={3} /> : null}
                  {!listLoading && !listError && activeOwnedGrants.length === 0 ? (
                    <EmptyState
                      title={grantsCursor ? "No active shares in these results" : "No active contact shares"}
                      body={grantsCursor ? "Load more shares to check the rest." : "When you share contact details, you can review and stop access here."}
                    />
                  ) : null}
                  <div className="privacy-person-list" aria-label="Active contact sharing">
                    {activeOwnedGrants.map((grant) => (
                      <Card key={grant.id} as="article" variant="record" className="stack">
                        <PersonSummary userId={grant.granteeUserId} profile={profilesByUserId[grant.granteeUserId]} compact />
                        <p className="privacy-card-detail">Can see: {fieldList(grant.grantedFields)}</p>
                        <p className="privacy-card-detail">{grant.expiresAt ? `Ends ${formatDate(grant.expiresAt)}` : "Ends when you stop sharing"}</p>
                        {revokeGrantId === grant.id ? (
                          <form className="stack privacy-action-form" onSubmit={(event) => void onRevoke(event, grant)}>
                            <p>They’ll lose access to the details in this share.</p>
                            <Field label="Reason for stopping" hint="Enter at least 3 characters." error={revokeError}>
                              <TextInput value={revokeReason} onChange={(event) => { setRevokeReason(event.target.value); setRevokeError(null); }} readOnly={submitting} />
                            </Field>
                            <div className="job-mobile-actions">
                              <Button type="submit" variant="danger" disabled={submitting}>
                                {submitting ? "Stopping sharing..." : "Stop sharing"}
                              </Button>
                              <Button type="button" variant="ghost" disabled={submitting} onClick={() => setRevokeGrantId("")}>Keep sharing</Button>
                            </div>
                          </form>
                        ) : (
                          <div><Button type="button" variant="secondary" disabled={submitting} onClick={() => {
                            setRevokeGrantId(grant.id);
                            setRevokeReason("");
                            setRevokeError(null);
                          }}>Review and stop sharing</Button></div>
                        )}
                      </Card>
                    ))}
                  </div>
                  {grantsCursor ? (
                    <div><Button type="button" variant="secondary" disabled={listLoading || submitting} onClick={() => void loadMoreGrants()}>Load more shares</Button></div>
                  ) : null}
                </Card>
              </div>
              ) : null}

              {activeView === "requests" ? (
              <div className="privacy-wallet-layout single">
                <Card variant="review" className="stack privacy-wallet-panel">
                  <div className="privacy-panel-header">
                    <div>
                      <h3>Requests to see your details</h3>
                      <p className="muted-text">Approve only the details needed for the visit or job.</p>
                    </div>
                    <StatusLabel tone={pendingIncomingRequests.length > 0 ? "warning" : "success"}>
                      {pendingIncomingRequests.length} pending
                    </StatusLabel>
                  </div>

                  {listLoading ? <Skeleton lines={3} /> : null}
                  {!listLoading && !listError && pendingIncomingRequests.length === 0 ? (
                    <EmptyState
                      title={requestsCursor ? "No pending requests in these results" : "No pending requests"}
                      body={requestsCursor ? "Load more requests to check the rest." : "When someone asks for contact details, you can share or decline here."}
                    />
                  ) : null}
                  {renderPendingRequests(pendingIncomingRequests)}
                  {moreRequests}
                </Card>
              </div>
              ) : null}

              {activeView === "ask" ? (
              <Card variant="action" className="stack privacy-next-action">
                <div>
                  <h3>Request contact details</h3>
                  <p className="muted-text">Request only the details you need from a connection.</p>
                </div>
                <div className="privacy-request-grid">
                  <form className="stack" onSubmit={onRequestAccess}>
                    <Field label="Who" hint="Select the person whose details you need">
                      <SelectInput value={requestConnectionId} onChange={(e) => setRequestConnectionId(e.target.value)} required>
                        <option value="">Select connected person...</option>
                        {connectionPeople.map((item) => (
                          <option key={item.connectionId} value={item.connectionId}>{memberOptionLabel(item.memberId)}</option>
                        ))}
                      </SelectInput>
                    </Field>
                    <Field label="Why" hint="Explain the reason for needing these details">
                      <TextInput value={requestPurpose} onChange={(e) => setRequestPurpose(e.target.value)} placeholder="e.g. Address for the visit" required minLength={3} />
                    </Field>
                    <fieldset className="check-fieldset">
                      <legend className="field-label">Details to request</legend>
                      <span className="field-hint">Details you need for the job or visit</span>
                      <div className="check-grid privacy-check-grid">
                        {CONSENT_FIELDS.map((field) => (
                          <label key={field} className="privacy-check-option">
                            <CheckboxInput type="checkbox" checked={requestFields.includes(field)} onChange={() => setRequestFields((prev) => toggleFieldSelection(prev, field))} />
                            <span>{CONSENT_FIELD_LABELS[field]}</span>
                          </label>
                        ))}
                      </div>
                    </fieldset>
                    <Button type="submit" disabled={busy || requestFields.length === 0 || requestConnectionId.length === 0}>
                      {submitting ? "Sending request..." : "Request contact details"}
                    </Button>
                  </form>
                  <div className="privacy-helper-panel">
                    <strong>Before you request</strong>
                    <span>They choose what to share. You can withdraw your request while it’s pending.</span>
                  </div>
                </div>
                {pendingOutgoingRequests.length > 0 ? (
                  <div className="stack">
                    <h4>Requests you sent</h4>
                    {renderPendingRequests(pendingOutgoingRequests)}
                  </div>
                ) : null}
                {moreRequests}
                {activeSharedWithMe.length > 0 ? (
                  <div className="privacy-person-list">
                    <h4>People who shared with you</h4>
                    {activeSharedWithMe.map((grant) => (
                      <Card key={grant.id} as="article" variant="record" className="stack">
                        <PersonSummary userId={grant.ownerUserId} profile={profilesByUserId[grant.ownerUserId]} compact />
                        <span className="privacy-card-detail">Shared with you: {fieldList(grant.grantedFields)}</span>
                      </Card>
                    ))}
                  </div>
                ) : null}
              </Card>
              ) : null}

              {activeView === "history" ? (
              <>
              <div className="grid two privacy-secondary-grid" style={{ alignItems: "start" }}>
                <Card variant="summary" className="stack">
                  <h3 style={{ fontFamily: "var(--font-display)" }}>Check if a detail is shared</h3>
                  <p className="muted-text" style={{ fontSize: "0.9rem" }}>Choose a person and a detail to check whether they’ve shared it with you.</p>
                  <form className="stack" onSubmit={onCanView}>
                    <Field label="Connected person">
                      <SelectInput value={checkConnectionId} disabled={busy} onChange={(e) => { setCheckResult(null); setCheckConnectionId(e.target.value); }} required>
                        <option value="">Select connection...</option>
                        {connectionPeople.map((item) => (
                          <option key={item.connectionId} value={item.connectionId}>{memberOptionLabel(item.memberId)}</option>
                        ))}
                      </SelectInput>
                    </Field>
                    <Field label="Contact detail">
                      <SelectInput value={checkField} disabled={busy} onChange={(e) => { setCheckResult(null); setCheckField(e.target.value as ConsentField); }}>
                        {CONSENT_FIELDS.map((field) => <option key={field} value={field}>{CONSENT_FIELD_LABELS[field]}</option>)}
                      </SelectInput>
                    </Field>
                    <Button type="submit" variant="ghost" disabled={busy || checkConnectionId.length === 0}>
                      {submitting ? "Checking sharing..." : "Check access"}
                    </Button>
                    {checkResult !== null && (
                      <Banner tone={checkResult ? "success" : "info"}>
                        {checkResult ? "This person has shared this detail with you." : "This detail isn’t shared with you."}
                      </Banner>
                    )}
                  </form>
                </Card>
              </div>

              <div className="stack" style={{ gap: "var(--spacing-3xl)", marginTop: "var(--spacing-xl)" }}>
                <div>
                  <h3 style={{ fontFamily: "var(--font-display)", marginBottom: "var(--spacing-md)" }}>Request history</h3>
                  {listLoading ? (
                    <Skeleton lines={3} />
                  ) : requests.length > 0 ? (
                    <>
                      <DataTable ariaLabel="Access requests" columns={requestColumns} data={requests} />
                      {moreRequests}
                    </>
                  ) : (
                    <EmptyState title="No detail requests" body="Requests to share contact details will appear here." />
                  )}
                </div>

                <div>
                  <h3 style={{ fontFamily: "var(--font-display)", marginBottom: "var(--spacing-md)" }}>Sharing history</h3>
                  {listLoading ? (
                    <Skeleton lines={3} />
                  ) : grants.length > 0 ? (
                    <>
                      <DataTable ariaLabel="Contact sharing history" columns={grantColumns} data={grants} />
                      {grantsCursor ? (
                        <div style={{ display: "flex", justifyContent: "center", marginTop: "var(--spacing-md)" }}>
                          <Button type="button" variant="secondary" onClick={() => void loadMoreGrants()}>Load more sharing history</Button>
                        </div>
                      ) : null}
                    </>
                  ) : (
                    <EmptyState title="No sharing history" body="Records of shared contact details will appear here." />
                  )}
                </div>
              </div>
              </>
              ) : null}

            </div>
          </RequireSession>
        </div>
      </section>
    </PageShell>
  );
}
