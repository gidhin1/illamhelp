import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import { getUnreadNotificationCount } from "./api";

// undefined means the first read is pending. null means the server could not confirm a count.
export type UnreadCount = number | null | undefined;

export const requestTimeout = 12_000;
const alertsChanged = "illamhelp:alerts-changed";

// A conflicting action can reveal a decision made in another session.
export function refreshAlertCount() {
  window.dispatchEvent(new Event(alertsChanged));
}

export function useVisibleRefresh(enabled: boolean, refresh: () => void) {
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
