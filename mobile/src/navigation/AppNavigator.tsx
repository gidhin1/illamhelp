import type { JSX } from "react";
import React, { useEffect, useMemo, useState } from "react";
import { BackHandler, View } from "react-native";

import type { ThemePreference } from "@illamhelp/shared-types";

import { AuthenticatedUser } from "../api";
import { watchUnreadCount } from "../alert-refresh";
import { MobileShell } from "./MobileShell";
import type { MobileRouteKey } from "./registry";
import { HomeScreen } from "../screens/HomeScreen";
import { NotificationsScreen } from "../screens/NotificationsScreen";
import { JobsScreen } from "../screens/JobsScreen";
import { ConnectionsScreen } from "../screens/ConnectionsScreen";
import { ConsentScreen } from "../screens/ConsentScreen";
import { VerificationScreen } from "../screens/VerificationScreen";
import { ProfileScreen } from "../screens/ProfileScreen";
import { PublicProfileScreen } from "../screens/PublicProfileScreen";
import { LegalHelpScreen } from "../screens/LegalHelpScreen";
import { SettingsScreen } from "../screens/SettingsScreen";
import { AnalyticsConsentBanner } from "../AnalyticsConsentBanner";
import { trackPageView } from "../analytics";

export function AppNavigator({
  accessToken,
  user,
  focusedJobId, setFocusedJobId,
  signOut,
  onSessionInvalid,
  themePreference,
  setThemePreference
}: {
  focusedJobId: string | null;
  setFocusedJobId: (id: string | null) => void;
  accessToken: string;
  user: AuthenticatedUser;
  signOut: () => boolean;
  onSessionInvalid: () => void;
  themePreference: ThemePreference;
  setThemePreference: (preference: ThemePreference) => void;
}): JSX.Element {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [jobsExpanded, setJobsExpanded] = useState(false);
  const [currentRoute, setCurrentRoute] = useState<MobileRouteKey>("home");
  const [selectedProfileUserId, setSelectedProfileUserId] = useState<string | null>(null);
  const [unreadAlertsCount, setUnreadAlertsCount] = useState<number | null>();
  const inboxVisible = currentRoute === "alerts" && !focusedJobId;

  useEffect(() => {
    if (!drawerOpen || inboxVisible) return;
    setUnreadAlertsCount(undefined);
    return watchUnreadCount(accessToken, setUnreadAlertsCount, true);
  }, [accessToken, drawerOpen, inboxVisible]);

  useEffect(() => {
    setDrawerOpen(false);
  }, [currentRoute]);


  useEffect(() => {
    trackPageView(currentRoute);
  }, [currentRoute]);

  useEffect(() => {
    if (!focusedJobId && !selectedProfileUserId) return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      if (focusedJobId) setFocusedJobId(null);
      else setSelectedProfileUserId(null);
      return true;
    });
    return () => subscription.remove();
  }, [focusedJobId, setFocusedJobId, selectedProfileUserId]);

  const navigateTo = (key: MobileRouteKey): void => {
    setFocusedJobId(null);
    setSelectedProfileUserId(null);
    setCurrentRoute(key);
  };

  const shellProps = useMemo(
    () => ({
      currentRoute,
      drawerOpen,
      jobsExpanded,
      unreadAlertsCount,
      user,
      themePreference,
      setThemePreference,
      onToggleDrawer: () => setDrawerOpen((open) => !open),
      onToggleJobsExpanded: () => setJobsExpanded((open) => !open),
      onNavigate: navigateTo,
      onSignOut: signOut
    }),
    [currentRoute, drawerOpen, jobsExpanded, unreadAlertsCount, user, themePreference, setThemePreference, signOut]
  );

  const renderRoute = (): React.ReactNode => {
    switch (currentRoute) {
      case "home":
        return (
          <HomeScreen
            active={!focusedJobId}
            onOpenJob={setFocusedJobId}
            accessToken={accessToken}
            onSessionInvalid={onSessionInvalid}
            onNavigate={navigateTo}
          />
        );
      case "people":
        return (
          <>
            <View style={selectedProfileUserId ? { display: "none" } : { flex: 1 }}>
              <ConnectionsScreen
                accessToken={accessToken}
                user={user}
                active={!selectedProfileUserId}
                onSessionInvalid={onSessionInvalid}
                onDiscoverProfile={setSelectedProfileUserId}
              />
            </View>
            {selectedProfileUserId ? (
              <PublicProfileScreen
                accessToken={accessToken}
                user={user}
                targetUserId={selectedProfileUserId}
                onBack={() => setSelectedProfileUserId(null)}
                onSessionInvalid={onSessionInvalid}
              />
            ) : null}
          </>
        );
      case "profile":
        return (
          <ProfileScreen
            accessToken={accessToken}
            user={user}
            onSessionInvalid={onSessionInvalid}
            onSignOut={signOut}
            onManageSharing={() => navigateTo("privacy")}
            onOpenVerification={() => navigateTo("verify")}
          />
        );
      case "verify":
        return <VerificationScreen accessToken={accessToken} onSessionInvalid={onSessionInvalid} />;
      case "jobs-discover":
      case "jobs-posted":
      case "jobs-applications":
      case "jobs-assigned":
        return <JobsScreen key={currentRoute} active={!focusedJobId} accessToken={accessToken} user={user} onSessionInvalid={onSessionInvalid}
          section={currentRoute === "jobs-posted" ? "posted" : currentRoute === "jobs-assigned" ? "assigned" : currentRoute === "jobs-applications" ? "applications" : "discover"}
          onOpenJob={setFocusedJobId} onBack={() => setFocusedJobId(null)} />;
      case "alerts":
        return (
          <NotificationsScreen
            accessToken={accessToken}
            onSessionInvalid={onSessionInvalid}
            unreadCount={unreadAlertsCount}
            onUnreadCountChange={setUnreadAlertsCount}
            onOpen={(route, jobId) => jobId ? setFocusedJobId(jobId) : navigateTo(route)}
          />
        );
      case "privacy":
        return <ConsentScreen accessToken={accessToken} user={user} onSessionInvalid={onSessionInvalid} />;
      case "settings":
        return <SettingsScreen onOpen={navigateTo} accessToken={accessToken} onSignOut={signOut} />;
      case "help":
        return <LegalHelpScreen onOpen={navigateTo} accessToken={accessToken} onSessionInvalid={onSessionInvalid} />;
      default:
        return <HomeScreen active={!focusedJobId} onOpenJob={setFocusedJobId} accessToken={accessToken} onSessionInvalid={onSessionInvalid} onNavigate={navigateTo} />;
    }
  };

  return (
    <>
      <MobileShell {...shellProps} currentRoute={currentRoute}>
        <View style={focusedJobId ? { display: "none" } : { flex: 1 }}>
          {(!focusedJobId || currentRoute === "home" || currentRoute.startsWith("jobs-")) && renderRoute()}
        </View>
        {focusedJobId ? <JobsScreen key={focusedJobId} accessToken={accessToken} user={user} onSessionInvalid={onSessionInvalid}
          focusedJobId={focusedJobId} onOpenJob={setFocusedJobId} onBack={() => setFocusedJobId(null)} /> : null}
      </MobileShell>
      {currentRoute !== "settings" ? <AnalyticsConsentBanner /> : null}
    </>
  );
}
