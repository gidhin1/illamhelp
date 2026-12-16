import { formatUiError } from "@illamhelp/shared-types";
import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import {
  getUnreadNotificationCount, listNotifications, markAllNotificationsRead, markNotificationRead,
  type NotificationRecord
} from "./api";

// undefined means the first read is pending. null means the server could not confirm a count.
export type UnreadCount = number | null | undefined;

const requestTimeout = 12_000;
const alertsChanged = "illamhelp:alerts-changed";

// A conflicting action can reveal a decision made in another session.
export function refreshAlertCount() {
  window.dispatchEvent(new Event(alertsChanged));
}

function useVisibleRefresh(enabled: boolean, refresh: () => void) {
  const check = useEffectEvent(refresh);
  useEffect(() => {
    if (!enabled) return;
    const resume = () => {
      if (document.visibilityState === "visible") check();
    };
    const interval = window.setInterval(resume, 60_000);
    window.addEventListener("focus", resume);
    window.addEventListener("online", resume);
    document.addEventListener("visibilitychange", resume);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener("focus", resume);
      window.removeEventListener("online", resume);
      document.removeEventListener("visibilitychange", resume);
    };
  }, [enabled]);
}

// The Alerts page supplies its own count. Other pages need only the lightweight total.
export function useNavUnreadCount(owner: string | undefined, accessToken: string | null, pathname: string) {
  const [result, setResult] = useState<{ owner: string; count: UnreadCount }>();
  const pending = useRef<AbortController | null>(null);
  const refresh = useCallback(async () => {
    if (!owner || !accessToken || pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    const timeout = window.setTimeout(() => controller.abort(), requestTimeout);
    try {
      const { unreadCount } = await getUnreadNotificationCount(accessToken, controller.signal);
      if (pending.current === controller) setResult({ owner, count: unreadCount });
    } catch {
      if (pending.current === controller) setResult({ owner, count: null });
    } finally {
      window.clearTimeout(timeout);
      if (pending.current === controller) pending.current = null;
    }
  }, [owner, accessToken]);

  useEffect(() => {
    const reload = () => {
      pending.current?.abort();
      pending.current = null;
      void refresh();
    };
    reload();
    window.addEventListener(alertsChanged, reload);
    return () => {
      window.removeEventListener(alertsChanged, reload);
      pending.current?.abort();
      pending.current = null;
    };
  }, [refresh, pathname]);
  useVisibleRefresh(!!owner && !!accessToken, refresh);
  return accessToken && result && owner === result.owner ? result.count : undefined;
}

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
    setError("Your account changed. Refresh alerts.");
  }, []);

  const load = useCallback(async (cursor?: string, background = false) => {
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
      // A quiet check never throws away several pages while someone is reading them.
      if (background && moreLoaded) {
        const count = await getUnreadNotificationCount(accessToken, controller.signal);
        if (pending.current !== controller) return;
        if (count.unreadCount !== unreadCount) setStale(true);
        setUnreadCount(count.unreadCount);
      } else {
        const page = await listNotifications({ unreadOnly: showUnreadOnly, limit: 50, cursor }, accessToken, controller.signal);
        if (pending.current !== controller) return;
        if (page.items.some(item => item.userId !== owner)) {
          clearForAccountChange();
          return;
        }
        setNotifications(previous => cursor ? [...previous, ...page.items] : page.items);
        setNextCursor(page.nextCursor);
        setUnreadCount(page.unreadCount);
        setMoreLoaded(!!cursor);
        if (!cursor) setStale(false);
      }
      setError(null);
    } catch {
      if (pending.current !== controller) return;
      setUnreadCount(null);
      setError("Couldn’t update alerts. Check your connection and refresh.");
    } finally {
      window.clearTimeout(timeout);
      if (pending.current === controller) {
        pending.current = null;
        setLoading(false);
      }
    }
  }, [owner, accessToken, showUnreadOnly, moreLoaded, unreadCount, clearForAccountChange]);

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
      if (item) {
        const updated = await markNotificationRead(item.id, accessToken, operation.signal);
        if (pending.current !== operation) return;
        if (updated.userId !== owner || updated.id !== item.id) {
          clearForAccountChange();
          return;
        }
        setNotifications(previous => showUnreadOnly
          ? previous.filter(row => row.id !== updated.id)
          : previous.map(row => row.id === updated.id ? updated : row));
      } else {
        await markAllNotificationsRead(accessToken, operation.signal);
        if (pending.current !== operation) return;
      }
      // A second session can mark the same alert or receive a new one during this request.
      pending.current = null;
      await load(undefined, !!item && moreLoaded);
    } catch (err) {
      if (pending.current === operation) {
        setUnreadCount(null);
        setError(formatUiError(err, "Couldn’t mark alerts as read. Refresh and try again."));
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
