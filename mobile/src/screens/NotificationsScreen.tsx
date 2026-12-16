import type { JSX } from "react";
import { alertCategory, alertDestination, type AlertDestination } from "@illamhelp/shared-types";
import { useCallback, useEffect, useRef, useState } from "react";
import { ScrollView, Text, View } from "react-native";

import { watchUnreadCount } from "../alert-refresh";
import { ApiRequestError, formatDate, getUnreadNotificationCount, listNotifications, markAllNotificationsRead, markNotificationRead, type NotificationRecord } from "../api";
import { AppButton, Banner, StatusLabel } from "../components";
import { useAppStyles } from "../theme-context";
import { asError, shouldForceSignOut } from "../utils";

export function NotificationsScreen({
  accessToken,
  onSessionInvalid,
  unreadCount,
  onUnreadCountChange,
  onOpen
}: {
  accessToken: string;
  onSessionInvalid: () => void;
  unreadCount: number | null | undefined;
  onUnreadCountChange: (count: number | null) => void;
  onOpen: (route: AlertDestination["route"], jobId?: string) => void;
}): JSX.Element {
  const styles = useAppStyles();
  const [notifications, setNotifications] = useState<NotificationRecord[]>([]);
  const pending = useRef<AbortController | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [showUnreadOnly, setShowUnreadOnly] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [updating, setUpdating] = useState<string | null>(null);
  const busy = loading || !!updating;

  const load = useCallback(async (
    cursor?: string,
    mark?: { id: string; previousCount: number | null | undefined } | "all"
  ): Promise<void> => {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    const { signal } = controller;
    if (mark) setUpdating(mark === "all" ? mark : mark.id);
    else setLoading(true);
    setError(null);
    try {
      if (mark === "all") {
        await markAllNotificationsRead(accessToken);
        if (signal.aborted) return;
      } else if (mark) {
        const updated = await markNotificationRead(mark.id, accessToken);
        if (signal.aborted) return;
        if (updated?.id === mark.id && updated.read) {
          const current = await getUnreadNotificationCount(accessToken, signal);
          if (signal.aborted) return;
          // Keep the current page only when this read fully explains the change.
          // Otherwise refresh the rows another device may have marked as read.
          if (mark.previousCount != null && current.unreadCount === mark.previousCount - 1) {
            setNotifications(previous => showUnreadOnly
              ? previous.filter(item => item.id !== updated.id)
              : previous.map(item => item.id === updated.id ? updated : item));
            onUnreadCountChange(current.unreadCount);
            return;
          }
        }
      }
      const response = await listNotifications({ unreadOnly: showUnreadOnly, limit: 50, cursor }, accessToken, signal);
      if (signal.aborted) return;
      setNotifications(previous => cursor ? [...previous, ...response.items] : response.items);
      setNextCursor(response.nextCursor);
      onUnreadCountChange(response.unreadCount);
    } catch (requestError) {
      if (signal.aborted) return;
      onUnreadCountChange(null);
      const message = asError(requestError, "Couldn’t confirm your alerts. Refresh to try again.");
      setError(message);
      if ((requestError instanceof ApiRequestError && requestError.status === 401) || shouldForceSignOut(message)) {
        onSessionInvalid();
      }
    } finally {
      if (!signal.aborted) {
        pending.current = null;
        setLoading(false);
        setUpdating(null);
      }
    }
  }, [accessToken, onSessionInvalid, onUnreadCountChange, showUnreadOnly]);

  useEffect(() => {
    void load();
    return () => {
      pending.current?.abort();
      pending.current = null;
    };
  }, [load]);

  useEffect(() => {
    if (busy) return;
    return watchUnreadCount(accessToken, count => {
      if (pending.current) return;
      if (count === null) onUnreadCountChange(null);
      else if (count !== unreadCount) void load();
    }, false);
  }, [accessToken, busy, load, unreadCount, onUnreadCountChange]);

  const chooseFilter = (unread: boolean): void => {
    if (busy || unread === showUnreadOnly) return;
    setLoading(true);
    setShowUnreadOnly(unread);
    setNotifications([]);
    setNextCursor(null);
  };

  return (
    <ScrollView contentContainerStyle={styles.screenScroll} testID="notifications-scroll">
      <View style={styles.screenHeader}>
        <Text style={styles.screenTitle} accessibilityRole="header">Your alerts</Text>
        <Text style={styles.screenSubtitle}>Updates on jobs, connections, contact sharing, verification and uploads.</Text>
      </View>
      <View style={styles.stackSmall}>
        <View style={styles.roleRow}>
          <AppButton label="All alerts" selected={!showUnreadOnly} variant={showUnreadOnly ? "secondary" : "primary"}
            disabled={busy} onPress={() => chooseFilter(false)} testID="notifications-filter-all" />
          <AppButton label="Unread only" selected={showUnreadOnly} variant={showUnreadOnly ? "primary" : "secondary"}
            disabled={busy} onPress={() => chooseFilter(true)} testID="notifications-filter-toggle" />
        </View>
        {unreadCount !== undefined ? (
          <Text style={styles.dataMeta} accessibilityLiveRegion="polite" testID="notifications-unread-count">
            {unreadCount === null ? "Unread count unavailable" : `${unreadCount} unread`}
          </Text>
        ) : null}
        <View style={styles.roleRow}>
          {unreadCount ? (
            <AppButton label={updating === "all" ? "Marking alerts…" : "Mark all as read"} variant="ghost"
              disabled={busy} onPress={() => void load(undefined, "all")} testID="notifications-mark-all" />
          ) : null}
          <AppButton label={unreadCount === null ? "Retry alerts" : "Refresh alerts"} onPress={() => void load()} variant="ghost" disabled={busy} testID="notifications-refresh" />
        </View>
      </View>
      {error ? <Banner tone="error" message={error} testID="notifications-error-banner" /> : null}
      {loading && !notifications.length ? <Text style={styles.cardBodyMuted}>Loading alerts…</Text> : null}
      {!loading && !error && unreadCount !== null && !notifications.length ? (
        <View style={styles.alertRow} testID="notifications-empty">
          <Text style={styles.dataTitle}>{showUnreadOnly ? "No unread alerts" : "No alerts yet"}</Text>
          <Text style={styles.cardBodyMuted}>{showUnreadOnly ? "Choose All alerts to see earlier updates." : "New activity will appear here."}</Text>
        </View>
      ) : null}
      <View style={styles.stackSmall}>
        {notifications.map((item) => {
          const action = alertDestination(item.type, item.data);
          return (
            <View key={item.id} style={styles.alertRow} testID={`notifications-item-${item.id}`}>
              <View style={styles.roleRow}>
                <Text style={styles.dataMeta}>{alertCategory(item.type)} · {formatDate(item.createdAt)}</Text>
                {!item.read ? <StatusLabel label="Unread" /> : null}
              </View>
              <Text style={styles.dataTitle}>{item.title}</Text>
              <Text style={styles.cardBodyMuted}>{item.body}</Text>
              {action ? <AppButton label={action.label} variant="secondary" onPress={() => onOpen(action.route, action.jobId)} testID={`notifications-open-${item.id}`} /> : null}
              {!item.read ? (
                <AppButton label={updating === item.id ? "Marking alert…" : "Mark as read"} variant="ghost"
                  disabled={busy} onPress={() => void load(undefined, { id: item.id, previousCount: unreadCount })}
                  testID={`notifications-mark-read-${item.id}`} />
              ) : null}
            </View>
          );
        })}
      </View>
      {nextCursor ? (
        <AppButton label={loading ? "Loading alerts…" : "Load more alerts"} onPress={() => void load(nextCursor)}
          variant="secondary" disabled={busy} testID="notifications-load-more" />
      ) : null}
    </ScrollView>
  );
}
