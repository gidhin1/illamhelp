"use client";

import { formatUiError } from "@illamhelp/shared-types";
import { isMemberId } from "@illamhelp/shared-types/registration";

import type { CSSProperties } from "react";
import {
  ChangeEvent,
  useEffect,
  useRef,
  useState
} from "react";
import Link from "next/link";
import { LinkButton } from "@/components/ui/LinkButton";

import {
  MediaUploadPanel,
  pendingReviewMedia
} from "@/components/media/MediaUploadPanel";
import { FilePicker } from "@/components/media/FilePicker";
import { ProfileGallery, useProfileGallery, useProfileUploads } from "@/components/media/ProfileGallery";
import { PageShell } from "@/components/PageShell";
import { SafetyActions } from "@/components/SafetyActions";
import { RequireSession } from "@/components/session/RequireSession";
import { useSession } from "@/components/session/SessionProvider";
import {
  Banner,
  Button,
  Card,
  EmptyState,
  Field,
  SectionHeader,
  StatusLabel,
  TextInput
} from "@/components/ui/primitives";
import {
  requestMediaReview,
  DashboardResponse,
  formatDate,
  getMyDashboard,
  MediaAssetRecord,
  MediaKind,
  ProfileRecord
} from "@/lib/api";
import { useMediaUpload } from "@/lib/use-media-upload";
import { ProfileEditor } from "./ProfileEditor";

function inferMediaKind(contentType: string): MediaKind | null {
  if (contentType.startsWith("image/")) return "image";
  if (contentType.startsWith("video/")) return "video";
  return null;
}

function resolveUploadMedia(file: File): { kind: MediaKind; contentType: string } | null {
  const normalizedType = file.type.trim().toLowerCase();
  const kindFromType = inferMediaKind(normalizedType);
  if (kindFromType) {
    return { kind: kindFromType, contentType: normalizedType };
  }
  const extension = file.name.split(".").at(-1)?.toLowerCase();
  if (extension && ["jpg", "jpeg", "png", "webp", "gif", "heic", "heif"].includes(extension)) {
    return { kind: "image", contentType: extension === "jpg" ? "image/jpeg" : `image/${extension}` };
  }
  if (extension && ["mp4", "mov", "m4v", "webm", "quicktime"].includes(extension)) {
    return { kind: "video", contentType: extension === "mov" ? "video/quicktime" : `video/${extension}` };
  }
  return null;
}

export default function ProfilePage(): JSX.Element {
  const { user } = useSession();
  return <MemberProfile key={`${user?.userId}:${user?.publicUserId}`} />;
}

function MemberProfile(): JSX.Element {
  const { accessToken, user } = useSession();
  const [profile, setProfile] = useState<ProfileRecord | null>(null);
  const [editing, setEditing] = useState(false);
  const ownGallery = useProfileGallery(user?.publicUserId, accessToken);
  const currentProfilePicture = ownGallery.items.find(item => item.kind === "image");

  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  // Closing the editor must not turn an unconfirmed save into an editable snapshot.
  const [reloadNotice, setReloadNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const history = useProfileUploads(user?.publicUserId, accessToken);
  const { items: mediaAssets, updateItems: setMediaAssets } = history;
  const { upload, busy } = useMediaUpload();
  const [uploadFiles, setUploadFiles] = useState<File[]>([]);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploadSuccess, setUploadSuccess] = useState<string | null>(null);
  const [profilePictureFile, setProfilePictureFile] = useState<File | null>(null);
  const [profilePictureUploading, setProfilePictureUploading] = useState(false);
  const [profilePictureError, setProfilePictureError] = useState<string | null>(null);
  const [profilePictureSuccess, setProfilePictureSuccess] = useState<string | null>(null);
  const [pendingProfilePicture, setPendingProfilePicture] = useState<MediaAssetRecord | null>(null);
  
  const [ownerInput, setOwnerInput] = useState<string | null>(null);
  const publicGalleryOwner = ownerInput ?? user?.publicUserId ?? "";
  const galleryHandle = publicGalleryOwner.trim().toLowerCase();
  const otherMember = galleryHandle !== user?.publicUserId.toLowerCase();
  const [galleryBlocked, setGalleryBlocked] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const [invalidMember, setInvalidMember] = useState(false);
  const memberGallery = useProfileGallery(previewing && otherMember ? galleryHandle : null, accessToken);
  const preview = otherMember ? memberGallery : ownGallery;
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const profilePictureInputRef = useRef<HTMLInputElement | null>(null);
  const [recentJobs, setRecentJobs] = useState<DashboardResponse["recentJobs"]>([]);

  function clearGallery() {
    setPreviewing(false);
    setInvalidMember(false);
    setGalleryBlocked(false);
  }

  function loadPublicGallery() {
    if (!accessToken || preview.loading) return;
    if (!isMemberId(publicGalleryOwner)) {
      setInvalidMember(true);
      return;
    }
    setGalleryBlocked(false);
    setPreviewing(true);
    if (!otherMember || previewing) void preview.load();
  }

  useEffect(() => {
    if (!accessToken || !user?.publicUserId || profile) return;
    let active = true;
    setLoading(true);
    setError(null);
    void getMyDashboard(accessToken).then(dashboard => {
      if (!active || dashboard.profile.userId !== user.publicUserId) return;
      setRecentJobs(dashboard.recentJobs);
      setProfile(dashboard.profile);
    }).catch(requestError => {
      if (active) setError(formatUiError(requestError, "Couldn’t load your profile. Refresh to try again."));
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [accessToken, user?.publicUserId, profile]);

  const onFileChange = (event: ChangeEvent<HTMLInputElement>): void => {
    const selected = Array.from(event.target.files ?? []);
    event.target.value = "";
    setUploadFiles((previous) => [...previous, ...selected]);
    setUploadError(null);
    setUploadSuccess(null);
  };

  const clearUploadFile = (): void => {
    setUploadFiles([]);
    setUploadError(null);
    setUploadSuccess(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const removeUploadFile = (index: number): void => {
    setUploadFiles((previous) => previous.filter((_, itemIndex) => itemIndex !== index));
    setUploadError(null);
    setUploadSuccess(null);
  };

  const uploadProfileFile = async (file: File, token: string): Promise<MediaAssetRecord> => {
    const media = resolveUploadMedia(file);
    if (!media) throw new Error("Unsupported media");
    const completed = await upload(file, { ...media, purpose: "profile" }, token);
    setMediaAssets(previous => [completed, ...previous.filter(asset => asset.id !== completed.id)]);
    return completed;
  };

  const onUploadMedia = async (): Promise<void> => {
    if (!accessToken || busy()) return;
    if (!uploadFiles.length) {
      setUploadError("Choose one or more photos or videos to upload.");
      return;
    }
    if (uploadFiles.some(file => !resolveUploadMedia(file))) {
      setUploadError("Remove any files that aren’t photos or videos and try again.");
      return;
    }
    setUploading(true);
    setUploadError(null);
    setUploadSuccess(null);
    let count = 0;
    try {
      for (const file of uploadFiles) {
        await uploadProfileFile(file, accessToken);
        setUploadFiles(previous => previous.slice(1));
        count++;
      }
    } catch (requestError) {
      setUploadError(formatUiError(requestError, "Couldn’t upload the remaining files. Try uploading them again."));
    } finally {
      if (count) setUploadSuccess(`${count} profile ${count === 1 ? "file" : "files"} uploaded for review.`);
      setUploading(false);
    }
  };

  const onProfilePictureChange = (event: ChangeEvent<HTMLInputElement>): void => {
    const selected = event.target.files?.[0] ?? null;
    setProfilePictureError(null);
    setProfilePictureSuccess(null);
    if (selected && resolveUploadMedia(selected)?.kind !== "image") {
      setProfilePictureFile(null);
      setProfilePictureError("Choose an image file for your profile picture.");
      return;
    }
    setProfilePictureFile(selected);
  };

  const onUploadProfilePicture = async (): Promise<void> => {
    if (!accessToken || busy()) return;
    if (!profilePictureFile) {
      setProfilePictureError("Choose an image to upload as your profile picture.");
      return;
    }
    setProfilePictureUploading(true);
    setProfilePictureError(null);
    setProfilePictureSuccess(null);
    try {
      const completedPicture = await uploadProfileFile(profilePictureFile, accessToken);
      setPendingProfilePicture(completedPicture);
      setProfilePictureSuccess("Profile picture uploaded for review.");
      setProfilePictureFile(null);
      if (profilePictureInputRef.current) profilePictureInputRef.current.value = "";
    } catch (requestError) {
      setProfilePictureError(formatUiError(requestError, "Couldn’t upload your profile picture. Choose an image and try again."));
    } finally {
      setProfilePictureUploading(false);
    }
  };

  return (
    <PageShell>
      <section className="section">
        <div className="container stack">
          <SectionHeader
            eyebrow="Profile"
            title="Your profile"
            subtitle="Edit your profile, add work samples, and manage your contact details."
          />
          <RequireSession>
            <div className="stack">
              {error ? <Banner tone="error">{error}</Banner> : null}

              <div className="card-workspace">
                <div className="stack">
                  <Card as="section" variant="record" className="stack" aria-labelledby="profile-identity-heading">
                  <div className="profile-picture-lockup">
                    <div className="profile-picture-frame">
                      {currentProfilePicture ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={currentProfilePicture.downloadUrl} alt="Approved profile picture" />
                      ) : (
                        <span>{(profile?.displayName ?? "I").slice(0, 1).toUpperCase()}</span>
                      )}
                      {pendingProfilePicture || profilePictureFile ? (
                        <em className="profile-picture-state">
                          {profilePictureUploading ? "Uploading" : "Review"}
                        </em>
                      ) : null}
                    </div>
                    <div>
                      <h2 id="profile-identity-heading">{profile?.displayName ?? "Your IllamHelp profile"}</h2>
                    </div>
                  </div>
                  <div className="profile-chip-row">
                    <span data-testid="profile-user-id">Member ID: {profile?.userId ?? user?.publicUserId}</span>
                    <span>{[profile?.city, profile?.area].filter(Boolean).join(", ") || "Location not set"}</span>
                    <span>{profile?.serviceCategories.slice(0, 2).join(", ") || "Services not set"}</span>
                  </div>
                    <div className="card-record-heading">
                      {profile?.verified ? <StatusLabel tone="success">Verified profile</StatusLabel> : null}
                      <Link className="button ghost" href="/verification">View verification</Link>
                      <Button type="button" variant="secondary" disabled={!profile || saving} aria-expanded={editing} aria-controls={editing ? "profile-editor" : undefined} onClick={() => setEditing((open) => !open)}>
                        {editing ? "Hide profile editor" : "Edit profile"}
                      </Button>
                    </div>
                  </Card>
                <Card variant="action" as="section" aria-labelledby="profile-contact-sharing" className="stack profile-privacy-card">
                  <h3 id="profile-contact-sharing">Contact sharing</h3>
                  <p className="muted-text">See who can view your contact details, review requests, or stop sharing.</p>
                  <div><LinkButton href="/consent" variant="secondary">Manage contact sharing</LinkButton></div>
                </Card>
                {profile && editing && accessToken && (
                  <ProfileEditor profile={profile} accessToken={accessToken} onUpdated={setProfile}
                    reloadNotice={reloadNotice} setReloadNotice={setReloadNotice}
                    busy={saving} setBusy={setSaving} />
                )}

                </div>
                <div className="stack">
                  <Card variant="action" className="profile-picture-uploader stack">
                    <div className="media-section-title">
                      <div>
                        <h3>Add a profile picture</h3>
                      </div>
                      <StatusLabel tone={currentProfilePicture ? "success" : "warning"}>
                        {currentProfilePicture ? "Approved" : pendingProfilePicture ? "In review"
                          : ownGallery.error ? "Picture unavailable" : !ownGallery.loaded ? "Loading picture…" : "No picture yet"}
                      </StatusLabel>
                    </div>
                    <p className="muted-text">
                      After approval, your profile picture is visible to people who can see your profile media.
                    </p>
                    {profilePictureError ? <Banner tone="error">{profilePictureError}</Banner> : null}
                    {profilePictureSuccess ? <Banner tone="success">{profilePictureSuccess}</Banner> : null}
                    {profilePictureFile ? (
                      <div className="profile-picture-selection">
                        <strong>{profilePictureFile.name}</strong>
                        <span>{Math.round(profilePictureFile.size / 1024)} KB selected</span>
                      </div>
                    ) : null}
                    <div className="media-picker-actions">
                      <FilePicker
                        label="Choose profile picture"
                        inputRef={profilePictureInputRef}
                        accept="image/*"
                        secondary
                        disabled={profilePictureUploading}
                        onChange={onProfilePictureChange}
                      />
                      <Button
                        type="button"
                        disabled={uploading || profilePictureUploading || !profilePictureFile}
                        onClick={() => void onUploadProfilePicture()}
                      >
                        {profilePictureUploading ? "Uploading photo…" : "Submit photo for review"}
                      </Button>
                    </div>
                  </Card>
                <Card variant="action" className="media-composer-card stack">
                  <MediaUploadPanel
                    title="Profile photos and videos"
                    description="Show examples of your work. Accepted connections can see them after approval."
                    pickerLabel="Choose photos or videos"
                    uploadLabel="Upload for review"
                    selectedFiles={uploadFiles}
                    inputRef={fileInputRef}
                    pendingItems={pendingReviewMedia(mediaAssets.filter((asset) => asset.purpose === "profile" && asset.state !== "uploaded"))}
                    rejectedItems={mediaAssets.filter((asset) => asset.purpose === "profile" && asset.state === "rejected")}
                    onRequestReview={async (mediaId) => {
                      if (!accessToken) throw new Error("Sign in to request a review.");
                      const updated = await requestMediaReview(mediaId, accessToken);
                      setMediaAssets((previous) => previous.map((asset) => asset.id === updated.id ? updated : asset));
                    }}
                    error={uploadError}
                    success={uploadSuccess}
                    uploading={uploading}
                    uploadDisabled={profilePictureUploading}
                    testId="profile-media-upload"
                    onFileChange={onFileChange}
                    onClearFile={clearUploadFile}
                    onRemoveFile={removeUploadFile}
                    onUpload={() => void onUploadMedia()}
                  />
                  {history.loading && <p role="status">Loading uploads…</p>}
                  {history.error && <Banner tone="error">{history.error}</Banner>}
                  {history.loaded && mediaAssets.length === 0 && !history.nextCursor ? (
                    <EmptyState title="No media uploaded" body="Add images or videos that help others understand your services." />
                  ) : null}
                  {history.nextCursor || history.error ? (
                    <div style={{ display: "flex", justifyContent: "center" }}>
                      <Button type="button" variant="secondary" disabled={history.loading} onClick={history.next}>
                        {history.error ? "Retry loading uploads" : "Load more media"}
                      </Button>
                    </div>
                  ) : null}
                </Card>

                <Card as="section" variant="record" className="stack" aria-labelledby="profile-gallery-heading">
                  <div className="media-section-title">
                    <div>
                      <h3 id="profile-gallery-heading">Approved photos and videos</h3>
                    </div>
                    {ownGallery.loaded && <StatusLabel tone="success">{ownGallery.items.length} approved</StatusLabel>}
                  </div>
                  <ProfileGallery
                    gallery={ownGallery}
                    reportable={false}
                    moreLabel="Show more approved media"
                    emptyText="Approved profile photos and videos will appear here."
                    testId="profile-approved-media-grid"
                  />
                  <p className="muted-text">Accepted connections can see approved photos and videos. Verification documents stay private.</p>
                </Card>

                </div>
              </div>

              <Card variant="action" className="stack profile-preview-tool">
                <details className="card-disclosure">
                <summary>Preview a member’s approved media</summary>
                <p className="muted-text">Enter a member ID to see approved media you have permission to view.</p>
                {invalidMember && <Banner tone="error">Enter a valid member ID to load approved media.</Banner>}
                <div className="grid two" style={{ alignItems: "end" }}>
                  <Field label="Member to preview" hint="Use the ID shown on the member’s profile.">
                    <TextInput data-testid="profile-public-owner-input" value={publicGalleryOwner}
                      onChange={e => { clearGallery(); setOwnerInput(e.target.value); }} />
                  </Field>
                  <div>
                    <Button type="button" data-testid="profile-public-load-button" disabled={preview.loading} onClick={loadPublicGallery}>
                      {preview.loading ? "Loading media" : "View approved media"}
                    </Button>
                  </div>
                </div>
                {galleryBlocked && <Banner tone="success">Person blocked.</Banner>}
                {previewing && <ProfileGallery
                  gallery={preview}
                  reportable={otherMember}
                  suggestConnection
                  moreLabel="Show more approved photos and videos"
                  emptyText="Approved profile photos and videos will appear here."
                  testId="profile-public-media-grid"
                />}
                {previewing && otherMember && preview.items.length > 0 && <SafetyActions key={galleryHandle}
                  subjectType="member" subjectId={galleryHandle} label={galleryHandle} disabled={preview.loading}
                  member={{ handle: galleryHandle, name: galleryHandle, onBlocked: () => { clearGallery(); setGalleryBlocked(true); } }} />}
                </details>
              </Card>

              <section className="media-section-stack" aria-labelledby="profile-recent-jobs-heading">
                <div className="media-section-title">
                  <div>
                    <p className="surface-label">Recent activity</p>
                    <h3 id="profile-recent-jobs-heading">Recent jobs</h3>
                  </div>
                </div>
                {loading ? <p className="muted-text">Loading activity...</p> : null}
                {!loading && recentJobs.length === 0 ? (
                  <EmptyState title="No recent activity" body="Create a job to view updates here." />
                ) : (
                  <div className="profile-recent-grid">
                    {recentJobs.map((job, index) => (
                      <Link
                        href={`/jobs/${job.id}`}
                        className="profile-recent-card motion-row-change"
                        key={job.id}
                        style={{ "--i": index } as CSSProperties & Record<"--i", number>}
                      >
                        <span>{job.title}</span>
                        <strong>{job.category}</strong>
                        <em>{job.status.replaceAll("_", " ")} · {job.locationText} · {formatDate(job.createdAt).split(",")[0]}</em>
                      </Link>
                    ))}
                  </div>
                )}
              </section>
            </div>
          </RequireSession>
        </div>
      </section>
    </PageShell>
  );
}
