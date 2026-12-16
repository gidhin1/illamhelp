import type { JSX } from "react";
import {
  PeoplePager, contactRequestStatusLabel, contactShareStatus, formatContactDecisionTime, formatShareEnd, validateStopSharingReason
} from "@illamhelp/shared-types";

import {
  AccessRequestRecord, ApiRequestError, AuthenticatedUser, canViewConsent,
  CONSENT_FIELDS, ConsentField, ConsentGrantRecord, formatDate, grantConsent,
  relationshipPage,
  listConsentGrantsPage, listConsentRequestsPage, requestConsentAccess, resolveConsentRequest, revokeConsent
} from "../api";

import {
  shouldForceSignOut, asError
} from "../utils";

import { watchContactSharing } from "../contact-refresh";
import { contactPeople, ownerStopReason } from "../member-details";
import { CONSENT_FIELD_LABELS } from "../constants";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { useAppStyles } from "../theme-context";
import { AppButton, Banner, CardSurface, InputField, SectionCard, SkeletonCard } from "../components";

type ConsentView = "sharing" | "requests" | "ask" | "history";
type Review = { id: string; action: "grant" | "decline" | "withdraw" };

function toOptionalIsoString(value: string): string | undefined {
  if (!value.trim()) return undefined;
  const normalized = value.includes("T") ? value : value.replace(" ", "T");
  const date = new Date(normalized);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

export function ConsentScreen({
  accessToken,
  user,
  onSessionInvalid
}: {
  accessToken: string;
  user: AuthenticatedUser;
  onSessionInvalid: () => void;
}): JSX.Element {
  const styles = useAppStyles();
  const scroll = useRef<ScrollView>(null);
  const writing = useRef(false);
  const revision = useRef(0);
  const [requests, setRequests] = useState<AccessRequestRecord[]>([]);
  const [grants, setGrants] = useState<ConsentGrantRecord[]>([]);
  const [requestsCursor, setRequestsCursor] = useState<string | null>(null);
  const [grantsCursor, setGrantsCursor] = useState<string | null>(null);
  const people = useMemo(() => new PeoplePager(
    (cursor, signal) => relationshipPage("accepted", accessToken, cursor, signal), row => row.id
  ), [accessToken]);
  const accepted = useSyncExternalStore(people.subscribe, people.snapshot, people.snapshot);
  const [loaded, setLoaded] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [action, setAction] = useState<"request" | "review" | "revoke" | "check" | null>(null);
  const submitting = action !== null;

  const [requestConnectionId, setRequestConnectionId] = useState("");
  const [requestPurpose, setRequestPurpose] = useState("");
  const [requestFields, setRequestFields] = useState<ConsentField[]>(["phone"]);

  const [review, setReview] = useState<Review | null>(null);
  const [grantPurpose, setGrantPurpose] = useState("");
  const [grantExpiresAt, setGrantExpiresAt] = useState("");
  const [grantFields, setGrantFields] = useState<ConsentField[]>([]);

  const [revokeGrantId, setRevokeGrantId] = useState("");
  const [revokeReason, setRevokeReason] = useState("");
  const [revokeError, setRevokeError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(timer);
  }, []);

  const [canViewConnectionId, setCanViewConnectionId] = useState("");
  const [canViewField, setCanViewField] = useState<ConsentField>("phone");
  const [canViewResult, setCanViewResult] = useState<{ allowed: boolean; checkedAt: string } | null>(null);
  const currentUserId = user.publicUserId;
  const [activeView, setActiveView] = useState<ConsentView>("sharing");
  const connectionPeople = useMemo(() => contactPeople(accepted.items, currentUserId), [accepted.items, currentUserId]);
  const labels = useMemo(() => new Map(connectionPeople.map(person => [person.memberId, person.label])), [connectionPeople]);
  const personName = (id: string) => id === currentUserId ? `You (@${id})` : labels.get(id) ?? `@${id}`;
  useEffect(() => {
    if (accepted.error && shouldForceSignOut(accepted.error.message)) onSessionInvalid();
  }, [accepted.error, onSessionInvalid]);
  const fieldsText = useCallback(
    (fields: ConsentField[]): string => fields.map((field) => CONSENT_FIELD_LABELS[field]).join(", "),
    []
  );

  const pendingIncomingRequests = useMemo(
    () =>
      requests.filter(
        (request) => request.status === "pending" && request.ownerUserId === currentUserId
      ),
    [requests, currentUserId]
  );
  const activeOwnedGrants = useMemo(
    () => grants.filter((grant) => contactShareStatus(grant, now) === "active" && grant.ownerUserId === currentUserId),
    [grants, currentUserId, now]
  );
  const pendingSentRequests = requests.filter(
    (request) => request.status === "pending" && request.requesterUserId === currentUserId
  );
  const activeSharedWithMe = useMemo(
    () => grants.filter((grant) => contactShareStatus(grant, now) === "active" && grant.granteeUserId === currentUserId),
    [grants, currentUserId, now]
  );
  const privacyViews = [
    { key: "sharing", label: "Shared by you", count: grantsCursor ? null : activeOwnedGrants.length },
    { key: "requests", label: "Requests", count: requestsCursor ? null : pendingIncomingRequests.length },
    { key: "ask", label: "Request details", count: requestsCursor ? null : pendingSentRequests.length },
    { key: "history", label: "History", count: requestsCursor || grantsCursor ? null : requests.length + grants.length }
  ] as const;
  const load = useCallback(async (): Promise<void> => {
    const current = ++revision.current;
    setLoading(true);
    setLoaded(false);
    setError(null);
    setSuccess(null);
    setReview(null);
    setRevokeGrantId("");
    setRevokeReason("");
    setRequestConnectionId("");
    setCanViewConnectionId("");
    void people.load();
    setCanViewResult(null);
    setNow(Date.now());
    try {
      const [requestPage, grantPage] = await Promise.all([
        listConsentRequestsPage(accessToken),
        listConsentGrantsPage(accessToken)
      ]);
      if (current !== revision.current) return;
      setLoaded(true);
      setRequests(requestPage.items);
      setRequestsCursor(requestPage.nextCursor);
      setGrants(grantPage.items);
      setGrantsCursor(grantPage.nextCursor);
    } catch (requestError) {
      if (current !== revision.current) return;
      setRequests([]);
      setRequestsCursor(null);
      setGrants([]);
      setGrantsCursor(null);
      const message = asError(requestError, "Couldn’t load contact sharing. Refresh and try again.");
      setError(message);
      if (shouldForceSignOut(message)) {
        onSessionInvalid();
      }
    } finally {
      if (current === revision.current) setLoading(false);
    }
  }, [accessToken, onSessionInvalid, people]);

  const loadMore = async (section: "requests" | "grants"): Promise<void> => {
    const cursor = section === "requests" ? requestsCursor : grantsCursor;
    if (!cursor || loading || writing.current) return;
    const current = ++revision.current;
    setLoading(true);
    setError(null);
    try {
      if (section === "requests") {
        const page = await listConsentRequestsPage(accessToken, cursor);
        if (current !== revision.current) return;
        setRequests((previous) => [...previous, ...page.items]);
        setRequestsCursor(page.nextCursor);
      } else {
        const page = await listConsentGrantsPage(accessToken, cursor);
        if (current !== revision.current) return;
        setGrants((previous) => [...previous, ...page.items]);
        setGrantsCursor(page.nextCursor);
      }
    } catch (requestError) {
      if (current !== revision.current) return;
      const message = asError(requestError, `Couldn’t load more ${section}. Try again.`);
      setError(message);
      if (shouldForceSignOut(message)) onSessionInvalid();
    } finally {
      if (current === revision.current) setLoading(false);
    }
  };

  const currentLoad = useRef<typeof load | null>(null);
  useEffect(() => {
    currentLoad.current = load;
    const stop = watchContactSharing(people, load, () => writing.current);
    return () => {
      ++revision.current;
      currentLoad.current = null;
      stop();
    };
  }, [load, people]);

  const toggleRequestField = (field: ConsentField): void => {
    setRequestFields((previous) =>
      previous.includes(field)
        ? previous.filter((item) => item !== field)
        : [...previous, field]
    );
  };

  const toggleGrantField = (field: ConsentField): void => {
    setGrantFields((previous) =>
      previous.includes(field) ? previous.filter((item) => item !== field) : [...previous, field]
    );
  };

  const chooseReview = (next: Review | null, fields: ConsentField[] = []) => {
    setReview(next);
    setGrantFields(fields);
    setGrantPurpose("");
    setGrantExpiresAt("");
  };

  const runAction = async (name: NonNullable<typeof action>, submit: () => Promise<void>, showError = setError): Promise<void> => {
    if (writing.current || loading) return;
    writing.current = true;
    setAction(name);
    setError(null);
    setSuccess(null);
    setCanViewResult(null);
    try {
      await submit();
    } catch (requestError) {
      if (requestError instanceof ApiRequestError && [403, 404, 409].includes(requestError.status)) {
        chooseReview(null);
        setRevokeGrantId("");
        setRevokeReason("");
        setRequests([]);
        setRequestsCursor(null);
        setGrants([]);
        setGrantsCursor(null);
        // The command has finished. Recover with the current credentials even
        // if the token rotated while the original request was in progress.
        writing.current = false;
        await currentLoad.current?.();
        setError(error => error ?? "This request has changed. Check your history for the latest status.");
        return;
      }
      const message = asError(requestError, "We couldn’t confirm this action. Check History or try again with the same details.");
      showError(message);
      if (shouldForceSignOut(message)) {
        onSessionInvalid();
      }
    } finally {
      writing.current = false;
      setAction(null);
    }
  };

  const onRequestAccess = async (): Promise<void> => {
    await runAction("request", async () => {
      const selectedConnection = connectionPeople.find(
        (connection) => connection.connectionId === requestConnectionId
      );
      if (!selectedConnection) {
        throw new Error("Choose a connected person first.");
      }
      const created = await requestConsentAccess(
        {
          ownerUserId: selectedConnection.memberId,
          connectionId: selectedConnection.connectionId,
          requestedFields: requestFields,
          purpose: requestPurpose.trim()
        },
        accessToken
      );
      setRequests((previous) => [created, ...previous.filter(item => item.id !== created.id)]);
      setRequestConnectionId("");
      setRequestPurpose("");
      setRequestFields(["phone"]);
      setSuccess(created.status === "pending" ? "Contact request sent." :
        "This request has already been resolved. Check History.");
    });
  };

  const onResolve = async (request: AccessRequestRecord, decision: "decline" | "withdraw"): Promise<void> => {
    await runAction("review", async () => {
      const updated = await resolveConsentRequest(request.id, decision, accessToken);
      setRequests(previous => previous.map(item => item.id === updated.id ? updated : item));
      chooseReview(null);
      setSuccess(decision === "decline" ? "Request declined." : "Request withdrawn.");
    });
  };

  const onGrant = async (request: AccessRequestRecord): Promise<void> => {
    await runAction("review", async () => {
      const payload: {
        grantedFields: ConsentField[];
        purpose: string;
        expiresAt?: string;
      } = {
        grantedFields: grantFields,
        purpose: grantPurpose.trim()
      };
      if (grantExpiresAt.trim()) {
        const expiry = toOptionalIsoString(grantExpiresAt);
        if (!expiry || Date.parse(expiry) <= Date.now()) throw new Error("Choose a future end date and time, or leave it blank.");
        payload.expiresAt = expiry;
      }
      const grant = await grantConsent(request.id, payload, accessToken);
      setGrants((previous) => [grant, ...previous.filter(item => item.id !== grant.id)]);
      setRequests((previous) =>
        previous.map((item) =>
          item.id === request.id ? { ...item, status: "approved", resolvedAt: grant.grantedAt } : item
        )
      );
      chooseReview(null);
      setSuccess(contactShareStatus(grant, Date.now()) === "active" ?
        "Contact details shared." : "This share is no longer active.");
    });
  };

  const onRevoke = async (grant: ConsentGrantRecord): Promise<void> => {
    const validationError = validateStopSharingReason(revokeReason);
    setRevokeError(validationError);
    if (validationError) return;
    if (contactShareStatus(grant, Date.now()) !== "active") {
      setNow(Date.now());
      return;
    }
    await runAction("revoke", async () => {
      const updated = await revokeConsent(grant.id, { reason: revokeReason.trim() }, accessToken);
      setGrants((previous) => previous.map((item) => item.id === updated.id ? updated : item));
      setRevokeGrantId("");
      setRevokeReason("");
      setSuccess("Contact sharing stopped.");
    }, setRevokeError);
  };

  const onCanView = async (): Promise<void> => {
    await runAction("check", async () => {
      const selectedConnection = connectionPeople.find(
        (connection) => connection.connectionId === canViewConnectionId
      );
      if (!selectedConnection) {
        throw new Error("Choose a connected person first.");
      }
      const result = await canViewConsent(
        {
          ownerUserId: selectedConnection.memberId,
          field: canViewField
        },
        accessToken
      );
      setCanViewResult({ allowed: result.allowed, checkedAt: new Date().toISOString() });
    });
  };

  const busy = loading || submitting;
  const choosePerson = (mode: "request" | "check") => {
    const request = mode === "request";
    const selectedId = request ? requestConnectionId : canViewConnectionId;
    return (
      <>
        <Text style={styles.fieldLabel}>Connected person</Text>
        {accepted.loaded && !accepted.items.length && !accepted.nextCursor && !accepted.error ? (
          <Text style={styles.cardBodyMuted}>No accepted connections yet.</Text>
        ) : null}
        <View style={styles.roleRow}>
          {connectionPeople.map(item => {
            const selected = selectedId === item.connectionId;
            return (
              <Pressable key={item.connectionId} style={[styles.roleChip, { minWidth: 0, maxWidth: "100%", borderRadius: 12 }, selected && styles.roleChipSelected]}
                disabled={busy} accessibilityRole="radio" aria-checked={selected}
                accessibilityLabel={`${request ? "Request details from" : "Check sharing for"} ${item.label}`}
                testID={`consent-${request ? "request" : "can-view"}-owner-${item.memberId}`}
                onPress={() => {
                  if (request && !selected) {
                    setRequestConnectionId(item.connectionId);
                    setRequestPurpose("");
                    setRequestFields(["phone"]);
                  } else if (!request) {
                    setCanViewConnectionId(item.connectionId);
                    setCanViewResult(null);
                  }
                }}
              >
                <Text style={[styles.roleChipLabel, { flexShrink: 1 }, selected && styles.roleChipLabelSelected]}>{item.label}</Text>
              </Pressable>
            );
          })}
        </View>
        {accepted.loading && <Text style={styles.cardBodyMuted}>Loading connections…</Text>}
        {accepted.error && <Banner tone="error" message={asError(accepted.error, "Couldn’t load connections. Try again.")} />}
        {(accepted.nextCursor || accepted.error) && (
          <AppButton label={accepted.error ? "Retry connections" : "Load more connections"} variant="secondary"
            testID="consent-load-more-connections" disabled={busy || accepted.loading}
            onPress={() => void people.load(!!accepted.nextCursor)} />
        )}
      </>
    );
  };
  const moreShares = grantsCursor ? (
    <AppButton label="Load more shares" variant="secondary" disabled={busy}
      onPress={() => void loadMore("grants")} testID="consent-load-more-shares" />
  ) : null;
  const moreRequests = requestsCursor ? (
    <AppButton label="Load more requests" variant="secondary" disabled={busy}
      onPress={() => void loadMore("requests")} testID="consent-load-more-requests" />
  ) : null;

  const requestCard = (request: AccessRequestRecord) => {
    const incoming = request.ownerUserId === currentUserId;
    const other = personName(incoming ? request.requesterUserId : request.ownerUserId);
    const decision = incoming ? "decline" : "withdraw";
    const label = incoming ? "Decline request" : "Withdraw request";
    const active = review?.id === request.id ? review.action : null;
    const confirming = active === decision;
    const sharing = active === "grant";
    return (
      <CardSurface key={request.id} variant="review" style={active ? styles.reviewCardSelected : undefined}>
        <Text style={styles.dataTitle}>{other}</Text>
        <Text style={styles.cardBody}>{fieldsText(request.requestedFields)}</Text>
        <Text style={styles.cardBodyMuted}>{request.purpose}</Text>
        <Text style={styles.dataMeta}>{incoming ? "Received" : "Sent"} {formatDate(request.createdAt)}</Text>
        {confirming ? (
          <>
            <Text style={styles.cardBody}>
              {incoming ? `Decline this request from ${other}? You won’t share any details.`
                : `Withdraw your request to ${other}? They won’t be able to approve it.`}
            </Text>
            <AppButton label={label} loading={action === "review"} disabled={busy}
              onPress={() => void onResolve(request, decision)}
              testID={`consent-${decision}-confirm`} />
            <AppButton label="Keep request" variant="ghost" disabled={busy}
              onPress={() => chooseReview(null)} testID={`consent-${decision}-cancel`} />
          </>
        ) : (
          <>
            {incoming && (
              <AppButton label={sharing ? "Close review" : "Review details"} variant="secondary"
                expanded={sharing} disabled={busy}
                accessibilityLabel={`${sharing ? "Close review" : "Review request"} from ${other}`}
                testID={`consent-grant-request-${request.id}`}
                onPress={() => sharing ? chooseReview(null) :
                  chooseReview({ id: request.id, action: "grant" }, request.requestedFields)} />
            )}
            {sharing && (
              <>
                <Text style={styles.fieldLabel}>Choose what to share</Text>
                <View style={styles.roleRow}>
                  {request.requestedFields.map((field) => (
                    <Pressable
                      key={field}
                      style={[styles.roleChip, grantFields.includes(field) ? styles.roleChipSelected : null]}
                      onPress={() => toggleGrantField(field)}
                      disabled={busy}
                      accessibilityRole="checkbox"
                      accessibilityLabel={`Share ${CONSENT_FIELD_LABELS[field]}`}
                      aria-checked={grantFields.includes(field)}
                    >
                      <Text style={[styles.roleChipLabel, grantFields.includes(field) ? styles.roleChipLabelSelected : null]}>
                        {CONSENT_FIELD_LABELS[field]}
                      </Text>
                    </Pressable>
                  ))}
                </View>
                <InputField label="Why are you sharing?" value={grantPurpose} onChangeText={setGrantPurpose}
                  maxLength={200} placeholder="Arrange a visit" testID="consent-grant-purpose" />
                <InputField label="End date and time (optional)" value={grantExpiresAt}
                  onChangeText={setGrantExpiresAt} placeholder="YYYY-MM-DD HH:mm" testID="consent-grant-expires-at" />
                <Text style={styles.cardBodyMuted}>
                  Use your local time. Leave blank to share until you stop. If you edit these details, this person can see the changes.
                </Text>
                <AppButton label={action === "review" ? "Sharing details…" : "Share selected details"}
                  onPress={() => void onGrant(request)} disabled={busy || !grantFields.length || grantPurpose.trim().length < 3}
                  testID="consent-grant-submit" />
              </>
            )}
            <AppButton label={label} accessibilityLabel={`${label} ${incoming ? "from" : "to"} ${other}`}
              variant={incoming ? "ghost" : "secondary"} disabled={busy}
              onPress={() => chooseReview({ id: request.id, action: decision })}
              testID={`consent-${decision}-${request.id}`} />
          </>
        )}
      </CardSurface>
    );
  };

  useEffect(() => {
    if (error || success) scroll.current?.scrollTo({ y: 0, animated: false });
  }, [error, success]);

  return (
    <ScrollView
      ref={scroll}
      contentContainerStyle={styles.screenScroll}
      testID="consent-scroll"
      automaticallyAdjustKeyboardInsets
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
    >
      <View style={styles.screenHeader}>
        <Text style={styles.pill}>Privacy</Text>
        <Text style={styles.screenTitle} accessibilityRole="header">Contact sharing</Text>
        <Text style={styles.screenSubtitle}>
          You decide who sees your details and for how long.
        </Text>
      </View>

      {error ? <Banner tone="error" message={error} testID="consent-error-banner" /> : null}
      {success ? <Banner tone="success" message={success} testID="consent-success-banner" /> : null}

      <View style={styles.privacyTaskTabs} accessibilityRole="tablist">
        {privacyViews.map((view) => {
          const selected = activeView === view.key;
          const count = loaded ? view.count : null;
          return (
            <Pressable
              key={view.key}
              style={[styles.privacyTaskTab, selected ? styles.privacyTaskTabSelected : null]}
              onPress={() => {
                if (activeView !== view.key) {
                  chooseReview(null);
                  setRevokeGrantId("");
                  setCanViewResult(null);
                  setSuccess(null);
                  setActiveView(view.key);
                }
              }}
              disabled={submitting}
              accessibilityRole="tab"
              accessibilityLabel={count === null ? view.label : `${view.label}, ${count}`}
              accessibilityState={{ selected }}
              testID={`consent-view-${view.key}`}
            >
              <Text style={[styles.privacyTaskTabLabel, selected ? styles.privacyTaskTabLabelSelected : null]}>
                {view.label}
              </Text>
              {count !== null && <Text style={[styles.privacyTaskTabCount, selected ? styles.privacyTaskTabCountSelected : null]}>
                {count}
              </Text>}
            </Pressable>
          );
        })}
      </View>

      {!loaded && !loading ? (
        <AppButton label="Retry contact sharing" variant="secondary" disabled={busy} onPress={() => void load()} />
      ) : null}
      {activeView === "sharing" ? (
      <View style={styles.stackSmall}>
        <Text style={styles.cardTitle} accessibilityRole="header">People who can see your details</Text>
        <Text style={styles.cardBodyMuted}>Stop sharing as soon as the job or visit is complete.</Text>
        {loading ? <SkeletonCard /> : null}
        {!loading && !error && activeOwnedGrants.length === 0 ? (
          <Text style={styles.cardBodyMuted}>
            {grantsCursor ? "No active shares in these results. Load more shares to check the rest." : "No active contact shares."}
          </Text>
        ) : null}
        {activeOwnedGrants.map((grant) => (
          <CardSurface key={grant.id} variant="review">
            <Text style={styles.dataTitle}>{personName(grant.granteeUserId)}</Text>
            <Text style={styles.cardBody}>{grant.purpose}</Text>
            <Text style={styles.dataMeta}>Can see: {fieldsText(grant.grantedFields)}</Text>
            <Text style={styles.dataMeta}>{formatShareEnd(grant, now)}</Text>
            {revokeGrantId === grant.id ? (
              <View style={styles.stackSmall}>
                <Text style={styles.cardBody}>They’ll lose access to the details in this share.</Text>
                <InputField label="Reason for stopping" value={revokeReason} onChangeText={(reason) => {
                  setRevokeReason(reason);
                  setRevokeError(null);
                }} maxLength={300} testID="consent-revoke-reason" />
                <Text style={styles.cardBodyMuted}>Enter at least 3 characters.</Text>
                {revokeError ? <Banner tone="error" message={revokeError} testID="consent-revoke-error" /> : null}
                <AppButton label={action === "revoke" ? "Stopping sharing..." : "Stop sharing"} onPress={() => void onRevoke(grant)} disabled={busy} testID="consent-revoke-submit" />
                <AppButton label="Keep sharing" variant="ghost" disabled={submitting} onPress={() => setRevokeGrantId("")} testID="consent-revoke-cancel" />
              </View>
            ) : (
              <AppButton label="Review and stop sharing" variant="secondary" disabled={submitting} onPress={() => {
                setRevokeGrantId(grant.id);
                setRevokeReason("");
                setRevokeError(null);
              }} testID={`consent-revoke-grant-${grant.id}`} />
            )}
          </CardSurface>
        ))}
        {moreShares}
      </View>
      ) : null}

      {activeView === "requests" ? (
      <View style={styles.stackSmall}>
        <Text style={styles.cardTitle} accessibilityRole="header">Requests to see your details</Text>
        <Text style={styles.cardBodyMuted}>Approve only the contact details needed for the job or visit.</Text>
        {!loading && !error && !pendingIncomingRequests.length && (
          <Text style={styles.cardBodyMuted}>
            {requestsCursor ? "No pending requests on this page. Load more to check earlier requests." : "No pending requests for you."}
          </Text>
        )}
        {pendingIncomingRequests.map(requestCard)}
        {loading ? <SkeletonCard /> : moreRequests}
      </View>
      ) : null}

      {activeView === "ask" ? (
      <>
      <SectionCard
        title="Request contact details"
        subtitle="Request only the details you need for the job or visit."
      >
        {choosePerson("request")}
        <InputField
          label="Why you need this"
          value={requestPurpose}
          onChangeText={setRequestPurpose}
          maxLength={200}
          placeholder="e.g. Address for the visit"
          testID="consent-request-purpose"
        />
        <View style={styles.roleRow}>
          {CONSENT_FIELDS.map((field) => (
            <Pressable
              key={field}
              style={[
                styles.roleChip,
                requestFields.includes(field) ? styles.roleChipSelected : null
              ]}
              onPress={() => toggleRequestField(field)}
              disabled={busy}
              accessibilityRole="checkbox"
              accessibilityLabel={`Request ${CONSENT_FIELD_LABELS[field]}`}
              aria-checked={requestFields.includes(field)}
            >
              <Text
                style={[
                  styles.roleChipLabel,
                  requestFields.includes(field) ? styles.roleChipLabelSelected : null
                ]}
              >
                {CONSENT_FIELD_LABELS[field]}
              </Text>
            </Pressable>
          ))}
        </View>
        <AppButton
          label={action === "request" ? "Sending request..." : "Request contact details"}
          onPress={() => {
            void onRequestAccess();
          }}
          disabled={busy || !requestFields.length || !connectionPeople.some(p => p.connectionId === requestConnectionId) || requestPurpose.trim().length < 3}
          testID="consent-request-submit"
        />
      </SectionCard>

      {(pendingSentRequests.length > 0 || requestsCursor) && (
        <View style={styles.stackSmall}>
          <Text style={styles.cardTitle} accessibilityRole="header">Requests you sent</Text>
          {pendingSentRequests.map(requestCard)}
          {moreRequests}
        </View>
      )}

      <SectionCard title="People who shared with you">
        {loaded && activeSharedWithMe.length === 0 ? (
          <Text style={styles.cardBodyMuted}>
            {grantsCursor ? "No shares for you in these results. Load more shares to check earlier ones." : "No contact details are shared with you right now."}
          </Text>
        ) : null}
        {activeSharedWithMe.map((grant) => (
          <View key={grant.id} style={styles.dataRow}>
            <Text style={styles.dataTitle}>{personName(grant.ownerUserId)}</Text>
            <Text style={styles.cardBody}>{grant.purpose}</Text>
            <Text style={styles.dataMeta}>{formatShareEnd(grant, now)}</Text>
            <Text style={styles.dataMeta}>Shared with you: {fieldsText(grant.grantedFields)}</Text>
          </View>
        ))}
        {moreShares}
      </SectionCard>
      </>
      ) : null}

      {activeView === "history" ? (
      <>
      <SectionCard title="Check if a detail is shared">
        {choosePerson("check")}
        <View style={styles.roleRow}>
          {CONSENT_FIELDS.map((field) => (
            <Pressable
              key={field}
              style={[styles.roleChip, canViewField === field ? styles.roleChipSelected : null]}
              onPress={() => {
                setCanViewField(field);
                setCanViewResult(null);
              }}
              disabled={busy}
              testID={`consent-can-view-field-${field}`}
              accessibilityRole="radio"
              accessibilityLabel={`Check ${CONSENT_FIELD_LABELS[field]} sharing`}
              aria-checked={canViewField === field}
            >
              <Text
                style={[
                  styles.roleChipLabel,
                  canViewField === field ? styles.roleChipLabelSelected : null
                ]}
              >
                {CONSENT_FIELD_LABELS[field]}
              </Text>
            </Pressable>
          ))}
        </View>
        <AppButton
          label={action === "check" ? "Checking sharing..." : "Check access"}
          onPress={() => {
            void onCanView();
          }}
          disabled={busy || !connectionPeople.some(p => p.connectionId === canViewConnectionId)}
          testID="consent-can-view-submit"
        />
        {canViewResult && connectionPeople.some(p => p.connectionId === canViewConnectionId) ? (
          <Banner
            tone={canViewResult.allowed ? "success" : "info"}
            message={`${canViewResult.allowed ? "Shared" : "Not shared"} when checked · ${formatContactDecisionTime(canViewResult.checkedAt)}`}
            testID={canViewResult.allowed ? "consent-can-view-allowed-banner" : "consent-can-view-denied-banner"}
          />
        ) : null}
      </SectionCard>

      <SectionCard title="Recent requests and sharing">
        {loading ? <SkeletonCard /> : null}
        {loaded && requests.length === 0 && grants.length === 0 && !requestsCursor && !grantsCursor ? (
          <Text style={styles.cardBodyMuted}>No contact sharing records yet.</Text>
        ) : null}
        {requests.map((request) => (
          <View key={request.id} style={styles.dataRow} testID={`consent-history-request-${request.id}`}>
            <Text style={styles.dataTitle}>Request · {contactRequestStatusLabel(request.status)}</Text>
            <Text style={styles.dataMeta}>
              {request.ownerUserId === currentUserId
                ? `From ${personName(request.requesterUserId)}` : `To ${personName(request.ownerUserId)}`}
            </Text>
            <Text style={styles.dataMeta}>{fieldsText(request.requestedFields)}</Text>
            <Text style={styles.dataMeta}>{request.purpose}</Text>
            <Text style={styles.dataMeta}>Sent {formatDate(request.createdAt)}</Text>
            {request.resolvedAt && (
              <Text style={styles.dataMeta}>{contactRequestStatusLabel(request.status)} {formatContactDecisionTime(request.resolvedAt)}</Text>
            )}
          </View>
        ))}
        {moreRequests}
        {grants.map((grant) => {
          const reason = ownerStopReason(grant, currentUserId);
          return (
            <View key={grant.id} style={styles.dataRow} testID={`consent-history-grant-${grant.id}`}>
              <Text style={styles.dataTitle}>Shared details · {contactShareStatus(grant, now)}</Text>
              <Text style={styles.dataMeta}>
                {personName(grant.ownerUserId)} shared with {personName(grant.granteeUserId)}
              </Text>
              <Text style={styles.cardBody}>{grant.purpose}</Text>
              <Text style={styles.dataMeta}>
                Details: {grant.grantedFields.map((field) => CONSENT_FIELD_LABELS[field]).join(", ")}
              </Text>
              <Text style={styles.dataMeta}>Shared {formatDate(grant.grantedAt)}</Text>
              <Text style={styles.dataMeta}>{formatShareEnd(grant, now)}</Text>
              {reason && <Text style={styles.cardBody}>Your reason for stopping · {reason}</Text>}
            </View>
          );
        })}
        {grantsCursor ? (
          <AppButton
            label="Load more sharing history"
            onPress={() => {
              void loadMore("grants");
            }}
            variant="secondary"
            disabled={busy}
            testID="consent-load-more-grants"
          />
        ) : null}
        <AppButton
          label={loading ? "Refreshing..." : "Refresh contact sharing"}
          onPress={() => {
            void load();
          }}
          variant="ghost"
          disabled={busy}
          testID="consent-refresh"
        />
      </SectionCard>
      </>
      ) : null}
    </ScrollView>
  );
}
