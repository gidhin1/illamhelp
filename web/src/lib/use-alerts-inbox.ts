import { alerts } from "@illamhelp/shared-types/messages/alerts";
import { alertPageChanged, formatUiError } from "@illamhelp/shared-types";
import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import {
  listNotifications, markAllNotificationsRead, markNotificationRead,
  type NotificationRecord
} from "./api";
import { requestTimeout, useVisibleRefresh, type UnreadCount } from "./use-alerts";

// The page remounts this hook on identity changes, including hosted sessions sharing a token marker.
export function useAlerts(owner: string | undefined, accessToken: string | null) {
  const [notifications, setNotifications] = useState<NotificationRecord[]>([]);
  const [unreadCount, setUnreadCount] = useState<UnreadCount>();
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [showUnreadOnly, setShowUnreadOnly] = useState(false);
  const [loading, setLoading] = useState(true);
  const [updating, setUpdating] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [moreLoaded, setMoreLoaded] = useState(false);
  const [stale, setStale] = useState(false);
  const pending = useRef<AbortController | null>(null);
  const writing = useRef(false);

  const clearForAccountChange = useCallback(() => {
    setNotifications([]);
    setNextCursor(null);
    setMoreLoaded(false);
    setUnreadCount(null);
    setError(alerts.accountChanged);
  }, []);

  const load = useCallback(async (cursor?: string, background = false, expectedRows = notifications, expectedCount = unreadCount) => {
    if (!owner || !accessToken) return;
    if (pending.current) {
      if (background) return;
      pending.current.abort();
    }
    const controller = new AbortController();
    pending.current = controller;
    const timeout = window.setTimeout(() => controller.abort(), requestTimeout);
    if (!background) setLoading(true);
    try {
      const page = await listNotifications({ unreadOnly: showUnreadOnly, limit: 50, cursor }, accessToken, controller.signal);
      if (pending.current !== controller) return;
      if (page.items.some(item => item.userId !== owner)) {
        clearForAccountChange();
        return;
      }
      setUnreadCount(page.unreadCount);
      if (background && moreLoaded) {
        if (alertPageChanged(expectedRows, expectedCount, page)) setStale(true);
      } else {
        setNotifications(previous => cursor ? [...previous, ...page.items] : page.items);
        setNextCursor(page.nextCursor);
        setMoreLoaded(!!cursor);
        if (!cursor) setStale(false);
      }
      setError(null);
    } catch {
      if (pending.current !== controller) return;
      setUnreadCount(null);
      setError(alerts.updateFailed);
    } finally {
      window.clearTimeout(timeout);
      if (pending.current === controller) {
        pending.current = null;
        setLoading(false);
      }
    }
  }, [owner, accessToken, showUnreadOnly, moreLoaded, notifications, unreadCount, clearForAccountChange]);

  const firstPage = useEffectEvent(() => void load());
  useEffect(() => {
    firstPage();
    return () => {
      pending.current?.abort();
      pending.current = null;
    };
  }, [owner, accessToken, showUnreadOnly]);
  const busy = loading || !!updating;
  useVisibleRefresh(!!owner && !!accessToken, () => {
    if (!busy) void load(undefined, true);
  });

  const markRead = async (item?: NotificationRecord) => {
    if (!owner || !accessToken || busy || writing.current || item?.read || (!item && !unreadCount)) return;
    writing.current = true;
    pending.current?.abort();
    const operation = new AbortController();
    const timeout = window.setTimeout(() => operation.abort(), requestTimeout);
    pending.current = operation;
    setUpdating(item?.id ?? "all");
    setError(null);
    try {
      let expectedRows = notifications;
      if (item) {
        const updated = await markNotificationRead(item.id, accessToken, operation.signal);
        if (pending.current !== operation) return;
        if (updated.userId !== owner || updated.id !== item.id) {
          clearForAccountChange();
          return;
        }
        expectedRows = showUnreadOnly
          ? notifications.filter(row => row.id !== updated.id)
          : notifications.map(row => row.id === updated.id ? updated : row);
        setNotifications(expectedRows);
      } else {
        await markAllNotificationsRead(accessToken, operation.signal);
        if (pending.current !== operation) return;
      }
      // A second session can mark the same alert or receive a new one during this request.
      pending.current = null;
      await load(undefined, !!item && moreLoaded, expectedRows, item && unreadCount ? unreadCount - 1 : 0);
    } catch (err) {
      if (pending.current === operation) {
        setUnreadCount(null);
        setError(formatUiError(err, alerts.markFailed));
      }
    } finally {
      window.clearTimeout(timeout);
      writing.current = false;
      if (pending.current === operation) pending.current = null;
      setUpdating(null);
    }
  };

  const chooseFilter = (unread: boolean) => {
    if (busy || unread === showUnreadOnly) return;
    setNotifications([]);
    setNextCursor(null);
    setLoading(true);
    setShowUnreadOnly(unread);
  };
  return { notifications, unreadCount, nextCursor, loading, error, stale, showUnreadOnly,
    updating, busy, load, markRead, chooseFilter };
}
