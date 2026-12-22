"use client";

import { alertBadge } from "@illamhelp/shared-types/messages/alertBadge";
import { alerts } from "@illamhelp/shared-types/messages/alerts";
import { alertCategory, alertDestination } from "@illamhelp/shared-types";
import Link from "next/link";
import { useAlerts } from "@/lib/use-alerts-inbox";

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
                    <SectionHeader title={alerts.title} subtitle={alerts.subtitle} />
                    <RequireSession>
                        <div className="stack">
                            <div className="alerts-toolbar">
                                <div className="alert-actions" role="group" aria-label={alerts.filter}>
                                    <Button type="button" variant={showUnreadOnly ? "secondary" : "primary"} aria-pressed={!showUnreadOnly} disabled={busy} onClick={() => chooseFilter(false)}>{alerts.all}</Button>
                                    <Button type="button" variant={showUnreadOnly ? "primary" : "secondary"} aria-pressed={showUnreadOnly} disabled={busy} onClick={() => chooseFilter(true)}>{alerts.unreadOnly}</Button>
                                </div>
                                <div className="alert-actions">
                                    {unreadCount !== undefined ? (
                                        <span role="status" data-testid="alerts-unread-count">{unreadCount === null ? alertBadge.unavailable : alerts.unread({ count: unreadCount })}</span>
                                    ) : null}
                                    {unreadCount ? <Button type="button" variant="ghost" disabled={busy} onClick={() => void markRead()}>{updating === "all" ? alerts.markingAll : alerts.markAll}</Button> : null}
                                    <Button type="button" variant="ghost" disabled={busy} onClick={() => void load()}>{alerts.refresh}</Button>
                                </div>
                            </div>
                            {error ? <Banner tone="error">{error}</Banner> : null}
                            {stale && !error ? <p role="status">{alerts.stale}</p> : null}
                            {loading && !notifications.length ? <Skeleton lines={4} /> : null}
                            {!loading && !error && !notifications.length ? (
                                <EmptyState title={showUnreadOnly ? alerts.noUnread : alerts.empty}
                                    body={showUnreadOnly ? alerts.earlier : alerts.newActivity} />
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
                                                    {!item.read ? <StatusLabel tone="info">{alerts.unreadStatus}</StatusLabel> : null}
                                                </div>
                                                <h2>{item.title}</h2>
                                                <p className="muted-text">{item.body}</p>
                                                {action || !item.read ? (
                                                    <div className="alert-actions">
                                                        {action ? <Link className="button secondary" href={action.href}>{action.label}</Link> : null}
                                                        {!item.read ? <Button type="button" variant="ghost" disabled={busy} onClick={() => void markRead(item)}>
                                                            {updating === item.id ? alerts.marking : alerts.read}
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
                                    {loading ? alerts.loading : alerts.more}
                                </Button></div>
                            ) : null}
                        </div>
                    </RequireSession>
                </div>
            </section>
        </PageShell>
    );
}
