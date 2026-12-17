import { mediaChecksum } from "../media-checksum";
import type { JSX } from "react";

import {
  AuthenticatedUser, completeMediaUpload, requestMediaReview, createMediaUploadTicket,
  getMyProfile, listMyMediaPage, listPublicApprovedMediaPage, MediaAssetRecord, MediaKind, PublicMediaAssetRecord, ProfileRecord
} from "../api";

import { shouldForceSignOut, asError } from "../utils";
import { ProfileEditor } from "./ProfileEditor";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Image, ScrollView, StyleSheet, Text, View } from "react-native";
import * as DocumentPicker from "expo-document-picker";
import * as ImagePicker from "expo-image-picker";
import { AppButton, Banner, CardSurface, InputField, SectionCard, StatusLabel } from "../components";
import { MediaPreviewList } from "../MediaPreviewList";
import { SafetyActions } from "../SafetyActions";
import {
  approvedMedia,
  MediaUploadPanel,
  pendingReviewMedia,
  PickedMediaFile
} from "../MediaUploadPanel";
import { useAppStyles, useAppTheme } from "../theme-context";

function createLocalStyles(colors: ReturnType<typeof useAppTheme>["colors"]) {
  return StyleSheet.create({
    headerRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 14
    },
    avatar: {
      width: 68,
      height: 68,
      borderRadius: 34,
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
    avatarBadge: {
      position: "absolute",
      right: 4,
      bottom: 4,
      borderRadius: 999,
      backgroundColor: colors.ink,
      paddingHorizontal: 7,
      paddingVertical: 3
    },
    avatarBadgeText: {
      color: colors.onStrong,
      fontSize: 10,
      fontWeight: "800",
      lineHeight: 13
    },
    avatarText: {
      color: colors.ink,
      fontSize: 26,
      fontWeight: "700",
      lineHeight: 31
    },
    headerName: {
      color: colors.ink,
      fontSize: 28,
      lineHeight: 31,
      fontWeight: "700"
    },
    headerHandle: {
      color: colors.muted,
      fontSize: 14,
      lineHeight: 20
    },
    metaRow: {
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 8
    },
    metaChip: {
      borderRadius: 999,
      borderWidth: 1,
      borderColor: colors.line,
      backgroundColor: colors.surfaceAlt,
      paddingHorizontal: 12,
      paddingVertical: 8
    },
    metaChipLabel: {
      color: colors.ink,
      fontSize: 12,
      fontWeight: "700",
      lineHeight: 16
    }
  });
}

function inferMediaKind(contentType: string): MediaKind | null {
  if (contentType.startsWith("image/")) return "image";
  if (contentType.startsWith("video/")) return "video";
  return null;
}

function resolveUploadMedia(file: PickedMediaFile): { kind: MediaKind; contentType: string } | null {
  const normalizedType = file.mimeType.trim().toLowerCase();
  const kindFromType = inferMediaKind(normalizedType);
  if (kindFromType) {
    return { kind: kindFromType, contentType: normalizedType };
  }
  const extension = file.name.split(".").at(-1)?.toLowerCase();
  if (extension && ["jpg", "jpeg", "png", "webp", "gif", "heic", "heif"].includes(extension)) {
    return { kind: "image", contentType: extension === "jpg" ? "image/jpeg" : `image/${extension}` };
  }
  if (extension && ["mp4", "mov", "m4v", "webm"].includes(extension)) {
    return { kind: "video", contentType: extension === "mov" ? "video/quicktime" : `video/${extension}` };
  }
  return null;
}

export function ProfileScreen({
  accessToken,
  user,
  onSessionInvalid,
  onSignOut,
  onManageSharing,
  onOpenVerification
}: {
  accessToken: string;
  user: AuthenticatedUser;
  onSessionInvalid: () => void;
  onSignOut: () => void;
  onManageSharing: () => void;
  onOpenVerification: () => void;
}): JSX.Element {
  const styles = useAppStyles();
  const theme = useAppTheme();
  const localStyles = useMemo(() => createLocalStyles(theme.colors), [theme.colors]);
  const [profile, setProfile] = useState<ProfileRecord | null>(null);
  const profileRead = useRef(0);
  const profileWrite = useRef(0);
  const [editing, setEditing] = useState(false);
  // Collapsing the editor must not make a stale or uncertain save editable again.
  const [editorBusy, setEditorBusy] = useState(false);
  const [reloadReason, setReloadReason] = useState<string | null>(null);
  const [galleryOpen, setGalleryOpen] = useState(false);
  const [ownApprovedMedia, setOwnApprovedMedia] = useState<PublicMediaAssetRecord[]>([]);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [mediaAssets, setMediaAssets] = useState<MediaAssetRecord[]>([]);
  const [mediaCursor, setMediaCursor] = useState<string | null>(null);
  const [mediaUploading, setMediaUploading] = useState(false);
  const [galleryLoadError, setGalleryLoadError] = useState<string | null>(null);
  const [mediaError, setMediaError] = useState<string | null>(null);
  const [mediaSuccess, setMediaSuccess] = useState<string | null>(null);
  const [pickedProfileMediaFiles, setPickedProfileMediaFiles] = useState<PickedMediaFile[]>([]);
  const [pickedProfilePictureFile, setPickedProfilePictureFile] = useState<PickedMediaFile | null>(null);
  const [profilePictureUploading, setProfilePictureUploading] = useState(false);
  const [profilePictureError, setProfilePictureError] = useState<string | null>(null);
  const [profilePictureSuccess, setProfilePictureSuccess] = useState<string | null>(null);
  const [pendingProfilePicture, setPendingProfilePicture] = useState<MediaAssetRecord | null>(null);
  const [publicGalleryOwner, setPublicGalleryOwner] = useState("");
  const galleryHandle = publicGalleryOwner.trim().toLowerCase();
  const otherMember = galleryHandle !== user.publicUserId.toLowerCase();
  const [galleryBlocked, setGalleryBlocked] = useState(false);
  const [publicMediaAssets, setPublicMediaAssets] = useState<PublicMediaAssetRecord[]>([]);
  const [publicMediaCursor, setPublicMediaCursor] = useState<string | null>(null);
  const [publicGalleryLoading, setPublicGalleryLoading] = useState(false);
  const [publicGalleryError, setPublicGalleryError] = useState<string | null>(null);
  const profileApprovedMedia = useMemo(
    () => approvedMedia(ownApprovedMedia.filter((asset) => asset.purpose === "profile")),
    [ownApprovedMedia]
  );
  const currentProfilePicture = useMemo(
    () => profileApprovedMedia.find((asset) => asset.kind === "image") ?? null,
    [profileApprovedMedia]
  );

  const galleryRead = useRef(0);
  const loadPublicGallery = useCallback(async (ownerUserId: string): Promise<void> => {
    const read = ++galleryRead.current;
    const normalizedOwnerId = ownerUserId.trim().toLowerCase();
    if (!normalizedOwnerId) {
      setPublicGalleryError("Enter a member ID to load approved media.");
      setPublicMediaAssets([]);
      setPublicMediaCursor(null);
      setPublicGalleryLoading(false);
      return;
    }

    setPublicGalleryLoading(true);
    setPublicGalleryError(null);
    try {
      const page = await listPublicApprovedMediaPage(normalizedOwnerId, accessToken);
      if (read !== galleryRead.current) return;
      setPublicMediaAssets(page.items);
      setPublicMediaCursor(page.nextCursor);
    } catch (requestError) {
      if (read !== galleryRead.current) return;
      if (shouldForceSignOut(requestError)) onSessionInvalid();
      setPublicGalleryError(asError(requestError, "Couldn’t load these photos or videos. Check the member ID and your connection."));
      setPublicMediaAssets([]);
      setPublicMediaCursor(null);
    } finally {
      if (read === galleryRead.current) setPublicGalleryLoading(false);
    }
  }, [accessToken, onSessionInvalid]);

  const loadProfile = useCallback(async (): Promise<void> => {
    const read = ++profileRead.current;
    const write = profileWrite.current;
    const gallery = ++galleryRead.current;
    setPublicGalleryLoading(false);
    setGalleryLoadError(null);
    setLoading(true);
    setError(null);
    try {
      const record = await getMyProfile(accessToken);
      if (read !== profileRead.current) return;
      if (record.userId !== user.publicUserId) {
        setError("Couldn’t confirm your profile. Sign in again.");
        return;
      }
      // A faster save supersedes this snapshot, but its gallery still belongs to this member.
      if (write === profileWrite.current) setProfile(record);
      const [uploads, approved] = await Promise.allSettled([
        listMyMediaPage(accessToken), listPublicApprovedMediaPage(record.userId, accessToken)
      ]);
      if (read !== profileRead.current) return;
      if ([uploads, approved].some(result => result.status === "rejected" && shouldForceSignOut(result.reason))) {
        onSessionInvalid();
        return;
      }
      setMediaAssets(uploads.status === "fulfilled" ? uploads.value.items : []);
      setMediaCursor(uploads.status === "fulfilled" ? uploads.value.nextCursor : null);
      const own = approved.status === "fulfilled" ? approved.value.items : [];
      setOwnApprovedMedia(own);
      if (uploads.status === "rejected" || approved.status === "rejected") {
        setGalleryLoadError("Couldn’t load all your photos and videos. Refresh your profile.");
      }
      if (gallery === galleryRead.current) {
        setGalleryBlocked(false);
        setPublicGalleryOwner(record.userId);
        setPublicGalleryError(approved.status === "rejected" ? "Couldn’t load your approved media. Try again." : null);
        setPublicMediaAssets(own);
        setPublicMediaCursor(approved.status === "fulfilled" ? approved.value.nextCursor : null);
      }
    } catch (requestError) {
      if (read !== profileRead.current || write !== profileWrite.current) return;
      const message = asError(requestError, "Couldn’t load your profile. Refresh and try again.");
      setError(message);
      if (shouldForceSignOut(requestError)) {
        onSessionInvalid();
      }
    } finally {
      if (read === profileRead.current) setLoading(false);
    }
  }, [accessToken, onSessionInvalid, user.publicUserId]);

  const loadMoreMedia = async (): Promise<void> => {
    if (!mediaCursor || loading) return;
    const read = profileRead.current;
    setLoading(true);
    try {
      const page = await listMyMediaPage(accessToken, mediaCursor);
      if (read !== profileRead.current) return;
      setMediaAssets(previous => [...previous, ...page.items]);
      setMediaCursor(page.nextCursor);
    } catch (cause) {
      if (read !== profileRead.current) return;
      if (shouldForceSignOut(cause)) onSessionInvalid();
      setGalleryLoadError("Couldn’t load more uploads. Refresh your profile.");
    } finally {
      if (read === profileRead.current) setLoading(false);
    }
  };

  const loadMorePublicMedia = async (): Promise<void> => {
    if (!publicMediaCursor || publicGalleryLoading) return;
    const read = ++galleryRead.current;
    setPublicGalleryLoading(true);
    try {
      const page = await listPublicApprovedMediaPage(publicGalleryOwner.trim().toLowerCase(), accessToken, publicMediaCursor);
      if (read !== galleryRead.current) return;
      setPublicMediaAssets(previous => [...previous, ...page.items]);
      setPublicMediaCursor(page.nextCursor);
    } catch (cause) {
      if (read !== galleryRead.current) return;
      setPublicMediaAssets([]);
      setPublicMediaCursor(null);
      setPublicGalleryError(asError(cause, "Couldn’t load more files. Check the member ID and try again."));
      if (shouldForceSignOut(cause)) onSessionInvalid();
    } finally {
      if (read === galleryRead.current) setPublicGalleryLoading(false);
    }
  };

  useEffect(() => {
    void loadProfile();
    return () => { profileRead.current++; galleryRead.current++; };
  }, [loadProfile]);

  const onPickProfileMedia = useCallback(async (): Promise<void> => {
    setMediaError(null);
    setMediaSuccess(null);
    const result = await DocumentPicker.getDocumentAsync({
      type: ["image/*", "video/*"],
      multiple: true,
      copyToCacheDirectory: true
    });
    if (result.canceled) {
      return;
    }
    const files: PickedMediaFile[] = [];
    for (const asset of result.assets) {
      if (!asset?.mimeType || !asset.size) {
        setMediaError("Choose images or videos with readable file sizes.");
        return;
      }
      if (!resolveUploadMedia({
        uri: asset.uri,
        name: asset.name || `profile-media-${Date.now()}`,
        mimeType: asset.mimeType,
        size: asset.size
      })) {
        setMediaError("Only profile photos and videos are supported.");
        return;
      }
      files.push({
        uri: asset.uri,
        name: asset.name || `profile-media-${Date.now()}`,
        mimeType: asset.mimeType,
        size: asset.size
      });
    }
    setPickedProfileMediaFiles((previous) => [...previous, ...files]);
  }, []);

  const onCaptureProfileMedia = useCallback(async (): Promise<void> => {
    setMediaError(null);
    setMediaSuccess(null);
    const permission = await ImagePicker.requestCameraPermissionsAsync();
    if (!permission.granted) {
      setMediaError("Allow camera access to take profile photos or videos.");
      return;
    }
    const result = await ImagePicker.launchCameraAsync({
      mediaTypes: ImagePicker.MediaTypeOptions.All,
      quality: 0.85,
      videoMaxDuration: 60
    });
    if (result.canceled) {
      return;
    }
    const asset = result.assets[0];
    const mimeType = asset.mimeType ?? (asset.type === "video" ? "video/mp4" : "image/jpeg");
    const size = asset.fileSize ?? 0;
    if (!size) {
      setMediaError("Choose an image or video with a readable file size.");
      return;
    }
    if (!resolveUploadMedia({
      uri: asset.uri,
      name: asset.fileName || `profile-media-${Date.now()}`,
      mimeType,
      size
    })) {
      setMediaError("Only profile photos and videos are supported.");
      return;
    }
    setPickedProfileMediaFiles((previous) => [...previous, {
      uri: asset.uri,
      name: asset.fileName || `profile-media-${Date.now()}`,
      mimeType,
      size
    }]);
  }, []);

  const uploadProfileFiles = useCallback(async (files: PickedMediaFile[]): Promise<MediaAssetRecord[]> => {
    const invalidFile = files.find((file) => !resolveUploadMedia(file));
    if (invalidFile) {
      throw new Error(`Only profile photos and videos are supported. Remove ${invalidFile.name}.`);
    }
    const completedUploads: MediaAssetRecord[] = [];
    for (const file of files) {
      const resolvedMedia = resolveUploadMedia(file);
      if (!resolvedMedia) continue;
      const ticket = await createMediaUploadTicket(
        {
          kind: resolvedMedia.kind,
          purpose: "profile",
          contentType: resolvedMedia.contentType,
          fileSizeBytes: file.size,
          checksumSha256: await mediaChecksum(file.uri),
          originalFileName: file.name
        },
        accessToken
      );

      const uploadResponse = await fetch(ticket.uploadUrl, {
        method: "PUT",
        headers: ticket.requiredHeaders,
        body: {
          uri: file.uri,
          name: file.name,
          type: resolvedMedia.contentType
        } as unknown as RequestInit["body"]
      });

      if (!uploadResponse.ok) {
        throw new Error(`Upload failed with status ${uploadResponse.status}`);
      }

      const etag = uploadResponse.headers.get("etag")?.replace(/"/g, "");
      const completed = await completeMediaUpload(
        ticket.mediaId,
        { etag: etag || undefined },
        accessToken
      );
      completedUploads.push(completed);
    }
    return completedUploads;
  }, [accessToken]);

  const onUploadProfileMedia = useCallback(async (): Promise<void> => {
    if (pickedProfileMediaFiles.length === 0) {
      setMediaError("Choose one or more profile photos or videos first.");
      return;
    }
    setMediaUploading(true);
    setMediaError(null);
    setMediaSuccess(null);
    try {
      const completedUploads = await uploadProfileFiles(pickedProfileMediaFiles);
      setMediaAssets((previous) => [
        ...completedUploads,
        ...previous.filter((item) => !completedUploads.some((completed) => completed.id === item.id))
      ]);
      setPickedProfileMediaFiles([]);
      setMediaSuccess(`${completedUploads.length} profile ${completedUploads.length === 1 ? "file" : "files"} uploaded for review.`);
    } catch (requestError) {
      const message = asError(requestError, "Unable to upload media");
      setMediaError(message);
      if (shouldForceSignOut(requestError)) {
        onSessionInvalid();
      }
    } finally {
      setMediaUploading(false);
    }
  }, [onSessionInvalid, pickedProfileMediaFiles, uploadProfileFiles]);

  const setProfilePictureFromAsset = useCallback((asset: ImagePicker.ImagePickerAsset): void => {
    const mimeType = asset.mimeType ?? "image/jpeg";
    const size = asset.fileSize ?? 0;
    const fileName = asset.fileName || `profile-picture-${Date.now()}.jpg`;
    const file: PickedMediaFile = {
      uri: asset.uri,
      name: fileName,
      mimeType,
      size
    };
    if (!size) {
      setProfilePictureError("Choose an image with a readable file size.");
      return;
    }
    if (resolveUploadMedia(file)?.kind !== "image") {
      setProfilePictureError("Choose an image file for your profile picture.");
      return;
    }
    setPickedProfilePictureFile(file);
    setProfilePictureError(null);
    setProfilePictureSuccess(null);
  }, []);

  const onPickProfilePicture = useCallback(async (): Promise<void> => {
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ImagePicker.MediaTypeOptions.Images,
      quality: 0.9,
      allowsEditing: true,
      aspect: [1, 1]
    });
    if (result.canceled) return;
    setProfilePictureFromAsset(result.assets[0]);
  }, [setProfilePictureFromAsset]);

  const onCaptureProfilePicture = useCallback(async (): Promise<void> => {
    const permission = await ImagePicker.requestCameraPermissionsAsync();
    if (!permission.granted) {
      setProfilePictureError("Allow camera access to take a profile picture.");
      return;
    }
    const result = await ImagePicker.launchCameraAsync({
      mediaTypes: ImagePicker.MediaTypeOptions.Images,
      quality: 0.9,
      allowsEditing: true,
      aspect: [1, 1]
    });
    if (result.canceled) return;
    setProfilePictureFromAsset(result.assets[0]);
  }, [setProfilePictureFromAsset]);

  const onUploadProfilePicture = useCallback(async (): Promise<void> => {
    if (!pickedProfilePictureFile) {
      setProfilePictureError("Choose a profile picture first.");
      return;
    }
    setProfilePictureUploading(true);
    setProfilePictureError(null);
    setProfilePictureSuccess(null);
    try {
      const completedUploads = await uploadProfileFiles([pickedProfilePictureFile]);
      const completedPicture = completedUploads.find((asset) => asset.kind === "image") ?? null;
      setMediaAssets((previous) => [
        ...completedUploads,
        ...previous.filter((item) => !completedUploads.some((completed) => completed.id === item.id))
      ]);
      setPendingProfilePicture(completedPicture);
      setPickedProfilePictureFile(null);
      setProfilePictureSuccess("Profile picture uploaded for review.");
    } catch (requestError) {
      const message = asError(requestError, "Couldn’t upload your profile picture. Choose an image and try again.");
      setProfilePictureError(message);
      if (shouldForceSignOut(requestError)) {
        onSessionInvalid();
      }
    } finally {
      setProfilePictureUploading(false);
    }
  }, [onSessionInvalid, pickedProfilePictureFile, uploadProfileFiles]);

  return (
    <ScrollView
      contentContainerStyle={styles.screenScroll}
      testID="profile-scroll"
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
    >
      <View style={styles.screenHeader}>
        <Text style={styles.pill}>Profile</Text>
        <Text style={styles.screenTitle}>Your profile</Text>
        <Text style={styles.screenSubtitle}>Edit your details and manage what you share.</Text>
      </View>
      {error ? <Banner tone="error" message={error} /> : null}
      <CardSurface variant="record">
	        <View style={localStyles.headerRow}>
	          <View style={localStyles.avatar}>
	            {pickedProfilePictureFile ? (
	              <Image source={{ uri: pickedProfilePictureFile.uri }} style={localStyles.avatarImage} resizeMode="cover" />
	            ) : currentProfilePicture ? (
	              <Image source={{ uri: currentProfilePicture.downloadUrl }} style={localStyles.avatarImage} resizeMode="cover" />
	            ) : (
	              <Text style={localStyles.avatarText}>
	                {(profile?.displayName ?? user.publicUserId).slice(0, 1).toUpperCase()}
	              </Text>
	            )}
	            {pickedProfilePictureFile || pendingProfilePicture ? (
	              <View style={localStyles.avatarBadge}>
	                <Text style={localStyles.avatarBadgeText}>
	                  {profilePictureUploading ? "Uploading" : "Review"}
	                </Text>
	              </View>
	            ) : null}
	          </View>
          <View style={{ flex: 1, gap: 4 }}>
            <Text style={localStyles.headerName}>{profile?.displayName ?? "IllamHelp member"}</Text>
            <Text style={localStyles.headerHandle}>@{profile?.userId ?? user.publicUserId}</Text>
          </View>
        </View>
        <View style={localStyles.metaRow}>
          {profile?.city ? (
            <View style={localStyles.metaChip}>
              <Text style={localStyles.metaChipLabel}>{profile.city}</Text>
            </View>
          ) : null}
          {profile?.area ? (
            <View style={localStyles.metaChip}>
              <Text style={localStyles.metaChipLabel}>{profile.area}</Text>
            </View>
          ) : null}
          {profile?.serviceCategories?.slice(0, 2).map((service) => (
            <View key={service} style={localStyles.metaChip}>
              <Text style={localStyles.metaChipLabel}>{service}</Text>
            </View>
          ))}
        </View>
        <Text style={styles.dataMeta} testID="profile-user-id">Member ID: {profile?.userId ?? user.publicUserId}</Text>
        {profile?.verified ? <StatusLabel label="Verified profile" tone="success" /> : null}
        <AppButton label="View verification" variant="ghost" onPress={onOpenVerification} />
        {profile ? (
          <AppButton
            label={editing ? "Close editor" : "Edit profile"}
            variant="secondary"
            expanded={editing}
            disabled={editorBusy}
            onPress={() => setEditing((open) => !open)}
            testID="profile-edit-toggle"
          />
        ) : null}
      </CardSurface>
      <SectionCard title="Contact sharing">
        <Text style={styles.cardBodyMuted}>
          See who can view your contact details, review requests, or stop sharing.
        </Text>
        <AppButton label="Manage contact sharing" variant="secondary" onPress={onManageSharing} testID="profile-contact-sharing" />
      </SectionCard>
      {profile && editing ? (
        <ProfileEditor
          accessToken={accessToken}
          initialProfile={profile}
          busy={editorBusy}
          setBusy={setEditorBusy}
          reloadReason={reloadReason}
          setReloadReason={setReloadReason}
          onSessionInvalid={onSessionInvalid}
          onProfileChange={(record) => {
            profileWrite.current++;
            setError(null);
            setProfile(record);
          }}
        />
      ) : null}
      <SectionCard title="Profile picture">
        <Text style={styles.cardBodyMuted}>
          After approval, your profile picture is visible to people who can see your profile media.
        </Text>
        {profilePictureError ? <Banner tone="error" message={profilePictureError} testID="profile-picture-error" /> : null}
        {profilePictureSuccess ? <Banner tone="success" message={profilePictureSuccess} testID="profile-picture-success" /> : null}
        {pickedProfilePictureFile ? (
          <Text style={styles.dataMeta} testID="profile-picture-selected">
            Selected: {pickedProfilePictureFile.name}
          </Text>
        ) : null}
        <View style={styles.mediaPickerActions}>
          <AppButton
            label="Take a photo"
            onPress={() => {
              void onCaptureProfilePicture();
            }}
            variant="secondary"
            disabled={profilePictureUploading}
            testID="profile-picture-camera"
          />
          <AppButton
            label="Choose a photo"
            onPress={() => {
              void onPickProfilePicture();
            }}
            variant="secondary"
            disabled={profilePictureUploading}
            testID="profile-picture-pick"
          />
        </View>
        <AppButton
          label={profilePictureUploading ? "Uploading photo…" : "Submit photo for review"}
          onPress={() => {
            void onUploadProfilePicture();
          }}
          loading={profilePictureUploading}
          disabled={profilePictureUploading || !pickedProfilePictureFile}
          testID="profile-picture-upload"
        />
      </SectionCard>
      <SectionCard title="Work samples">
        <MediaUploadPanel
          title="Profile photos and videos"
          description="Show examples of your work. Accepted connections can see them after approval."
          pickLabel="Choose photos or videos"
          cameraLabel="Take a photo or video"
          uploadLabel="Upload for review"
          pickedFiles={pickedProfileMediaFiles}
          pendingItems={pendingReviewMedia(mediaAssets.filter((asset) => asset.purpose === "profile"))}
          rejectedItems={mediaAssets.filter((asset) => asset.purpose === "profile" && asset.state === "rejected")}
          onRequestReview={async (mediaId) => {
            if (!accessToken) throw new Error("Sign in to request a review.");
            const updated = await requestMediaReview(mediaId, accessToken);
            setMediaAssets((previous) => previous.map((asset) => asset.id === updated.id ? updated : asset));
          }}
          uploading={mediaUploading}
          error={mediaError}
          success={mediaSuccess}
          testID="profile-media-upload"
          onPick={() => {
            void onPickProfileMedia();
          }}
          onCameraPick={() => {
            void onCaptureProfileMedia();
          }}
          onClear={() => setPickedProfileMediaFiles([])}
          onRemove={(index) => setPickedProfileMediaFiles((previous) => previous.filter((_, itemIndex) => itemIndex !== index))}
          onUpload={() => {
            void onUploadProfileMedia();
          }}
        />
        {galleryLoadError ? <>
          <Banner tone="error" message={galleryLoadError} />
          <AppButton label="Refresh profile" onPress={() => void loadProfile()} variant="secondary" disabled={loading} />
        </> : null}
        {!galleryLoadError && !loading && mediaAssets.length === 0 ? (
          <Text style={styles.cardBodyMuted}>No media uploaded yet.</Text>
        ) : null}
        {!galleryLoadError && mediaCursor ? (
          <AppButton
            label="Load more media" disabled={loading}
            onPress={() => {
              void loadMoreMedia();
            }}
            variant="secondary"
            testID="profile-media-load-more"
          />
        ) : null}
        <Text style={styles.fieldLabel}>Approved photos and videos</Text>
        {!galleryLoadError && !loading && <MediaPreviewList
          items={profileApprovedMedia}
          emptyText="No approved profile media yet."
          testID="profile-own-approved-media"
        />}
      </SectionCard>
      <AppButton
        label={galleryOpen ? "Hide member media preview" : "Preview a member’s approved media"}
        expanded={galleryOpen}
        variant="secondary"
        onPress={() => setGalleryOpen((open) => !open)}
        testID="profile-gallery-toggle"
      />
      {galleryOpen ? <SectionCard title="Member media preview">
        <Text style={styles.cardBody}>
          View approved photos and videos you have permission to see.
        </Text>
        {publicGalleryError ? (
          <Banner tone="error" message={publicGalleryError} testID="profile-public-media-error" />
        ) : null}
        <InputField
          label="Member to preview"
          value={publicGalleryOwner}
          onChangeText={value => {
            galleryRead.current++;
            setGalleryBlocked(false);
            setPublicGalleryOwner(value);
            setPublicMediaAssets([]);
            setPublicMediaCursor(null);
            setPublicGalleryLoading(false);
            setPublicGalleryError(null);
          }}
          placeholder="anita_worker_01"
          testID="profile-public-owner-input"
        />
        <AppButton
          label={publicGalleryLoading ? "Loading media" : "View approved media"}
          onPress={() => {
            setGalleryBlocked(false);
            void loadPublicGallery(publicGalleryOwner);
          }}
          disabled={publicGalleryLoading}
          testID="profile-public-load"
        />
        {galleryBlocked ? <Banner tone="success" message="Member blocked." /> : null}
        {!galleryBlocked && !publicGalleryError && !publicGalleryLoading && <MediaPreviewList
          items={approvedMedia(publicMediaAssets.filter((asset) => asset.purpose === "profile"))}
          reporting={otherMember ? { accessToken, onSessionInvalid } : undefined}
          emptyText="No approved profile media yet."
          testID="profile-public"
        />}
        {otherMember && !publicGalleryLoading && publicMediaAssets.length > 0 ? (
          <SafetyActions key={galleryHandle} accessToken={accessToken} onSessionInvalid={onSessionInvalid}
            label="Report member" subjectType="member" subjectId={galleryHandle}
            block={{ userId: galleryHandle, name: galleryHandle, onBlocked: () => {
              galleryRead.current++;
              setPublicMediaAssets([]);
              setPublicMediaCursor(null);
              setPublicGalleryLoading(false);
              setGalleryBlocked(true);
            } }} />
        ) : null}
        {publicMediaCursor ? (
          <AppButton
            label="Show more approved photos and videos" disabled={publicGalleryLoading}
            onPress={() => {
              void loadMorePublicMedia();
            }}
            variant="secondary"
            testID="profile-public-load-more"
          />
        ) : null}
      </SectionCard> : null}
      {loading ? <Text style={styles.cardBodyMuted}>Loading profile...</Text> : null}
      <AppButton label="Sign out" onPress={onSignOut} variant="ghost" testID="profile-signout" />
    </ScrollView>
  );
}
