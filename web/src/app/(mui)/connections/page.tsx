"use client";

import { CONNECTION_REQUEST_UNCONFIRMED, connectionRequestResult, formatUiError, PeoplePager, relationshipSections, SAFETY_COPY, type PeopleMode, type PeopleQuery, type DirectoryMember, type RelationshipSection } from "@illamhelp/shared-types";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { rememberList, returningList, restoreListPosition } from "@/lib/list-return";
import { useRouter } from "next/navigation";
import { ProfileGallery, useProfileGallery } from "@/components/media/ProfileGallery";
import { PageShell } from "@/components/PageShell";
import { PersonSummary } from "@/components/PersonSummary";
import { SafetyActions } from "@/components/SafetyActions";
import { RequireSession } from "@/components/session/RequireSession";
import { useSession } from "@/components/session/SessionProvider";
import { Banner, Button, Card, Field, SectionHeader, StatusLabel, TextInput } from "@/components/ui/primitives";
import { acceptConnection, blockConnection, declineConnection, formatDate, relationshipPage,
  requestConnection, searchPeople, type PeopleRelationship } from "@/lib/api";

type Actions = {
  token: string; readToken: () => string;
  revision: number; mutation: number;
  busy: boolean;
  blocked: () => void;
  act: (action: "request" | "accept" | "decline" | "withdraw" | "block", id: string) => Promise<void>;
  profile: (handle: string, anchor: string) => void;
  recordDepth: (key: string, pages: number) => void;
  recordSearch: (query?: PeopleQuery) => void;
  view: { search?: PeopleQuery; depths: Record<string, number> };
};

const idleDirectory = new PeoplePager<DirectoryMember>(async () => ({ items: [], nextCursor: null }), member => member.userId);

function Directory({ mode, ...actions }: Actions & { mode: PeopleMode }) {
  const workers = mode === "workers";
  const [q, setQ] = useState(actions.view.search?.q ?? "");
  const [area, setArea] = useState(actions.view.search?.area ?? "");
  const [widerArea, setWiderArea] = useState(actions.view.search?.widerArea ?? "");
  const [pager, setPager] = useState<PeoplePager<DirectoryMember> | null>(() => {
    const query = actions.view.search;
    return query ? new PeoplePager((cursor, signal) => searchPeople(mode, query, actions.readToken(), cursor, signal), member => member.userId, actions.view.depths[mode] ?? 1) : null;
  });
  const [invalid, setInvalid] = useState(false);
  const { readToken, revision, mutation } = actions;
  const store = pager ?? idleDirectory;
  const page = useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot);
  useEffect(() => () => pager?.cancel(), [pager, mutation]);
  useEffect(() => { if (pager) void pager.load(false, revision || mutation ? 1 : pager.pages); }, [pager, revision, mutation]);
  const edit = (setter: (value: string) => void, value: string) => { setter(value); actions.recordSearch(); actions.recordDepth(mode, 1); setPager(null); setInvalid(false); };
  return <div className="stack" data-list-pending={Boolean(pager && !page.loaded && !page.error)}>
    <form className="stack" onSubmit={event => {
      event.preventDefault();
      if (!q.trim() && !(workers && area.trim())) { setInvalid(true); return; }
      const filters = { q, area, widerArea: workers && area.trim() ? widerArea : "" };
      actions.recordSearch(filters);
      actions.recordDepth(mode, 1);
      setPager(new PeoplePager((cursor, signal) => searchPeople(mode, filters, readToken(), cursor, signal), member => member.userId));
    }}>
      <Field label={workers ? "Service offered" : "Find a person"}>
        <TextInput value={q} maxLength={120} placeholder={workers ? "e.g. Plumbing" : "Name or member ID"}
          onChange={event => edit(setQ, event.target.value)} />
      </Field>
      <Field label="City or area (optional)">
        <TextInput value={area} maxLength={120} placeholder="e.g. Pune" onChange={event => edit(setArea, event.target.value)} />
      </Field>
      {workers && area.trim() ? <Field label="Also include this area (optional)">
        <TextInput value={widerArea} maxLength={120} onChange={event => edit(setWiderArea, event.target.value)} />
      </Field> : null}
      {invalid ? <Banner tone="error">{workers ? "Enter a service or area." : "Enter a name or member ID."}</Banner> : null}
      <div><Button type="submit" disabled={page.loading}>{page.loading ? "Searching…" : workers ? "Find workers" : "Search people"}</Button></div>
    </form>
    {page.error ? <Banner tone="error">{formatUiError(page.error, "Search again to refresh the results.")}</Banner> : null}
    {pager && page.loaded && !page.nextCursor && !page.items.length ? <p role="status">{workers ? "No workers found. Try another service or area." : "No people found. Try another name or member ID."}</p> : null}
    {pager && page.items.length > 0 ? <section className="stack" aria-label="Search results">
      <h3>{workers ? "Matching workers" : "Matching members"}</h3>
      {page.items.map(m => <article key={m.userId} id={`directory-${m.userId}`} className="people-card">
        <PersonSummary userId={m.userId} label={m.displayName} meta={[m.locationLabel, ...m.serviceCategories].filter(Boolean).join(" · ")} />
        <div className="people-card-actions">
          <Button type="button" variant="secondary" onClick={() => { actions.recordDepth(mode, pager.pages); actions.profile(m.userId, `directory-${m.userId}`); }}>View profile</Button>
          {m.action === "connect" ? <Button disabled={actions.busy} onClick={() => void actions.act("request", m.userId)}>Send request</Button> : null}
          {m.action === "respond" && m.invitationId ? <>
            <Button disabled={actions.busy} onClick={() => void actions.act("accept", m.invitationId!)}>Accept request</Button>
            <Button variant="ghost" disabled={actions.busy} onClick={() => void actions.act("decline", m.invitationId!)}>Decline request</Button>
          </> : null}
          {m.action === "requested" || m.action === "connected" ? <StatusLabel tone={m.action === "connected" ? "success" : "neutral"}>{m.action === "connected" ? "Connected" : "Request sent"}</StatusLabel> : null}
          <SafetyActions subjectType="member" subjectId={m.userId} label={m.displayName} disabled={actions.busy}
            member={{ handle: m.userId, name: m.displayName, onBlocked: actions.blocked }} />
        </div>
      </article>)}
    </section> : null}
    {pager && page.nextCursor ? <Button variant="secondary" disabled={page.loading} onClick={() => void pager.load(true)}>Show more matches</Button> : null}
  </div>;
}

function ProfileMedia({ handle, token }: { handle: string; token: string }) {
  const gallery = useProfileGallery(handle, token);
  return <ProfileGallery reportable gallery={gallery} emptyText="No approved profile media yet." testId={`connection-profile-media-${handle}`} />;
}

function RelationshipCard({ row, section, me, ...actions }: Actions & { row: PeopleRelationship; section: RelationshipSection; me: string }) {
  const [confirm, setConfirm] = useState(false);
  const [showMedia, setShowMedia] = useState(false);
  const handle = row.userAId === me ? row.userBId : row.userAId;
  return <article className="people-card" id={`relationship-${row.id}`}>
    <PersonSummary userId={handle} label={row.displayName} meta={[row.locationLabel, ...row.serviceCategories].filter(Boolean).join(" · ")} />
    <StatusLabel tone={section === "accepted" ? "success" : "warning"}>{section === "accepted" ? "Connected" : section === "sent" ? "Request sent" : "Request received"}</StatusLabel>
    <p className="muted-text">Requested {formatDate(row.requestedAt).split(",")[0]}</p>
    {section === "accepted" ? <>
      <Button variant="secondary" aria-expanded={showMedia} onClick={() => setShowMedia(!showMedia)}>{showMedia ? "Hide profile media" : "View profile media"}</Button>
      {showMedia && <ProfileMedia handle={handle} token={actions.token} />}
    </> : <p className="muted-text">Approved profile media becomes available after you connect.</p>}
    {confirm ? <div className="stack">
      <strong>Block {row.displayName}?</strong><p>{SAFETY_COPY.block}</p>
      <p className="muted-text">{SAFETY_COPY.blockAdvice}</p>
      <div className="people-card-actions"><Button disabled={actions.busy} onClick={() => void actions.act("block", row.id)}>Block person</Button>
        <Button variant="ghost" onClick={() => setConfirm(false)}>Keep connection</Button></div>
    </div> : <div className="people-card-actions">
      {section === "incoming" ? <Button disabled={actions.busy} onClick={() => void actions.act("accept", row.invitationId)}>Accept request</Button> : null}
      {section !== "accepted" ? <Button variant="secondary" disabled={actions.busy} onClick={() => void actions.act(section === "sent" ? "withdraw" : "decline", row.invitationId)}>{section === "sent" ? "Withdraw request" : "Decline request"}</Button> : null}
      <Button variant="secondary" onClick={() => actions.profile(handle, `relationship-${row.id}`)}>View profile</Button>
      <SafetyActions subjectType="interaction" subjectId={row.id} disabled={actions.busy}
        label={section === "accepted" ? "connection" : "invitation"} />
      <Button variant="ghost" disabled={actions.busy} onClick={() => setConfirm(true)}>Block {row.displayName}</Button>
    </div>}
  </article>;
}

function RelationshipGroup({ section, title, me, ...actions }: Actions & { section: RelationshipSection; title: string; me: string }) {
  const { readToken, revision, mutation } = actions;
  const pager = useMemo(() => new PeoplePager((cursor, signal) => relationshipPage(section, readToken(), cursor, signal), r => r.id, actions.view.depths[section] ?? 1), [section, readToken, actions.view]);
  const page = useSyncExternalStore(pager.subscribe, pager.snapshot, pager.snapshot);
  useEffect(() => () => pager.cancel(), [pager, mutation]);
  useEffect(() => { void pager.load(false, revision || mutation ? 1 : pager.pages); }, [pager, revision, mutation]);

  return <section className="people-group" aria-label={title} data-list-pending={!page.loaded && !page.error}><h3>{title}</h3>
    {page.loading && !page.loaded ? <p role="status">Loading {title.toLowerCase()}…</p> : null}
    {page.error ? <Banner tone="error">{formatUiError(page.error, "Refresh connections to try again.")}</Banner> : null}
    {page.loaded && !page.nextCursor && !page.items.length ? <p className="muted-text">{section === "accepted" ? "No connections yet." : "No pending requests."}</p> : null}
    <div className="people-record-list">{page.items.map(row => <RelationshipCard key={row.id} {...actions} row={row} section={section} me={me} profile={(handle, anchor) => { actions.recordDepth(section, pager.pages); actions.profile(handle, anchor); }} />)}</div>
    {page.nextCursor ? <Button variant="secondary" disabled={page.loading} onClick={() => void pager.load(true)}>Show more {title.toLowerCase()}</Button> : null}
  </section>;
}

function People({ token, me }: { token: string; me: string }) {
  const router = useRouter();
  const [mark] = useState(() => returningList(me));
  const saved = mark?.state.kind === "people" ? mark.state : undefined;
  const [view, setView] = useState<Actions["view"]>(() => ({ search: saved?.search, depths: { ...saved?.depths } }));
  const current = useRef<Actions["view"]>({ search: saved?.search, depths: { ...saved?.depths } });
  const [mode, setMode] = useState<PeopleMode>(saved?.mode ?? "members");
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!mark || !root.current) return;
    const element = root.current;
    let frame = 0;
    const sync = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (!element.querySelector('[data-list-pending="true"]')) {
          restoreListPosition(mark);
          observer.disconnect();
        }
      });
    };
    const observer = new MutationObserver(sync);
    observer.observe(element, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-list-pending"] });
    sync();
    return () => { cancelAnimationFrame(frame); observer.disconnect(); };
  }, [mark]);
  const [revision, refresh] = useState(0);
  const [mutation, changed] = useState(0);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: "success" | "info" | "error"; text: string } | null>(null);
  const liveToken = useRef(token);
  const pending = useRef<symbol | null>(null);
  useLayoutEffect(() => {
    liveToken.current = token;
    setBusy(false);
    setNotice(null);
    return () => { pending.current = null; };
  }, [token]);
  const act: Actions["act"] = async (action, id) => {
    if (pending.current) return;
    const operation = Symbol();
    pending.current = operation;
    setBusy(true); setNotice(null);
    try {
      if (action === "request") {
        const row = await requestConnection({ targetUserId: id, viewerId: me }, token, "search");
        if (pending.current !== operation) return;
        const result = connectionRequestResult(row, me, id);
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
      setNotice({ tone: "error", text: formatUiError(e, action === "request" ? CONNECTION_REQUEST_UNCONFIRMED : "Refresh connections and try again.") });
    } finally {
      // Even an old request can commit. Recheck with current credentials without unlocking a newer action.
      changed(n => n + 1);
      if (pending.current === operation) {
        pending.current = null;
        setBusy(false);
      }
    }
  };
  const readToken = useMemo(() => () => liveToken.current, []);
  const actions = { token, readToken, revision, mutation, busy, act, view,
    blocked: () => {
      pending.current = null;
      setBusy(false);
      setNotice({ tone: "success", text: "Person blocked." });
      changed(n => n + 1);
    },
    recordDepth: (key: string, pages: number) => { current.current.depths[key] = pages; },
    recordSearch: (query?: PeopleQuery) => { current.current.search = query; }, profile: (handle: string, anchor: string) => {
    const target = `/profile/${encodeURIComponent(handle)}`;
    rememberList(me, target, anchor, { kind: "people", mode, search: current.current.search, depths: { ...current.current.depths } });
    router.push(target);
  } };
  return <div ref={root} className="stack">
    {notice ? <Banner tone={notice.tone}>{notice.text}</Banner> : null}
    <Card variant="action" className="stack">
      <div className="people-card-actions" role="group" aria-label="People search">
        {(["members", "workers"] as const).map(key => <Button key={key} variant={mode === key ? "primary" : "secondary"}
          aria-pressed={mode === key} onClick={() => { if (key !== mode) { actions.recordSearch(); setView({ depths: {} }); setMode(key); } }}>{key === "members" ? "Member lookup" : "Worker directory"}</Button>)}
      </div>
      <h2>{mode === "members" ? "Find a person" : "Find a worker"}</h2><Directory key={mode} mode={mode} {...actions} />
    </Card>
    <section className="media-section-stack" aria-label="Your connections">
      <div className="media-section-title"><h2>Your connections</h2><Button variant="ghost" disabled={busy} onClick={() => refresh(n => n + 1)}>Refresh connections</Button></div>
      {relationshipSections.map(s => <RelationshipGroup key={s.key} {...actions} me={me} section={s.key} title={s.title} />)}
    </section>
  </div>;
}

export default function ConnectionsPage() {
  const { accessToken, user } = useSession();
  return <PageShell><section className="section"><div className="container stack">
    <SectionHeader title="People" subtitle="Find members, discover workers and respond to invitations." />
    <RequireSession><>{accessToken && user ? <People key={user.publicUserId} token={accessToken} me={user.publicUserId} /> : null}</></RequireSession>
  </div></section></PageShell>;
}
