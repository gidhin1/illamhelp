import { alertBadge } from "./messages/alertBadge";

// Validate before updating either the inbox or navigation. An invalid count is never zero.
export function checkUnreadCount<T extends { unreadCount: number }>(response: T): T {
  if (!Number.isSafeInteger(response?.unreadCount) || response.unreadCount < 0) {
    throw new Error(alertBadge.unavailable);
  }
  return response;
}
