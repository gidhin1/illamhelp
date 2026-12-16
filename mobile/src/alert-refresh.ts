import { AppState } from "react-native";

import { getUnreadNotificationCount } from "./api";

// Only the visible drawer or inbox owns a watcher. Abort late responses when the
// member leaves that view, switches accounts, or returns from the background.
export function watchUnreadCount(
  token: string,
  publish: (count: number | null) => void,
  immediate: boolean
): () => void {
  let request: AbortController | undefined;
  let active = AppState.currentState == null || AppState.currentState === "active";
  const refresh = async () => {
    if (!active || request) return;
    const controller = new AbortController();
    request = controller;
    try {
      const result = await getUnreadNotificationCount(token, controller.signal);
      if (!controller.signal.aborted) publish(result.unreadCount);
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
