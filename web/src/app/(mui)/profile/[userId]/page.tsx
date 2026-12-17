"use client";

import { memberContact, watchContactVisibility } from "@/lib/contact-members";
import { backToList } from "@/lib/list-return";

import { formatUiError } from "@illamhelp/shared-types";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { approvedMedia } from "@/components/media/MediaUploadPanel";
import { MediaPreviewGrid } from "@/components/media/MediaPreviewGrid";
import { PageShell } from "@/components/PageShell";
import { SafetyActions } from "@/components/SafetyActions";
import { RequireSession } from "@/components/session/RequireSession";
import { useSession } from "@/components/session/SessionProvider";
import {
  Banner,
  Button,
  Card,
  EmptyState,
  SectionHeader,
  Skeleton,
  StatusLabel
} from "@/components/ui/primitives";
import {
  getProfileByUserId,
  listPublicApprovedMediaPage,
  ProfileRecord,
  PublicMediaAssetRecord,
  requestConnection
} from "@/lib/api";

function routeUserId(value: string | string[] | undefined): string {
  return Array.isArray(value) ? value[0] ?? "" : value ?? "";
}

function profileLocation(profile: ProfileRecord): string {
  return [profile.city, profile.area].filter(Boolean).join(", ") || "Location not shared";
}

export default function PublicProfilePage(): JSX.Element {
  const params = useParams<{ userId: string }>();
  const targetUserId = routeUserId(params.userId);
  const { user } = useSession();
  return <MemberDetails key={`${user?.userId}:${targetUserId}`} targetUserId={targetUserId} />;
}

function MemberDetails({ targetUserId }: { targetUserId: string }): JSX.Element {
  const { accessToken, user } = useSession();
  const [profile, setProfile] = useState<ProfileRecord | null>(null);
  const [mediaAssets, setMediaAssets] = useState<PublicMediaAssetRecord[]>([]);
  const [mediaCursor, setMediaCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [requestLoading, setRequestLoading] = useState(false);
  const [requestMessage, setRequestMessage] = useState<string | null>(null);
  const [blocked, setBlocked] = useState(false);

  const profileMedia = useMemo(
    () => approvedMedia(mediaAssets.filter((asset) => asset.purpose === "profile")),
    [mediaAssets]
  );
  const profilePicture = profileMedia.find((asset) => asset.kind === "image") ?? profileMedia[0] ?? null;
  const details = profile && memberContact(profile);
  const isOwnProfile = user?.publicUserId === (profile?.userId ?? targetUserId);

  const profileRead = useRef(0);
  const loadProfile = useCallback(async (signal: AbortSignal): Promise<void> => {
    if (!accessToken || !targetUserId) return;
    const read = ++profileRead.current;
    setLoading(true);
    setProfile(null);
    setMediaAssets([]);
    setMediaCursor(null);
    setError(null);
    try {
      const [profileRecord, mediaPage] = await Promise.all([
        getProfileByUserId(targetUserId, accessToken, signal),
        listPublicApprovedMediaPage(targetUserId, accessToken).catch(() => ({ items: [], nextCursor: null }))
      ]);
      if (read !== profileRead.current) return;
      setProfile(profileRecord);
      setMediaAssets(mediaPage.items);
      setMediaCursor(mediaPage.nextCursor);
    } catch (requestError) {
      if (read !== profileRead.current) return;
      setError(formatUiError(requestError, "Couldn’t load this profile. Go back and try opening it again."));
      setProfile(null);
      setMediaAssets([]);
      setMediaCursor(null);
    } finally {
      if (read === profileRead.current) setLoading(false);
    }
  }, [accessToken, targetUserId]);

  useEffect(() => {
    if (blocked) return;
    let controller: AbortController | undefined;
    return watchContactVisibility(() => {
      controller?.abort();
      profileRead.current++;
      setProfile(null);
      setMediaAssets([]);
      setMediaCursor(null);
    }, () => {
      controller?.abort();
      controller = new AbortController();
      void loadProfile(controller.signal);
    });
  }, [loadProfile, blocked]);

  const loadMoreMedia = async (): Promise<void> => {
    if (!accessToken || !mediaCursor || !targetUserId) return;
    const read = profileRead.current;
    const page = await listPublicApprovedMediaPage(targetUserId, accessToken, mediaCursor);
    if (read !== profileRead.current) return;
    setMediaAssets((previous) => [...previous, ...page.items]);
    setMediaCursor(page.nextCursor);
  };

  const onRequestConnection = async (): Promise<void> => {
    if (!accessToken || !targetUserId) return;
    setRequestLoading(true);
    setRequestMessage(null);
    setError(null);
    try {
      await requestConnection({ targetUserId }, accessToken);
      setRequestMessage("Connection request sent.");
    } catch (requestError) {
      setError(formatUiError(requestError, "Couldn’t send the request. Return to People and check your connection status."));
    } finally {
      setRequestLoading(false);
    }
  };

  return (
    <PageShell>
      <section className="section">
        <div className="container stack">
          <SectionHeader
            eyebrow="Profile"
            title={profile?.displayName ?? "Member profile"}
            subtitle="See profile details and approved media available to you."
            actions={<Link className="button secondary" href="/connections" onClick={event => { if (!event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey && backToList(user?.publicUserId)) event.preventDefault(); }}>Back to People</Link>}
          />
          <RequireSession>
            <div className="stack">
              {error ? <Banner tone="error">{error}</Banner> : null}
              {requestMessage ? <Banner tone="success">{requestMessage}</Banner> : null}
              {loading ? <Skeleton lines={4} /> : null}

              {blocked ? <Banner tone="success">Person blocked. Contact sharing has ended.</Banner> : null}
              {!loading && !profile && !blocked ? (
                <EmptyState
                  title="Profile unavailable"
                  body="This profile may be private, blocked, or unavailable to your account."
                />
              ) : null}

              {profile ? (
                <>
                  <div className="profile-story-layout">
                    <section className="profile-identity-panel" aria-labelledby="public-profile-identity-heading">
                      <p className="surface-label">Member details</p>
                      <div className="profile-picture-lockup">
                        <div className="profile-picture-frame">
                          {profilePicture?.kind === "image" ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img src={profilePicture.downloadUrl} alt={`${profile.displayName} profile media`} />
                          ) : (
                            <span>{profile.displayName.slice(0, 1).toUpperCase()}</span>
                          )}
                        </div>
                        <div>
                          <h2 id="public-profile-identity-heading">{profile.displayName}</h2>
                          {profile.verified && <StatusLabel tone="success">Verified profile</StatusLabel>}
                        </div>
                      </div>
                      <div className="profile-chip-row">
                        <span>Member ID: {profile.userId}</span>
                        <span>{profileLocation(profile)}</span>
                        <span>{profile.serviceCategories.slice(0, 2).join(", ") || "Services not shared"}</span>
                      </div>
                    </section>

                    <section className="profile-gallery-panel" aria-labelledby="public-profile-gallery-heading">
                      <div className="media-section-title">
                        <div>
                          <p className="surface-label">Approved photos and videos</p>
                          <h3 id="public-profile-gallery-heading">Photos and videos you can see</h3>
                        </div>
                        <StatusLabel tone={profileMedia.length > 0 ? "success" : "neutral"}>
                          {profileMedia.length} visible
                        </StatusLabel>
                      </div>
                      <MediaPreviewGrid
                        reportable={!isOwnProfile}
                        items={profileMedia}
                        emptyText="No approved profile photos or videos are visible to you."
                        testId="discovered-profile-media-grid"
                      />
                      {mediaCursor ? (
                        <div style={{ display: "flex", justifyContent: "center" }}>
                          <Button type="button" variant="secondary" onClick={() => void loadMoreMedia()}>
                            Load more media
                          </Button>
                        </div>
                      ) : null}
                    </section>
                  </div>

                  <div className="profile-action-grid">
                    <Card variant="action" className="stack profile-privacy-card">
                      <div className="media-section-title">
                        <div>
                          <p className="surface-label">Contact privacy</p>
                          <h3>Contact details</h3>
                        </div>
                      </div>
                      <div className="profile-detail-list">
                        <span>Email: {details?.email}</span>
                        <span>Phone: {details?.phone}</span>
                        {details?.alternatePhone && <span>Alternate phone: {details.alternatePhone}</span>}
                        <span>Address: {details?.address}</span>
                        <span>Rating: {details?.rating}</span>
                      </div>
                    </Card>

                    <Card variant="action" className="stack profile-privacy-card">
                      <div className="media-section-title">
                        <div>
                          <p className="surface-label">Connect with this member</p>
                          <h3>{isOwnProfile ? "Manage your profile" : "Connect with this member"}</h3>
                        </div>
                      </div>
                      <p className="muted-text">
                        {isOwnProfile
                          ? "Edit your details and work samples from your profile."
                          : "Send a connection request before asking for private contact details."}
                      </p>
                      {isOwnProfile ? (
                        <Link className="button" href="/profile">Edit my profile</Link>
                      ) : (
                        <>
                          <Button type="button" disabled={requestLoading || !!requestMessage} onClick={() => void onRequestConnection()}>
                            {requestMessage ? "Request sent" : requestLoading ? "Sending request" : "Send connection request"}
                          </Button>
                          <SafetyActions subjectType="member" subjectId={profile.userId} label={profile.displayName}
                            disabled={requestLoading} member={{ handle: profile.userId, name: profile.displayName, onBlocked: () => {
                              profileRead.current++;
                              setBlocked(true);
                              setProfile(null);
                              setMediaAssets([]);
                              setMediaCursor(null);
                              setRequestMessage(null);
                              setError(null);
                            } }} />
                        </>
                      )}
                    </Card>
                  </div>
                </>
              ) : null}
            </div>
          </RequireSession>
        </div>
      </section>
    </PageShell>
  );
}
