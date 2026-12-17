import { filterRecentJobs, type RecentJobFilter } from "@illamhelp/shared-types";
import type { JSX } from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";

import { DashboardResponse, formatDate, getMyDashboard } from "../api";
import { AppButton, Banner, CardSurface, SectionCard, StatusLabel } from "../components";
import { asError, shouldForceSignOut } from "../utils";
import { useAppStyles, useAppTheme } from "../theme-context";

function createLocalStyles(colors: ReturnType<typeof useAppTheme>["colors"]) {
  return StyleSheet.create({
    filters: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
    filter: { minHeight: 44, paddingHorizontal: 12, justifyContent: "center", borderRadius: 12 },
    selected: { backgroundColor: colors.surfaceAlt },
    filterLabel: { color: colors.ink, fontWeight: "600" },
    selectedLabel: { color: colors.brandText },
    heading: { flexDirection: "row", flexWrap: "wrap", alignItems: "baseline", justifyContent: "space-between", gap: 8 }
  });
}

export function HomeScreen({
  active,
  onOpenJob,
  accessToken,
  onSessionInvalid,
  onNavigate
}: {
  active: boolean;
  onOpenJob: (id: string) => void;
  accessToken: string;
  onSessionInvalid: () => void;
  onNavigate: (route: "jobs-discover" | "jobs-posted" | "people" | "privacy") => void;
}): JSX.Element {
  const styles = useAppStyles();
  const theme = useAppTheme();
  const localStyles = useMemo(() => createLocalStyles(theme.colors), [theme.colors]);
  const [dashboard, setDashboard] = useState<DashboardResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const revision = useRef(0);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<RecentJobFilter>("all");

  const load = useCallback(async (): Promise<void> => {
    const read = ++revision.current;
    setLoading(true);
    setError(null);
    try {
      const payload = await getMyDashboard(accessToken);
      if (read !== revision.current) return;
      setDashboard(payload);
      if (!payload.profile.city?.trim()) setFilter(current => current === "city" ? "all" : current);
    } catch (requestError) {
      if (read !== revision.current) return;
      setDashboard(null);
      const message = asError(requestError, "Couldn’t load your jobs and updates. Try again.");
      setError(message);
      if (shouldForceSignOut(requestError)) {
        onSessionInvalid();
      }
    } finally {
      if (read === revision.current) setLoading(false);
    }
  }, [accessToken, onSessionInvalid]);

  useEffect(() => {
    if (active) void load();
    return () => { revision.current++; };
  }, [active, load]);

  const city = dashboard?.profile.city?.trim();
  const filteredJobs = filterRecentJobs(dashboard?.recentJobs ?? [], filter, city);

  return (
    <ScrollView
      contentContainerStyle={styles.screenScroll}
      testID="home-scroll"
      refreshControl={<RefreshControl refreshing={loading} onRefresh={() => void load()} />}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      showsVerticalScrollIndicator={false}
    >
      <View style={styles.screenHeader}>
        <Text style={styles.screenTitle} accessibilityRole="header">Your jobs and updates</Text>
        <Text style={styles.screenSubtitle}>See your recent posts, connections and invitations.</Text>
        <AppButton label="Post a job" testID="home-post-job" onPress={() => onNavigate("jobs-posted")} />
      </View>

      {error ? <>
        <Banner tone="error" message={error} />
        <AppButton label="Retry home" variant="secondary" onPress={() => void load()} />
      </> : null}

      <View style={localStyles.heading}>
        <Text style={styles.cardTitle} accessibilityRole="header">Recent jobs</Text>
        {dashboard && <Text style={styles.cardBodyMuted} testID="home-recent-count">
          {filteredJobs.length} of {dashboard.recentJobs.length} recent {dashboard.recentJobs.length === 1 ? "post" : "posts"}
        </Text>}
      </View>
      <View style={localStyles.filters}>
        {([["all", "All"], ["active", "Active"], ["city", "City match"]] as const).map(([value, label]) => {
          const selected = filter === value;
          const disabled = !dashboard || (value === "city" && !city);
          return (
            <Pressable
              key={value}
              onPress={() => setFilter(value)}
              disabled={disabled}
              style={[localStyles.filter, selected && localStyles.selected]}
              testID={`home-filter-${value}`}
              accessibilityRole="button"
              accessibilityLabel={`${label} jobs`}
              accessibilityState={{ selected, disabled }}
            >
              <Text style={[localStyles.filterLabel, selected && localStyles.selectedLabel, disabled && styles.cardBodyMuted]}>{label}</Text>
            </Pressable>
          );
        })}
      </View>

      {dashboard && !city ? <Text style={styles.cardBodyMuted}>Add a city to your profile to use City match.</Text> : null}
      {city && filter === "city" ? <Text style={styles.cardBodyMuted}>Job locations that mention “{city}”.</Text> : null}
      {filter === "active" ? <Text style={styles.cardBodyMuted}>Ongoing bookings, from assignment until closure.</Text> : null}
      {loading ? <Text style={styles.cardBodyMuted}>Refreshing your jobs…</Text> : null}
      {!loading && dashboard && !filteredJobs.length ? (
        <SectionCard title={filter === "all" ? "No recent posts" : "No matching recent posts"} subtitle="Check all your posts or browse available jobs.">
          <AppButton label="View my posts" variant="secondary" onPress={() => onNavigate("jobs-posted")} />
          <AppButton label="Browse jobs" variant="ghost" onPress={() => onNavigate("jobs-discover")} />
        </SectionCard>
      ) : null}
      {filteredJobs.map((job) => (
        <CardSurface key={job.id} variant="record">
          <View style={localStyles.heading}>
            <Text style={styles.cardTitle} accessibilityRole="header">{job.title}</Text>
            <StatusLabel label={job.status.replaceAll("_", " ")} />
          </View>
          <Text style={styles.dataMeta}>{job.category} · {job.locationText}</Text>
          <Text style={styles.dataMeta}>Posted {formatDate(job.createdAt)}</Text>
          <AppButton label="View job details" accessibilityLabel={`View job details for ${job.title}`}
            variant="ghost" onPress={() => onOpenJob(job.id)} testID={`home-open-job-${job.id}`} />
        </CardSurface>
      ))}

      <SectionCard title="Account activity" variant="summary">
        {([
          ["Jobs you posted", dashboard?.metrics.totalJobs, "posted"],
          ["Accepted connections", dashboard?.metrics.totalConnections, "accepted"],
          ["Incoming connection requests", dashboard?.metrics.pendingConnections, "incoming"]
        ] as const).map(([label, count, id]) => (
          <View key={label} style={styles.summaryRow}>
            <Text style={[styles.cardBodyMuted, { flexShrink: 1 }]}>{label}</Text>
            <Text style={styles.dataTitle} testID={`home-count-${id}`}>{count ?? "—"}</Text>
          </View>
        ))}
        <AppButton label="Review connections" variant="ghost" onPress={() => onNavigate("people")} />
      </SectionCard>
      <SectionCard title="Contact sharing" subtitle="Choose who can see your contact details.">
        <AppButton label="Manage contact sharing" variant="ghost" onPress={() => onNavigate("privacy")} />
      </SectionCard>
    </ScrollView>
  );
}
