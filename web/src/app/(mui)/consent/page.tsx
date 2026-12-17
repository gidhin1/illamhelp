"use client";

import {
  contactRequestStatusLabel, contactShareStatus, formatContactDecisionTime, formatShareEnd, formatUiError, validateStopSharingReason
} from "@illamhelp/shared-types";
import { ActionControl, CheckboxInput } from "@illamhelp/ui-web";
import { Dialog } from "@illamhelp/ui-web/dialog";

import Link from "next/link";
import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ColumnDef } from "@tanstack/react-table";

import { PageShell } from "@/components/PageShell";
import { contactAccessChanged, useContactMembers } from "@/lib/contact-members";
import { PersonSummary } from "@/components/PersonSummary";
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
  canViewConsent,
  CONSENT_FIELDS,
  ConsentField,
  ConsentGrantRecord,
  grantConsent,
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
  const currentUserId = user?.publicUserId ?? null;
  const { people: connectionPeople, page: peoplePage, pager } = useContactMembers(accessToken, currentUserId);
  const names = useMemo(() => new Map(connectionPeople.map(person => [person.memberId, person.name])), [connectionPeople]);
  function person(id: string) {
    const label = id === currentUserId ? "You" : names.get(id) || "Member";
    return <PersonSummary userId={id} label={label} meta="" compact />;
  }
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
  const requestPerson = connectionPeople.find(item => item.connectionId === requestConnectionId);
  const checkPerson = connectionPeople.find(item => item.connectionId === checkConnectionId);
  const [checkField, setCheckField] = useState<ConsentField>("phone");
  const [checkResult, setCheckResult] = useState<{ allowed: boolean; checkedAt: string } | null>(null);
  const [activeView, setActiveView] = useState<PrivacyView>("sharing");

  const [submitting, setSubmitting] = useState(false);

  // Discard late history pages, mutations and access checks from before a reset.
  const generation = useRef(0);
  const loadConsentData = useCallback(async (changed = false): Promise<void> => {
    generation.current += 1;
    const read = generation.current;
    setRequests([]);
    setRequestsCursor(null);
    setGrants([]);
    setGrantsCursor(null);
    setRequestConnectionId("");
    setRequestPurpose("");
    setRequestFields(["phone"]);
    setCheckConnectionId("");
    setCheckField("phone");
    setCheckResult(null);
    setGrantRequestId("");
    setGrantPurpose("");
    setGrantExpiresAt("");
    setGrantFields(["phone"]);
    setDecision(null);
    setDecisionError(null);
    setRevokeGrantId("");
    setRevokeReason("");
    setRevokeError(null);
    setSubmitting(false);
    setActionError(changed ? "This request has changed. Check your history for the latest status." : null);
    setActionSuccess(null);
    setListLoading(true);
    setListError(null);
    if (!accessToken) return;
    try {
      const [requestPage, grantPage] = await Promise.all([
        listConsentRequestsPage(accessToken),
        listConsentGrantsPage(accessToken)
      ]);
      if (generation.current !== read) return;
      setRequests(requestPage.items);
      setRequestsCursor(requestPage.nextCursor);
      setGrants(grantPage.items);
      setGrantsCursor(grantPage.nextCursor);
    } catch (requestError) {
      if (generation.current === read) setListError(formatUiError(requestError, "Couldn’t load contact sharing. Refresh and try again."));
    } finally {
      if (generation.current === read) setListLoading(false);
    }
  }, [accessToken]);

  function refresh(changed = false) {
    pager.cancel();
    void pager.load();
    void loadConsentData(changed);
  }

  async function loadConnections(more: boolean) {
    const read = generation.current;
    await pager.load(more);
    if (read === generation.current && contactAccessChanged(pager.snapshot().error)) refresh(true);
  }

  const loadMoreRequests = async (): Promise<void> => {
    if (!accessToken || !requestsCursor || listLoading || submitting) return;
    const read = generation.current;
    setListLoading(true);
    setListError(null);
    try {
      const page = await listConsentRequestsPage(accessToken, requestsCursor);
      if (generation.current !== read) return;
      setRequests((previous) => [...previous, ...page.items]);
      setRequestsCursor(page.nextCursor);
    } catch (requestError) {
      if (generation.current !== read) return;
      if (contactAccessChanged(requestError)) return refresh(true);
      setListError(formatUiError(requestError, "Couldn’t load more requests. Try again."));
    } finally {
      if (generation.current === read) setListLoading(false);
    }
  };

  const loadMoreGrants = async (): Promise<void> => {
    if (!accessToken || !grantsCursor || listLoading || submitting) return;
    const read = generation.current;
    setListLoading(true);
    setListError(null);
    try {
      const page = await listConsentGrantsPage(accessToken, grantsCursor);
      if (generation.current !== read) return;
      setGrants((previous) => [...previous, ...page.items]);
      setGrantsCursor(page.nextCursor);
    } catch (requestError) {
      if (generation.current !== read) return;
      if (contactAccessChanged(requestError)) return refresh(true);
      setListError(formatUiError(requestError, "Couldn’t load more shares. Try again."));
    } finally {
      if (generation.current === read) setListLoading(false);
    }
  };

  useEffect(() => {
    void loadConsentData();
    return () => { generation.current++; };
  }, [loadConsentData]);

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
        partial: !!grantsCursor, count: activeOwnedGrants.length
      },
      {
        key: "requests" as const,
        label: "Requests to you",
        partial: !!requestsCursor, count: pendingIncomingRequests.length
      },
      {
        key: "ask" as const,
        label: "Request details",
        partial: !!requestsCursor, count: pendingOutgoingRequests.length
      },
      {
        key: "history" as const,
        label: "History",
        partial: !!requestsCursor || !!grantsCursor, count: requests.length + grants.length
      }
    ],
    [activeOwnedGrants.length, pendingOutgoingRequests.length, grants.length, pendingIncomingRequests.length, requests.length, requestsCursor, grantsCursor]
  );

  function fieldList(fields: ConsentField[]): string {
    return fields.map((field) => CONSENT_FIELD_LABELS[field]).join(", ");
  }

  const withSubmission = async <T,>(action: () => Promise<T>, apply: (result: T) => void, showError = setActionError): Promise<void> => {
    if (submitting || listLoading) return;
    const read = generation.current;
    setSubmitting(true);
    setActionError(null);
    setActionSuccess(null);
    try {
      const result = await action();
      if (generation.current === read) apply(result);
    } catch (requestError) {
      if (generation.current !== read) return;
      if (contactAccessChanged(requestError)) return refresh(true);
      showError(formatUiError(requestError, "We couldn’t confirm the update. Try again with the same choices."));
    } finally {
      if (generation.current === read) setSubmitting(false);
    }
  };

  const onRequestAccess = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (!accessToken) return;
    if (requestPurpose.trim().length < 3 || requestPurpose.trim().length > 200) {
      setActionError("Explain why you need these details in 3 to 200 characters.");
      return;
    }
    await withSubmission(async () => {
      if (!requestPerson) throw new Error("Select a connected person first.");
      return requestConsentAccess(
        {
          ownerUserId: requestPerson.memberId,
          connectionId: requestPerson.connectionId,
          requestedFields: requestFields,
          purpose: requestPurpose.trim()
        },
        accessToken
      );
    }, created => {
      setRequests((previous) => [created, ...previous.filter((item) => item.id !== created.id)]);
      setActionSuccess(created.status === "pending" ? "Contact request sent." : "This request has already been resolved. Check History.");
      setRequestPurpose("");
      setRequestConnectionId("");
    });
  };

  const busy = submitting || listLoading;
  const morePeople = (
    <div className="stack" aria-live="polite">
      {peoplePage.loading && <p className="muted-text">Loading connections…</p>}
      {peoplePage.error ? (
        <>
          <Banner tone="error">{formatUiError(peoplePage.error, "Couldn’t load connections. Try again.")}</Banner>
          <Button type="button" variant="secondary" disabled={busy} onClick={() => void loadConnections(Boolean(peoplePage.nextCursor))}>
            Retry connections
          </Button>
        </>
      ) : peoplePage.nextCursor ? (
        <Button type="button" variant="secondary" disabled={busy || peoplePage.loading} onClick={() => void loadConnections(true)}>
          Load more connections
        </Button>
      ) : peoplePage.loaded && !connectionPeople.length ? <p className="muted-text">Connect with someone in People first.</p> : null}
    </div>
  );
  const declining = decision?.ownerUserId === currentUserId;
  const decisionLabel = declining ? "Decline request" : "Withdraw request";
  const otherMember = decision && (declining ? decision.requesterUserId : decision.ownerUserId);

  const confirmDecision = async (): Promise<void> => {
    if (!accessToken || !decision) return;
    setDecisionError(null);
    await withSubmission(() => resolveConsentRequest(decision.id, declining ? "decline" : "withdraw", accessToken), result => {
      setRequests((previous) => previous.map((request) => request.id === result.id ? result : request));
      if (grantRequestId === result.id) setGrantRequestId("");
      setDecision(null);
      setActionSuccess(declining ? "Request declined." : "Request withdrawn.");
    }, setDecisionError);
  };

  const onGrant = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (!accessToken) return;
    if (grantPurpose.trim().length < 3 || grantPurpose.trim().length > 200) {
      setActionError("Explain why you’re sharing these details in 3 to 200 characters.");
      return;
    }
    await withSubmission(async () => {
      const expiresAt = toOptionalIsoString(grantExpiresAt);
      if (grantExpiresAt.trim() && (!expiresAt || Date.parse(expiresAt) <= Date.now())) {
        throw new Error("Choose a future end date and time, or leave it blank.");
      }
      return grantConsent(
        grantRequestId.trim(),
        {
          grantedFields: grantFields,
          purpose: grantPurpose.trim(),
          expiresAt
        },
        accessToken
      );
    }, grant => {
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
    await withSubmission(() => revokeConsent(grant.id, { reason: revokeReason.trim() }, accessToken), updated => {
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
      if (!checkPerson) throw new Error("Select a connected person first.");
      return canViewConsent(
        { ownerUserId: checkPerson.memberId, field: checkField },
        accessToken
      );
    }, result => {
      setCheckResult({ allowed: result.allowed, checkedAt: new Date().toISOString() });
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
          {person(row.original.requesterUserId)}
          <span className="muted-text">asked to view details from</span>
          {person(row.original.ownerUserId)}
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
      cell: ({ row }) => formatContactDecisionTime(row.original.createdAt),
    }
  ];

  const grantColumns: ColumnDef<ConsentGrantRecord>[] = [
    {
      accessorKey: "status",
      header: "Status",
      cell: ({ row }) => {
        const status = contactShareStatus(row.original, now);
        return (
          <div className="privacy-decision-status">
            <StatusLabel tone={status === "active" ? "success" : "neutral"}>{status}</StatusLabel>
            <span className="muted-text">{formatShareEnd(row.original, now)}</span>
            {status === "revoked" && row.original.ownerUserId === currentUserId && row.original.revokeReason && (
              <span>Reason for stopping: {row.original.revokeReason}</span>
            )}
          </div>
        );
      },
    },
    {
      id: "parties",
      header: "People",
      cell: ({ row }) => (
        <div className="stack" style={{ gap: "8px" }}>
          {person(row.original.granteeUserId)}
          <span className="muted-text">received details from</span>
          {person(row.original.ownerUserId)}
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
      cell: ({ row }) => formatContactDecisionTime(row.original.grantedAt),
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
              {person(member)}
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
              <Button type="button" variant="ghost" disabled={busy} onClick={() => refresh()}>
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
                  {person(otherMember)}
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
                      {!listError && !listLoading && (!view.partial || view.count > 0) && (
                        <strong>{view.count}{view.partial ? " loaded" : ""}</strong>
                      )}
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
                    {!listLoading && !listError && activeOwnedGrants.length > 0 && (
                      <StatusLabel tone="warning">Active sharing</StatusLabel>
                    )}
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
                        {person(grant.granteeUserId)}
                        <p className="privacy-card-detail">Can see: {fieldList(grant.grantedFields)}</p>
                        <p className="privacy-card-detail">{grant.purpose}</p>
                        <p className="muted-text">{formatShareEnd(grant, now)}</p>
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
                    {!listLoading && !listError && pendingIncomingRequests.length > 0 && (
                      <StatusLabel tone="warning">{pendingIncomingRequests.length} pending{requestsCursor ? " in these results" : ""}</StatusLabel>
                    )}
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
                      <SelectInput value={requestConnectionId} disabled={busy || !connectionPeople.length} onChange={(e) => setRequestConnectionId(e.target.value)} required>
                        <option value="">Select connected person...</option>
                        {connectionPeople.map((item) => (
                          <option key={item.connectionId} value={item.connectionId}>{item.label}</option>
                        ))}
                      </SelectInput>
                    </Field>
                    {morePeople}
                    <Field label="Why" hint="Explain the reason for needing these details">
                      <TextInput value={requestPurpose} onChange={(e) => setRequestPurpose(e.target.value)} placeholder="e.g. Address for the visit" required minLength={3} maxLength={200} />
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
                    <Button type="submit" disabled={busy || requestFields.length === 0 || !requestPerson}>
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
                        {person(grant.ownerUserId)}
                        <span className="privacy-card-detail">Shared with you: {fieldList(grant.grantedFields)}</span>
                        <p className="privacy-card-detail">{grant.purpose}</p>
                        <p className="muted-text">{formatShareEnd(grant, now)}</p>
                        <Link href={`/profile/${encodeURIComponent(grant.ownerUserId)}`}>View shared details</Link>
                      </Card>
                    ))}
                  </div>
                ) : null}
                {grantsCursor && <div>
                  <Button type="button" variant="secondary" disabled={busy} onClick={() => void loadMoreGrants()}>
                    Load more shares
                  </Button>
                </div>}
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
                      <SelectInput value={checkConnectionId} disabled={busy || !connectionPeople.length} onChange={(e) => { setCheckResult(null); setCheckConnectionId(e.target.value); }} required>
                        <option value="">Select connection...</option>
                        {connectionPeople.map((item) => (
                          <option key={item.connectionId} value={item.connectionId}>{item.label}</option>
                        ))}
                      </SelectInput>
                    </Field>
                    {morePeople}
                    <Field label="Contact detail">
                      <SelectInput value={checkField} disabled={busy} onChange={(e) => { setCheckResult(null); setCheckField(e.target.value as ConsentField); }}>
                        {CONSENT_FIELDS.map((field) => <option key={field} value={field}>{CONSENT_FIELD_LABELS[field]}</option>)}
                      </SelectInput>
                    </Field>
                    <Button type="submit" variant="ghost" disabled={busy || !checkPerson}>
                      {submitting ? "Checking sharing..." : "Check access"}
                    </Button>
                    {checkPerson && checkResult !== null && (
                      <Banner tone={checkResult.allowed ? "success" : "info"}>
                        <span>{checkResult.allowed ? "This person has shared this detail with you." : "This detail isn’t shared with you."}</span>
                        {" "}<time dateTime={checkResult.checkedAt}>Checked {formatContactDecisionTime(checkResult.checkedAt)}</time>
                      </Banner>
                    )}
                  </form>
                </Card>
              </div>

              <div className="stack" style={{ gap: "var(--spacing-3xl)", marginTop: "var(--spacing-xl)" }}>
                <div>
                  <h3 style={{ fontFamily: "var(--font-display)", marginBottom: "var(--spacing-md)" }}>Request history</h3>
                  {listLoading && !requests.length ? (
                    <Skeleton lines={3} />
                  ) : requests.length > 0 ? (
                    <>
                      <DataTable ariaLabel="Access requests" columns={requestColumns} data={requests} manualPagination />
                      {moreRequests}
                    </>
                  ) : listError ? null : (
                    <EmptyState title="No detail requests" body="Requests to share contact details will appear here." />
                  )}
                </div>

                <div>
                  <h3 style={{ fontFamily: "var(--font-display)", marginBottom: "var(--spacing-md)" }}>Sharing history</h3>
                  {listLoading && !grants.length ? (
                    <Skeleton lines={3} />
                  ) : grants.length > 0 ? (
                    <>
                      <DataTable ariaLabel="Contact sharing history" columns={grantColumns} data={grants} manualPagination />
                      {grantsCursor ? (
                        <div style={{ display: "flex", justifyContent: "center", marginTop: "var(--spacing-md)" }}>
                          <Button type="button" variant="secondary" disabled={busy} onClick={() => void loadMoreGrants()}>Load more sharing history</Button>
                        </div>
                      ) : null}
                    </>
                  ) : listError ? null : (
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
