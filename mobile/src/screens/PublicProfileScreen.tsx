import type { JSX } from "react";
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { AppState, Image, ScrollView, StyleSheet, Text, View } from "react-native";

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
  const [mediaError, setMediaError] = useState<string | null>(null);
  const [mediaCursor, setMediaCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [requestMessage, setRequestMessage] = useState<string | null>(null);
  const [requestLoading, setRequestLoading] = useState(false);
  const contacts = profile && memberDetails(profile);

  const profileMedia = useMemo(
    () => approvedMedia(mediaAssets.filter((asset) => asset.purpose === "profile")),
    [mediaAssets]
  );
  const profilePicture = profileMedia.find((asset) => asset.kind === "image") ?? null;
  const isOwnProfile = user.publicUserId === targetUserId;

  const profileRead = useRef(0);
  const onBlocked = () => {
    profileRead.current++;
    setProfile(null);
    setMediaAssets([]);
    setMediaCursor(null);
    setLoading(false);
    setError(null);
    setRequestMessage("Member blocked.");
  };
  const loadProfile = useCallback(async (): Promise<void> => {
    const read = ++profileRead.current;
    setLoading(true);
    setProfile(null);
    setMediaAssets([]);
    setMediaCursor(null);
    setMediaError(null);
    setError(null);
    setRequestMessage(null);
    setRequestLoading(false);
    try {
      const profileRecord = await getProfileByUserId(targetUserId, accessToken);
      if (read !== profileRead.current) return;
      if (profileRecord.userId !== targetUserId) {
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
        if (shouldForceSignOut(mediaFailure)) throw mediaFailure;
        setMediaError(asError(mediaFailure, "Couldn’t load photos and videos. Refresh this profile."));
      }
    } catch (requestError) {
      if (read !== profileRead.current) return;
      const message = asError(requestError, "Couldn’t load this profile. Go back and try opening it again.");
      setError(message);
      setProfile(null);
      setMediaAssets([]);
      setMediaCursor(null);
      if (shouldForceSignOut(requestError)) {
        onSessionInvalid();
      }
    } finally {
      if (read === profileRead.current) setLoading(false);
    }
  }, [accessToken, onSessionInvalid, targetUserId]);

  useLayoutEffect(() => {
    if (AppState.currentState == null || AppState.currentState === "active") void loadProfile();
    const subscription = AppState.addEventListener("change", state => {
      if (state === "active") {
        void loadProfile();
      } else {
        // Don't expose yesterday's permissions on the first frame after resume.
        profileRead.current++;
        setProfile(null);
        setMediaAssets([]);
        setMediaCursor(null);
      }
    });
    return () => { profileRead.current++; subscription.remove(); };
  }, [loadProfile]);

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
      setMediaAssets([]);
      setMediaCursor(null);
      setMediaError(asError(cause, "Couldn’t load photos and videos. Refresh this profile."));
      if (shouldForceSignOut(cause)) onSessionInvalid();
    } finally {
      if (read === profileRead.current) setLoading(false);
    }
  };

  const onRequestConnection = async (): Promise<void> => {
    const read = profileRead.current;
    setRequestLoading(true);
    setRequestMessage(null);
    setError(null);
    try {
      await requestConnection({ targetUserId }, accessToken);
      if (read === profileRead.current) setRequestMessage("Connection request sent.");
    } catch (requestError) {
      if (read !== profileRead.current) return;
      const message = asError(requestError, "Couldn’t send the request. Return to People and check your connection status.");
      setError(message);
      if (shouldForceSignOut(requestError)) {
        onSessionInvalid();
      }
    } finally {
      if (read === profileRead.current) setRequestLoading(false);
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
      {requestMessage ? <Banner tone="success" message={requestMessage} testID="public-profile-success" /> : null}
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
                <Banner tone="error" message={mediaError} />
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
              {isOwnProfile ? "This is your own profile." : "Send a connection request before asking for private contact details."}
            </Text>
            {!isOwnProfile ? (
              <AppButton
                label={requestMessage ? "Request sent" : requestLoading ? "Sending request…" : "Send connection request"}
                onPress={() => {
                  void onRequestConnection();
                }}
                loading={requestLoading}
                disabled={requestLoading || !!requestMessage}
                testID="public-profile-request"
              />
            ) : null}
          </SectionCard>
        </>
      ) : null}
    </ScrollView>
  );
}
