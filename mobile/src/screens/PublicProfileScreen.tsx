import type { JSX } from "react";
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { AppState, Image, ScrollView, StyleSheet, Text, View } from "react-native";
import { isMemberId } from "@illamhelp/shared-types/registration";
import {
  CONNECTION_REQUEST_FOLLOW_UP,
  CONNECTION_REQUEST_UNCONFIRMED,
  connectionRequestResult,
  type ConnectionRequestResult
} from "@illamhelp/shared-types";

import {
  AuthenticatedUser,
  getProfileByUserId,
  listPublicApprovedMediaPage,
  ProfileRecord,
  PublicMediaAssetRecord,
  requestConnection
} from "../api";
import { approvedMedia } from "../MediaUploadPanel";
import { MediaPreviewList } from "../MediaPreviewList";
import { SafetyActions } from "../SafetyActions";
import { AppButton, Banner, SectionCard } from "../components";
import { useAppStyles, useAppTheme } from "../theme-context";
import { asError, shouldForceSignOut } from "../utils";
import { memberDetails } from "../member-details";

function createLocalStyles(colors: ReturnType<typeof useAppTheme>["colors"]) {
  return StyleSheet.create({
    hero: {
      borderRadius: 12,
      padding: 18,
      backgroundColor: colors.surface,
      borderWidth: 1,
      borderColor: colors.line,
      gap: 14
    },
    identityRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 14
    },
    avatar: {
      width: 84,
      height: 84,
      borderRadius: 24,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: colors.surfaceAlt,
      borderWidth: 1,
      borderColor: colors.line,
      overflow: "hidden"
    },
    avatarImage: {
      width: "100%",
      height: "100%"
    },
    avatarText: {
      color: colors.brandText,
      fontSize: 32,
      fontWeight: "800",
      lineHeight: 38
    },
    name: {
      color: colors.ink,
      fontSize: 26,
      fontWeight: "700",
      lineHeight: 31
    },
    meta: {
      color: colors.muted,
      fontSize: 14,
      lineHeight: 20
    },
    detailList: {
      gap: 8
    }
  });
}

function profileLocation(profile: ProfileRecord): string {
  return [profile.city, profile.area].filter(Boolean).join(", ") || "Location not shared";
}

function deniedStatus(error: unknown) {
  if (!(error instanceof Error)) return;
  const status = "statusCode" in error ? error.statusCode : "status" in error ? error.status : undefined;
  if (status === 401 || status === 403 || status === 404 || status === 410) return status;
}

export function PublicProfileScreen({
  accessToken,
  user,
  targetUserId,
  onBack,
  onSessionInvalid
}: {
  accessToken: string;
  user: AuthenticatedUser;
  targetUserId: string;
  onBack: () => void;
  onSessionInvalid: () => void;
}): JSX.Element {
  const styles = useAppStyles();
  const theme = useAppTheme();
  const localStyles = useMemo(() => createLocalStyles(theme.colors), [theme.colors]);
  const [profile, setProfile] = useState<ProfileRecord | null>(null);
  const [mediaAssets, setMediaAssets] = useState<PublicMediaAssetRecord[]>([]);
  const [mediaError, setMediaError] = useState<"restricted" | { message: string } | null>(null);
  const [mediaCursor, setMediaCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [requestResult, setRequestResult] = useState<ConnectionRequestResult | null>(null);
  const [blocked, setBlocked] = useState(false);
  const [requestLoading, setRequestLoading] = useState(false);
  const contacts = profile && memberDetails(profile);

  const profileMedia = useMemo(
    () => approvedMedia(mediaAssets.filter((asset) => asset.purpose === "profile")),
    [mediaAssets]
  );
  const profilePicture = profileMedia.find((asset) => asset.kind === "image") ?? null;
  const isOwnProfile = user.publicUserId.toLowerCase() === targetUserId.toLowerCase();

  const profileRead = useRef(0);
  const pendingRequest = useRef<number | null>(null);
  // Close the gallery and invalidate both in-flight reads and invitation replies.
  const clearProfile = useCallback(() => {
    profileRead.current++;
    pendingRequest.current = null;
    setProfile(null);
    setMediaAssets([]);
    setMediaCursor(null);
    setMediaError(null);
    setLoading(false);
    setError(null);
    setRequestResult(null);
    setRequestLoading(false);
    setBlocked(false);
  }, []);
  const onBlocked = () => {
    clearProfile();
    setBlocked(true);
  };
  const loadProfile = useCallback(async (): Promise<void> => {
    clearProfile();
    const read = profileRead.current;
    setLoading(true);
    try {
      const profileRecord = await getProfileByUserId(targetUserId, accessToken);
      if (read !== profileRead.current) return;
      if (targetUserId !== targetUserId.trim() || !isMemberId(targetUserId) || !isMemberId(profileRecord.userId) ||
          profileRecord.userId.toLowerCase() !== targetUserId.toLowerCase()) {
        setError("Couldn’t confirm this profile. Go back to People and try again.");
        return;
      }
      setProfile(profileRecord);
      try {
        const mediaPage = await listPublicApprovedMediaPage(targetUserId, accessToken);
        if (read !== profileRead.current) return;
        setMediaAssets(mediaPage.items);
        setMediaCursor(mediaPage.nextCursor);
      } catch (mediaFailure) {
        if (read !== profileRead.current) return;
        // A stranger can read a public profile but cannot open its gallery.
        const denied = deniedStatus(mediaFailure);
        if (denied && (denied !== 403 || Object.values(profileRecord.visibility).some(Boolean))) throw mediaFailure;
        setMediaError(denied === 403 ? "restricted" : {
          message: asError(mediaFailure, "Couldn’t load photos and videos. Refresh this profile.")
        });
      }
    } catch (requestError) {
      if (read !== profileRead.current) return;
      clearProfile();
      setError(asError(requestError, "Couldn’t load this profile. Go back and try opening it again."));
      if (shouldForceSignOut(requestError)) {
        onSessionInvalid();
      }
    } finally {
      if (read === profileRead.current) setLoading(false);
    }
  }, [accessToken, clearProfile, onSessionInvalid, targetUserId, user.publicUserId]);

  useLayoutEffect(() => {
    if (AppState.currentState == null || AppState.currentState === "active") void loadProfile();
    const subscription = AppState.addEventListener("change", state => {
      if (state === "active") {
        void loadProfile();
      } else {
        // Don't expose yesterday's permissions on the first frame after resume.
        clearProfile();
      }
    });
    return () => { profileRead.current++; subscription.remove(); };
  }, [clearProfile, loadProfile]);

  const loadMoreMedia = async (): Promise<void> => {
    if (!mediaCursor) return;
    const read = profileRead.current;
    if (loading) return;
    setLoading(true);
    try {
      const page = await listPublicApprovedMediaPage(targetUserId, accessToken, mediaCursor);
      if (read !== profileRead.current) return;
      setMediaAssets((previous) => [...previous, ...page.items]);
      setMediaCursor(page.nextCursor);
    } catch (cause) {
      if (read !== profileRead.current) return;
      const message = asError(cause, "Couldn’t load photos and videos. Refresh this profile.");
      if (deniedStatus(cause)) {
        clearProfile();
        setError(message);
      } else {
        setMediaAssets([]);
        setMediaCursor(null);
        setMediaError({ message });
      }
      if (shouldForceSignOut(cause)) onSessionInvalid();
    } finally {
      if (read === profileRead.current) setLoading(false);
    }
  };

  const onRequestConnection = async (): Promise<void> => {
    const read = profileRead.current;
    if (!profile || isOwnProfile || requestResult || pendingRequest.current === read) return;
    pendingRequest.current = read;
    setRequestLoading(true);
    setError(null);
    try {
      const row = await requestConnection({ targetUserId: profile.userId, viewerId: user.publicUserId }, accessToken);
      if (read !== profileRead.current) return;
      const result = connectionRequestResult(row, user.publicUserId, profile.userId);
      if (result) setRequestResult(result);
      else setError(CONNECTION_REQUEST_UNCONFIRMED);
    } catch (requestError) {
      if (read !== profileRead.current) return;
      if (deniedStatus(requestError)) clearProfile();
      setError(asError(requestError, CONNECTION_REQUEST_UNCONFIRMED));
      if (shouldForceSignOut(requestError)) {
        onSessionInvalid();
      }
    } finally {
      if (read === profileRead.current) {
        pendingRequest.current = null;
        setRequestLoading(false);
      }
    }
  };

  return (
    <ScrollView
      contentContainerStyle={styles.screenScroll}
      testID="public-profile-scroll"
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      automaticallyAdjustKeyboardInsets
    >
      <View style={styles.screenHeader}>
        <Text style={styles.pill}>Profile</Text>
        <Text style={styles.screenTitle}>{profile?.displayName ?? "Member profile"}</Text>
        <Text style={styles.screenSubtitle}>See profile details and approved media available to you.</Text>
      </View>
      <AppButton label="Back to people" onPress={onBack} variant="ghost" testID="public-profile-back" />
      {error ? <Banner tone="error" message={error} testID="public-profile-error" /> : null}
      {error && !profile ? <AppButton label="Refresh profile" onPress={() => void loadProfile()} variant="secondary" /> : null}
      {blocked ? <Banner tone="success" message="Member blocked." testID="public-profile-success" /> : null}
      {requestResult ? <Banner tone={requestResult.tone} message={requestResult.message}
        testID={`public-profile-${requestResult.tone}`} /> : null}
      {loading ? <Text style={styles.cardBodyMuted}>Loading profile...</Text> : null}
      {!isOwnProfile && (profile || error) ? (
        <SafetyActions key={targetUserId} accessToken={accessToken} onSessionInvalid={onSessionInvalid}
          subjectType="member" subjectId={targetUserId} label="Report member" disabled={requestLoading}
          block={{ userId: targetUserId, name: profile?.displayName ?? targetUserId, onBlocked }} />
      ) : null}
      {profile && contacts ? (
        <>
          <View style={localStyles.hero}>
            <Text style={styles.pill}>Member details</Text>
            <View style={localStyles.identityRow}>
              <View style={localStyles.avatar}>
                {profilePicture ? (
                  <Image source={{ uri: profilePicture.downloadUrl }} style={localStyles.avatarImage} resizeMode="cover" />
                ) : (
                  <Text style={localStyles.avatarText}>{profile.displayName.slice(0, 1).toUpperCase()}</Text>
                )}
              </View>
              <View style={{ flex: 1, gap: 4 }}>
                <Text style={localStyles.name}>{profile.displayName}</Text>
                {profile.verified && <Text style={styles.pill}>Verified</Text>}
                <Text style={localStyles.meta}>Member ID: {profile.userId}</Text>
                <Text style={localStyles.meta}>{profileLocation(profile)}</Text>
                <Text style={localStyles.meta}>
                  {profile.serviceCategories.slice(0, 2).join(", ") || "Services not shared"}
                </Text>
              </View>
            </View>
          </View>

          <SectionCard variant="record" title="Approved photos and videos">
            {mediaError ? (
              <>
                {mediaError === "restricted" ? (
                  <Banner tone="info" message={requestResult
                    ? "Only connections can see approved photos and videos."
                    : "Connect with this member to see their approved photos and videos."} />
                ) : <Banner tone="error" message={mediaError.message} />}
                <AppButton label="Refresh profile" onPress={() => void loadProfile()} variant="secondary" />
              </>
            ) : loading && !profileMedia.length ? <Text style={styles.cardBodyMuted}>Loading photos and videos…</Text> : (
              <>
                <Text style={styles.cardBodyMuted}>
                  {profileMedia.length} approved {profileMedia.length === 1 ? "file" : "files"} you can see. Verification documents stay private.
                </Text>
                <MediaPreviewList
                  items={profileMedia}
                  reporting={isOwnProfile ? undefined : { accessToken, onSessionInvalid }}
                  emptyText="No approved profile photos or videos are visible to you."
                  testID="public-profile-media"
                />
                {mediaCursor ? (
                  <AppButton
                    label="Load more media"
                    disabled={loading}
                    onPress={() => {
                      void loadMoreMedia();
                    }}
                    variant="secondary"
                    testID="public-profile-media-load-more"
                  />
                ) : null}
              </>
            )}
          </SectionCard>

          <SectionCard title="Contact details">
            <View style={localStyles.detailList}>
              <Text selectable style={styles.dataMeta} testID="member-email">Email · {contacts.email}</Text>
              <Text selectable style={styles.dataMeta} testID="member-phone">Phone · {contacts.phone}</Text>
              <Text selectable style={styles.dataMeta} testID="member-alternate-phone">Alternate phone · {contacts.alternatePhone}</Text>
              <Text selectable style={styles.dataMeta} testID="member-address">Address · {contacts.fullAddress}</Text>
              <Text style={styles.dataMeta} testID="member-rating">Rating · {contacts.rating}</Text>
            </View>
          </SectionCard>

          <SectionCard title="Connection request">
            <Text style={styles.cardBodyMuted}>
              {isOwnProfile ? "This is your own profile." : requestResult ? CONNECTION_REQUEST_FOLLOW_UP :
                "Send a connection request before asking for private contact details."}
            </Text>
            {!isOwnProfile ? (
              <AppButton
                label={requestResult?.label ?? (requestLoading ? "Sending request…" : "Send connection request")}
                onPress={() => {
                  void onRequestConnection();
                }}
                loading={requestLoading}
                disabled={requestLoading || !!requestResult}
                testID="public-profile-request"
              />
            ) : null}
          </SectionCard>
        </>
      ) : null}
    </ScrollView>
  );
}
