import { AppState } from "react-native";

import { getUnreadNotificationCount, listNotifications, type NotificationListResponse } from "./api";

// Only the visible drawer or inbox owns a watcher. Abort late responses when the
// member leaves that view, switches accounts, or returns from the background.
export function watchUnreadCount(
  token: string,
  publish: (count: number | null) => void,
  immediate: boolean
): () => void {
  return watchAlerts(async signal => (await getUnreadNotificationCount(token, signal)).unreadCount, publish, immediate);
}

export function watchInbox(
  token: string,
  unreadOnly: boolean,
  publish: (page: NotificationListResponse | null) => void
): () => void {
  return watchAlerts(signal => listNotifications({ unreadOnly, limit: 50 }, token, signal), publish, false);
}

function watchAlerts<T>(
  fetchLatest: (signal: AbortSignal) => Promise<T>,
  publish: (value: T | null) => void,
  immediate: boolean
): () => void {
  let request: AbortController | undefined;
  let active = AppState.currentState == null || AppState.currentState === "active";
  const refresh = async () => {
    if (!active || request) return;
    const controller = new AbortController();
    request = controller;
    try {
      const result = await fetchLatest(controller.signal);
      if (!controller.signal.aborted) publish(result);
    } catch {
      if (!controller.signal.aborted) publish(null);
    } finally {
      if (request === controller) request = undefined;
    }
  };
  if (immediate) void refresh();
  const timer = setInterval(refresh, 60_000);
  const subscription = AppState.addEventListener("change", state => {
    active = state === "active";
    if (active) void refresh();
    else {
      request?.abort();
      request = undefined;
    }
  });
  return () => {
    clearInterval(timer);
    subscription.remove();
    request?.abort();
  };
}
