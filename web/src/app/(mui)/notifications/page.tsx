"use client";

import { alertCategory, alertDestination } from "@illamhelp/shared-types";
import Link from "next/link";
import { useAlerts } from "@/lib/use-alerts";

import { PageShell } from "@/components/PageShell";
import { RequireSession } from "@/components/session/RequireSession";
import { useSession } from "@/components/session/SessionProvider";
import { Banner, Button, EmptyState, SectionHeader, Skeleton, StatusLabel } from "@/components/ui/primitives";
import { formatDate } from "@/lib/api";

export default function NotificationsPage(): JSX.Element {
    const { user } = useSession();
    return <AlertsInbox key={user?.userId} />;
}

function AlertsInbox(): JSX.Element {
    const { user, accessToken } = useSession();
    const { notifications, unreadCount, nextCursor, loading, error, stale, showUnreadOnly,
        updating, busy, load, markRead, chooseFilter } = useAlerts(user?.userId, accessToken);

    return (
        <PageShell unreadCount={unreadCount}>
            <section className="section">
                <div className="container stack alerts-feed">
                    <SectionHeader title="Alerts" subtitle="Updates about jobs, connections, contact sharing, verification and uploads." />
                    <RequireSession>
                        <div className="stack">
                            <div className="alerts-toolbar">
                                <div className="alert-actions" role="group" aria-label="Filter alerts">
                                    <Button type="button" variant={showUnreadOnly ? "secondary" : "primary"} aria-pressed={!showUnreadOnly} disabled={busy} onClick={() => chooseFilter(false)}>All alerts</Button>
                                    <Button type="button" variant={showUnreadOnly ? "primary" : "secondary"} aria-pressed={showUnreadOnly} disabled={busy} onClick={() => chooseFilter(true)}>Unread only</Button>
                                </div>
                                <div className="alert-actions">
                                    {unreadCount !== undefined ? (
                                        <span role="status" data-testid="alerts-unread-count">{unreadCount === null ? "Unread count unavailable" : `${unreadCount} unread`}</span>
                                    ) : null}
                                    {unreadCount ? <Button type="button" variant="ghost" disabled={busy} onClick={() => void markRead()}>{updating === "all" ? "Marking alerts…" : "Mark all as read"}</Button> : null}
                                    <Button type="button" variant="ghost" disabled={busy} onClick={() => void load()}>Refresh alerts</Button>
                                </div>
                            </div>
                            {error ? <Banner tone="error">{error}</Banner> : null}
                            {stale && !error ? <p role="status">Alerts changed. Refresh to see the latest updates.</p> : null}
                            {loading && !notifications.length ? <Skeleton lines={4} /> : null}
                            {!loading && !error && !notifications.length ? (
                                <EmptyState title={showUnreadOnly ? "No unread alerts" : "No alerts yet"}
                                    body={showUnreadOnly ? "Choose All alerts to see earlier updates." : "New activity will appear here."} />
                            ) : null}
                            {notifications.length ? (
                                <div className="card-row-list">
                                    {notifications.map((item) => {
                                        const action = alertDestination(item.type, item.data);
                                        return (
                                            <article key={item.id} className="card-list-row alert-entry">
                                                <div className="alert-metadata">
                                                    <span>{alertCategory(item.type)}</span>
                                                    <time dateTime={item.createdAt}>{formatDate(item.createdAt)}</time>
                                                    {!item.read ? <StatusLabel tone="info">Unread</StatusLabel> : null}
                                                </div>
                                                <h2>{item.title}</h2>
                                                <p className="muted-text">{item.body}</p>
                                                {action || !item.read ? (
                                                    <div className="alert-actions">
                                                        {action ? <Link className="button secondary" href={action.href}>{action.label}</Link> : null}
                                                        {!item.read ? <Button type="button" variant="ghost" disabled={busy} onClick={() => void markRead(item)}>
                                                            {updating === item.id ? "Marking alert…" : "Mark as read"}
                                                        </Button> : null}
                                                    </div>
                                                ) : null}
                                            </article>
                                        );
                                    })}
                                </div>
                            ) : null}
                            {nextCursor ? (
                                <div><Button type="button" variant="secondary" disabled={busy} onClick={() => void load(nextCursor)}>
                                    {loading ? "Loading alerts…" : "Load more alerts"}
                                </Button></div>
                            ) : null}
                        </div>
                    </RequireSession>
                </div>
            </section>
        </PageShell>
    );
}
