import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useListPosition } from "../navigation/useListPosition";
import { AppState, ScrollView, Text, View } from "react-native";
import { CONNECTION_REQUEST_UNCONFIRMED, connectionRequestResult, PeoplePager, relationshipSections,
  SAFETY_COPY, type PeopleMode, type DirectoryMember, type RelationshipSection } from "@illamhelp/shared-types";
import { acceptConnection, blockConnection, declineConnection, formatDate, listPublicApprovedMediaPage, relationshipPage,
  requestConnection, searchPeople, type AuthenticatedUser, type PeopleRelationship, type PublicMediaAssetRecord } from "../api";
import { AppButton, Banner, CardSurface, InputField, SectionCard, StatusLabel } from "../components";
import { MediaPreviewList } from "../MediaPreviewList";
import { SafetyActions } from "../SafetyActions";
import { useAppStyles } from "../theme-context";
import { asError, shouldForceSignOut } from "../utils";

type Actions = {
  token: string; readToken: () => string; active: boolean; revision: number; mutation: number; busy: boolean;
  act: (action: "request" | "accept" | "decline" | "withdraw" | "block", id: string) => Promise<void>;
  profile: (handle: string) => void;
  blocked: () => void;
  invalid: () => void;
};

function useSessionError(error: Error | null, invalid: () => void) {
  useEffect(() => { if (error && shouldForceSignOut(error)) invalid(); }, [error, invalid]);
}

const idleDirectory = new PeoplePager<DirectoryMember>(async () => ({ items: [], nextCursor: null }), member => member.userId);

function Directory({ mode, ...actions }: Actions & { mode: PeopleMode }) {
  const styles = useAppStyles();
  const workers = mode === "workers";
  const [q, setQ] = useState("");
  const [area, setArea] = useState("");
  const [widerArea, setWiderArea] = useState("");
  const [pager, setPager] = useState<PeoplePager<DirectoryMember> | null>(null);
  const [invalid, setInvalid] = useState(false);
  const { readToken, revision, mutation } = actions;
  const store = pager ?? idleDirectory;
  const page = useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot);
  useSessionError(page.error, actions.invalid);
  useEffect(() => () => pager?.cancel(), [pager, mutation, actions.active]);
  useEffect(() => {
    if (pager && actions.active) void pager.load(false, pager.pages);
  }, [pager, revision, mutation, actions.active]);
  const edit = (setter: (v: string) => void, v: string) => { setter(v); setPager(null); setInvalid(false); };
  const submit = () => {
    if (!q.trim() && !(workers && area.trim())) { setInvalid(true); return; }
    const filters = { q, area, widerArea: workers && area.trim() ? widerArea : "" };
      setPager(new PeoplePager((cursor, signal) => searchPeople(mode, filters, readToken(), cursor, signal), member => member.userId));
  };
  return <SectionCard title={workers ? "Find a worker" : "Find a person"}>
    <InputField label={workers ? "Service offered" : "Find a person"} value={q} maxLength={120}
      placeholder={workers ? "e.g. Plumbing" : "Name or member ID"} onChangeText={v => edit(setQ, v)}
      onSubmitEditing={submit} returnKeyType="search" testID="connections-target-user-id" />
    <InputField label="City or area (optional)" value={area} maxLength={120} onChangeText={v => edit(setArea, v)} />
    {workers && area.trim() ? <InputField label="Also include this area (optional)" value={widerArea} maxLength={120} onChangeText={v => edit(setWiderArea, v)} /> : null}
    {invalid ? <Banner tone="error" message={workers ? "Enter a service or area." : "Enter a name or member ID."} testID="connections-search-error" /> : null}
    <AppButton label={page.loading ? "Searching…" : workers ? "Find workers" : "Search people"} disabled={page.loading} onPress={submit} testID="connections-search-submit" />
    {page.error ? <Banner tone="error" message={asError(page.error, "Search again to refresh the results.")} /> : null}
    {pager && page.loaded && !page.nextCursor && !page.items.length ? <Text style={styles.cardBodyMuted}>{workers ? "No workers found. Try another service or area." : "No people found. Try another name or member ID."}</Text> : null}
    {pager && page.items.map(m => <CardSurface key={m.userId} variant="record">
      <Text style={styles.dataTitle}>{m.displayName}</Text><Text style={styles.dataMeta}>Member ID: {m.userId}</Text>
      <Text style={styles.dataMeta}>{[m.locationLabel, ...m.serviceCategories].filter(Boolean).join(" · ")}</Text>
      <AppButton label="View profile" variant="secondary" onPress={() => actions.profile(m.userId)} testID={`connections-match-discover-${m.userId}`} />
      {m.action === "connect" ? <AppButton label="Send request" disabled={actions.busy} onPress={() => void actions.act("request", m.userId)} testID={`connections-match-request-${m.userId}`} /> : null}
      {m.action === "respond" && m.invitationId ? <>
        <AppButton label="Accept request" disabled={actions.busy} onPress={() => void actions.act("accept", m.invitationId!)} />
        <AppButton label="Decline request" variant="secondary" disabled={actions.busy} onPress={() => void actions.act("decline", m.invitationId!)} />
      </> : null}
      {m.action === "requested" || m.action === "connected" ? <StatusLabel tone={m.action === "connected" ? "success" : "neutral"} label={m.action === "connected" ? "Connected" : "Request sent"} /> : null}
      <SafetyActions accessToken={actions.token} onSessionInvalid={actions.invalid} disabled={actions.busy}
        subjectType="member" subjectId={m.userId} label="Report member"
        block={{ userId: m.userId, name: m.displayName, onBlocked: actions.blocked }} />
    </CardSurface>)}
    {pager && page.nextCursor ? <AppButton label="Show more matches" variant="secondary" disabled={page.loading} onPress={() => void pager.load(true)} /> : null}
  </SectionCard>;
}

function ProfileMedia({ handle, token, invalid }: { handle: string; token: string; invalid: () => void }) {
  const styles = useAppStyles();
  const [items, setItems] = useState<PublicMediaAssetRecord[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, retry] = useState(0);
  useLayoutEffect(() => {
    let revision = 0;
    const read = async (active: boolean) => {
      const current = ++revision;
      setItems(null);
      setError(null);
      if (!active) return;
      try {
        const page = await listPublicApprovedMediaPage(handle, token);
        if (current === revision) setItems(page.items.filter(m => m.purpose === "profile"));
      } catch (cause) {
        if (current !== revision) return;
        setError(asError(cause, "Couldn’t load photos and videos. Try again."));
        if (shouldForceSignOut(cause)) invalid();
      }
    };
    void read(AppState.currentState == null || AppState.currentState === "active");
    const subscription = AppState.addEventListener("change", state => void read(state === "active"));
    return () => { revision++; subscription.remove(); };
  }, [handle, token, invalid, attempt]);
  if (error) return <>
    <Banner tone="error" message={error} />
    <AppButton label="Retry loading media" variant="secondary" onPress={() => retry(n => n + 1)} />
  </>;
  if (!items) return <Text accessibilityLiveRegion="polite" style={styles.cardBodyMuted}>Loading photos and videos…</Text>;
  return <MediaPreviewList items={items} emptyText="No approved profile media yet." testID={`connections-profile-media-${handle}`}
    reporting={{ accessToken: token, onSessionInvalid: invalid }} deferVideo />;
}

function RelationshipCard({ row, section, me, ...actions }: Actions & { row: PeopleRelationship; section: RelationshipSection; me: string }) {
  const styles = useAppStyles();
  const [confirm, setConfirm] = useState(false);
  const [showMedia, setShowMedia] = useState(false);
  const handle = row.userAId === me ? row.userBId : row.userAId;
  return <CardSurface variant={section === "incoming" ? "review" : "record"}>
    <Text style={styles.dataTitle}>{row.displayName}</Text><Text style={styles.dataMeta}>Member ID: {handle}</Text>
    <Text style={styles.dataMeta}>{[row.locationLabel, ...row.serviceCategories].filter(Boolean).join(" · ")}</Text>
    <Text style={styles.dataMeta}>Requested {formatDate(row.requestedAt)}</Text>
    {section === "accepted" ? <>
      <AppButton label={showMedia ? "Hide profile media" : "View profile media"} variant="secondary" onPress={() => setShowMedia(!showMedia)} />
      {showMedia && actions.active && <ProfileMedia handle={handle} token={actions.token} invalid={actions.invalid} />}
    </> : <Text style={styles.cardBodyMuted}>Approved profile media becomes available after you connect.</Text>}
    {confirm ? <>
      <Text style={styles.dataTitle}>Block {row.displayName}?</Text>
      <Text style={styles.cardBody}>{SAFETY_COPY.block}</Text>
      <Text style={styles.cardBodyMuted}>{SAFETY_COPY.blockAdvice}</Text>
      <AppButton label="Block person" disabled={actions.busy} onPress={() => void actions.act("block", row.id)} testID={`connections-confirm-block-${row.id}`} />
      <AppButton label="Keep connection" variant="ghost" onPress={() => setConfirm(false)} testID="connections-keep" />
    </> : <>
      {section === "incoming" ? <AppButton label="Accept request" disabled={actions.busy} onPress={() => void actions.act("accept", row.invitationId)} testID={`connections-accept-${row.id}`} /> : null}
      {section !== "accepted" ? <AppButton label={section === "sent" ? "Withdraw request" : "Decline request"} variant="secondary" disabled={actions.busy}
        onPress={() => void actions.act(section === "sent" ? "withdraw" : "decline", row.invitationId)} testID={`connections-decline-${row.id}`} /> : null}
      <AppButton label="View profile" variant="secondary" onPress={() => actions.profile(handle)} testID={`connections-profile-${handle}`} />
      <SafetyActions accessToken={actions.token} onSessionInvalid={actions.invalid} subjectType="interaction"
        subjectId={row.id} label={section === "accepted" ? "Report connection" : "Report invitation"} />
      <AppButton label={`Block ${row.displayName}`} variant="ghost" disabled={actions.busy} onPress={() => setConfirm(true)} testID={`connections-block-${row.id}`} />
    </>}
  </CardSurface>;
}

function Group({ section, title, me, ...actions }: Actions & { section: RelationshipSection; title: string; me: string }) {
  const styles = useAppStyles();
  const { readToken, revision, mutation } = actions;
  const pager = useMemo(() => new PeoplePager((cursor, signal) => relationshipPage(section, readToken(), cursor, signal), r => r.id), [section, readToken]);
  const page = useSyncExternalStore(pager.subscribe, pager.snapshot, pager.snapshot);
  useSessionError(page.error, actions.invalid);
  useEffect(() => () => pager.cancel(), [pager, mutation, actions.active]);
  useEffect(() => {
    if (actions.active) void pager.load(false, pager.pages);
  }, [pager, revision, mutation, actions.active]);
  return <SectionCard title={title}>
    {page.loading && !page.loaded ? <Text accessibilityLiveRegion="polite" style={styles.cardBodyMuted}>Loading {title.toLowerCase()}…</Text> : null}
    {page.error ? <Banner tone="error" message={asError(page.error, "Refresh connections to try again.")} /> : null}
    {page.loaded && !page.nextCursor && !page.items.length ? <Text style={styles.cardBodyMuted}>{section === "accepted" ? "No connections yet." : "No pending requests."}</Text> : null}
    {page.items.map(row => <RelationshipCard key={row.id} {...actions} row={row} section={section} me={me} />)}
    {page.nextCursor ? <AppButton variant="secondary" label={`Show more ${title.toLowerCase()}`} disabled={page.loading} onPress={() => void pager.load(true)} /> : null}
  </SectionCard>;
}

interface ScreenProps {
  accessToken: string; user: AuthenticatedUser; active: boolean;
  onSessionInvalid: () => void; onDiscoverProfile: (userId: string) => void;
}
export function ConnectionsScreen(props: ScreenProps) {
  return <People key={props.user.publicUserId} {...props} />;
}

function People({ accessToken: token, user, onSessionInvalid, onDiscoverProfile, active }: ScreenProps) {
  const styles = useAppStyles();
  const [mode, setMode] = useState<PeopleMode>("members");
  const [revision, refresh] = useState(0);
  const [mutation, changed] = useState(0);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: "success" | "info" | "error"; text: string } | null>(null);
  const liveToken = useRef(token);
  const pending = useRef<symbol | null>(null);
  useLayoutEffect(() => {
    liveToken.current = token;
    setNotice(null);
    setBusy(false);
    return () => { pending.current = null; };
  }, [token, active]);
  const act: Actions["act"] = async (action, id) => {
    if (!active || pending.current) return;
    const operation = Symbol();
    pending.current = operation;
    setBusy(true); setNotice(null);
    try {
      if (action === "request") {
        const row = await requestConnection({ targetUserId: id, viewerId: user.publicUserId }, token, "search");
        if (pending.current !== operation) return;
        const result = connectionRequestResult(row, user.publicUserId, id);
        setNotice(result ? { tone: result.tone, text: result.message } :
          { tone: "error", text: CONNECTION_REQUEST_UNCONFIRMED });
      } else {
        const operations = { accept: acceptConnection, decline: declineConnection, withdraw: declineConnection, block: blockConnection };
        await operations[action](id, token);
        const message = { accept: "Connection accepted.", decline: "Connection request declined.",
          withdraw: "Connection request withdrawn.", block: "Person blocked." }[action];
        if (pending.current === operation) setNotice({ tone: "success", text: message });
      }
    } catch (e) {
      if (pending.current !== operation) return;
      const text = asError(e, action === "request" ? CONNECTION_REQUEST_UNCONFIRMED : "Refresh connections and try again.");
      setNotice({ tone: "error", text }); if (shouldForceSignOut(e)) onSessionInvalid();
    } finally {
      // A previous view's write may have committed after we reopened People.
      // Read with the current credentials, but leave any newer action alone.
      changed(n => n + 1);
      if (pending.current === operation) {
        pending.current = null;
        setBusy(false);
      }
    }
  };
  const position = useListPosition(active);
  const readToken = useMemo(() => () => liveToken.current, []);
  const blocked = () => {
    pending.current = null;
    setBusy(false);
    setNotice({ tone: "success", text: "Member blocked." });
    changed(n => n + 1);
  };
  const actions = { token, readToken, revision, mutation, busy, act, active, blocked, profile: (id: string) => {
    position.remember(); onDiscoverProfile(id);
  }, invalid: onSessionInvalid };
  return <ScrollView {...position.props} contentContainerStyle={styles.screenScroll} testID="connections-scroll" keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets>
    <View style={styles.screenHeader}><Text accessibilityRole="header" style={styles.screenTitle}>People</Text>
      <Text style={styles.screenSubtitle}>Find members, discover workers and respond to invitations.</Text></View>
    {notice ? <Banner tone={notice.tone} message={notice.text} /> : null}
    <View style={styles.stackSmall}>{(["members", "workers"] as const).map(key =>
      <AppButton key={key} label={key === "members" ? "Member lookup" : "Worker directory"} variant={mode === key ? "primary" : "secondary"} onPress={() => setMode(key)} />)}</View>
    <Directory key={mode} mode={mode} {...actions} />
    <AppButton label="Refresh connections" variant="ghost" disabled={busy} onPress={() => refresh(n => n + 1)} testID="connections-refresh" />
    {relationshipSections.map(s => <Group key={s.key} {...actions} me={user.publicUserId} section={s.key} title={s.title} />)}
  </ScrollView>;
}
