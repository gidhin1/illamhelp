import type { JSX } from "react";
import {
  contactRequestStatusLabel, contactShareStatus, formatContactDecisionTime, validateStopSharingReason
} from "@illamhelp/shared-types";

import {
  AccessRequestRecord, ApiRequestError, AuthenticatedUser, canViewConsent, ConnectionRecord,
  CONSENT_FIELDS, ConsentField, ConsentGrantRecord, formatDate, getProfileByUserId, grantConsent,
  listConnections,
  listConsentGrantsPage, listConsentRequestsPage, ProfileRecord, requestConsentAccess, resolveConsentRequest, revokeConsent
} from "../api";

import {
  shouldForceSignOut, asError
} from "../utils";

import { CONSENT_FIELD_LABELS } from "../constants";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppState, Pressable, ScrollView, Text, View } from "react-native";
import { useAppStyles } from "../theme-context";
import { AppButton, Banner, CardSurface, InputField, SectionCard, SkeletonCard } from "../components";

type ConsentView = "sharing" | "requests" | "ask" | "history";
type Review = { id: string; action: "grant" | "decline" | "withdraw" };
type Person = Pick<ProfileRecord, "displayName" | "city" | "area" | "serviceCategories">;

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
  const [connections, setConnections] = useState<ConnectionRecord[]>([]);
  const [profilesByUserId, setProfilesByUserId] = useState<Record<string, Person | null>>({});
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
  const [canViewResult, setCanViewResult] = useState<boolean | null>(null);
  const currentUserId = user.publicUserId;
  const [activeView, setActiveView] = useState<ConsentView>("sharing");
  const acceptedConnections = useMemo(
    () => connections.filter((connection) => connection.status === "accepted"),
    [connections]
  );
  const connectionPeople = useMemo(
    () =>
      acceptedConnections.map((connection) => ({
        connectionId: connection.id,
        memberId:
          connection.userAId === currentUserId ? connection.userBId : connection.userAId
      })),
    [acceptedConnections, currentUserId]
  );
  const personName = useCallback(
    (userId: string): string => profilesByUserId[userId]?.displayName || `Member ${userId}`,
    [profilesByUserId]
  );
  const personMeta = useCallback(
    (userId: string): string => {
      const profile = profilesByUserId[userId];
      if (!profile) return `Member ${userId}`;
      return [
        [profile.city, profile.area].filter(Boolean).join(", "),
        profile.serviceCategories.slice(0, 2).join(", ")
      ].filter(Boolean).join(" · ");
    },
    [profilesByUserId]
  );
  const fieldsText = useCallback(
    (fields: ConsentField[]): string => fields.map((field) => CONSENT_FIELD_LABELS[field]).join(", "),
    []
  );

  useEffect(() => {
    const ids = Array.from(
      new Set([
        ...connectionPeople.map((connection) => connection.memberId),
        ...requests.flatMap((request) => [request.requesterUserId, request.ownerUserId]),
        ...grants.flatMap((grant) => [grant.ownerUserId, grant.granteeUserId])
      ])
    ).filter((userId) => !Object.hasOwn(profilesByUserId, userId));
    if (ids.length === 0) return;

    let cancelled = false;
    void (async () => {
      const entries = await Promise.all(
        ids.map(async (userId) => {
          try {
            const { displayName, city, area, serviceCategories } = await getProfileByUserId(userId, accessToken);
            return [userId, { displayName, city, area, serviceCategories }] as const;
          } catch {
            // Blocked members can still appear in history. Retry only on refresh.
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
  const privacyViews = useMemo(
    () => [
      { key: "sharing" as const, label: "Shared by you", count: activeOwnedGrants.length },
      { key: "requests" as const, label: "Requests", count: pendingIncomingRequests.length },
      { key: "ask" as const, label: "Request details", count: pendingSentRequests.length },
      { key: "history" as const, label: "History", count: requests.length + grants.length }
    ],
    [activeOwnedGrants.length, pendingSentRequests.length, grants.length, pendingIncomingRequests.length, requests.length]
  );
  const load = useCallback(async (): Promise<void> => {
    const current = ++revision.current;
    setLoading(true);
    setError(null);
    setSuccess(null);
    setCanViewResult(null);
    setNow(Date.now());
    try {
      const [requestPage, grantPage, connectionRows] = await Promise.all([
        listConsentRequestsPage(accessToken),
        listConsentGrantsPage(accessToken),
        listConnections(accessToken)
      ]);
      if (current !== revision.current) return;
      setProfilesByUserId({});
      setRequests(requestPage.items);
      setRequestsCursor(requestPage.nextCursor);
      setGrants(grantPage.items);
      setGrantsCursor(grantPage.nextCursor);
      setConnections(connectionRows);
    } catch (requestError) {
      if (current !== revision.current) return;
      const message = asError(requestError, "Couldn’t load contact sharing. Refresh and try again.");
      setError(message);
      if (shouldForceSignOut(message)) {
        onSessionInvalid();
      }
    } finally {
      if (current === revision.current) setLoading(false);
    }
  }, [accessToken, onSessionInvalid]);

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

  useEffect(() => {
    if (!writing.current) void load();
    const subscription = AppState.addEventListener("change", state => {
      if (state === "active" && !writing.current) void load();
    });
    return () => {
      ++revision.current;
      subscription.remove();
    };
  }, [load]);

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
      if (requestError instanceof ApiRequestError && requestError.status === 409) {
        chooseReview(null);
        setRevokeGrantId("");
        setRevokeReason("");
        setRequests([]);
        setRequestsCursor(null);
        setGrants([]);
        setGrantsCursor(null);
        await load();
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
      setCanViewResult(result.allowed);
    });
  };

  const busy = loading || submitting;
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
              accessibilityLabel={`${view.label}, ${view.count}`}
              accessibilityState={{ selected }}
              testID={`consent-view-${view.key}`}
            >
              <Text style={[styles.privacyTaskTabLabel, selected ? styles.privacyTaskTabLabelSelected : null]}>
                {view.label}
              </Text>
              <Text style={[styles.privacyTaskTabCount, selected ? styles.privacyTaskTabCountSelected : null]}>
                {view.count}
              </Text>
            </Pressable>
          );
        })}
      </View>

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
            <Text style={styles.dataMeta}>{personMeta(grant.granteeUserId)}</Text>
            <Text style={styles.dataMeta}>Can see: {fieldsText(grant.grantedFields)}</Text>
            <Text style={styles.dataMeta}>{grant.expiresAt ? `Ends ${formatDate(grant.expiresAt)}` : "Ends when you stop sharing"}</Text>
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
        {grantsCursor ? <AppButton label="Load more shares" variant="secondary" disabled={busy} onPress={() => void loadMore("grants")} /> : null}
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
        <Text style={styles.fieldLabel}>Choose person</Text>
        <View style={styles.roleRow}>
          {connectionPeople.length === 0 ? (
            <Text style={styles.cardBodyMuted}>No accepted connections yet.</Text>
          ) : null}
          {connectionPeople.map((item) => (
            <Pressable
              key={item.connectionId}
              style={[
                styles.roleChip,
                requestConnectionId === item.connectionId ? styles.roleChipSelected : null
              ]}
              onPress={() => {
                if (item.connectionId !== requestConnectionId) {
                  setRequestConnectionId(item.connectionId);
                  setRequestPurpose("");
                  setRequestFields(["phone"]);
                }
              }}
              disabled={busy}
              testID={`consent-request-owner-${item.memberId}`}
              accessibilityRole="radio"
              accessibilityLabel={`Request details from ${personName(item.memberId)}`}
              aria-checked={requestConnectionId === item.connectionId}
            >
              <Text
                style={[
                  styles.roleChipLabel,
                  requestConnectionId === item.connectionId ? styles.roleChipLabelSelected : null
                ]}
              >
                {personName(item.memberId)}
              </Text>
            </Pressable>
          ))}
        </View>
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
          disabled={busy || !requestFields.length || !requestConnectionId || requestPurpose.trim().length < 3}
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
        {activeSharedWithMe.length === 0 ? (
          <Text style={styles.cardBodyMuted}>No contact details are shared with you right now.</Text>
        ) : null}
        {activeSharedWithMe.map((grant) => (
          <View key={grant.id} style={styles.dataRow}>
            <Text style={styles.dataTitle}>{personName(grant.ownerUserId)}</Text>
            <Text style={styles.dataMeta}>{personMeta(grant.ownerUserId)}</Text>
            <Text style={styles.dataMeta}>Member ID: {grant.ownerUserId}</Text>
            <Text style={styles.dataMeta}>Shared with you: {fieldsText(grant.grantedFields)}</Text>
          </View>
        ))}
      </SectionCard>
      </>
      ) : null}

      {activeView === "history" ? (
      <>
      <SectionCard title="Check if a detail is shared">
        <Text style={styles.fieldLabel}>Connected person</Text>
        <View style={styles.roleRow}>
          {connectionPeople.map((item) => (
            <Pressable
              key={`check-${item.connectionId}`}
              style={[
                styles.roleChip,
                canViewConnectionId === item.connectionId ? styles.roleChipSelected : null
              ]}
              onPress={() => {
                setCanViewConnectionId(item.connectionId);
                setCanViewResult(null);
              }}
              disabled={busy}
              testID={`consent-can-view-owner-${item.memberId}`}
              accessibilityRole="radio"
              accessibilityLabel={`Check sharing for ${personName(item.memberId)}`}
              aria-checked={canViewConnectionId === item.connectionId}
            >
              <Text
                style={[
                  styles.roleChipLabel,
                  canViewConnectionId === item.connectionId ? styles.roleChipLabelSelected : null
                ]}
              >
                {personName(item.memberId)}
              </Text>
            </Pressable>
          ))}
        </View>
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
          disabled={busy || canViewConnectionId.length === 0}
          testID="consent-can-view-submit"
        />
        {canViewResult !== null ? (
          <Banner
            tone={canViewResult ? "success" : "info"}
            message={
              canViewResult
                ? "This person has shared this detail with you."
                : "This detail isn’t shared with you."
            }
            testID={canViewResult ? "consent-can-view-allowed-banner" : "consent-can-view-denied-banner"}
          />
        ) : null}
      </SectionCard>

      <SectionCard title="Recent requests and sharing">
        {loading ? <SkeletonCard /> : null}
        {!loading && requests.length === 0 && grants.length === 0 ? (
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
        {grants.map((grant) => (
          <View key={grant.id} style={styles.dataRow}>
            <Text style={styles.dataTitle}>Shared details · {contactShareStatus(grant, now)}</Text>
            <Text style={styles.dataMeta}>
              {personName(grant.ownerUserId)} shared with {personName(grant.granteeUserId)}
            </Text>
            <Text style={styles.dataMeta}>
              {personMeta(grant.granteeUserId)}
            </Text>
            <Text style={styles.dataMeta}>
              Details: {grant.grantedFields.map((field) => CONSENT_FIELD_LABELS[field]).join(", ")}
            </Text>
            <Text style={styles.dataMeta}>Shared {formatDate(grant.grantedAt)}</Text>
            {grant.revokedAt && <Text style={styles.dataMeta}>Stopped {formatContactDecisionTime(grant.revokedAt)}</Text>}
          </View>
        ))}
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
