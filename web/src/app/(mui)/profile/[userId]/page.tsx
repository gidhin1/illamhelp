"use client";

import { memberContact, watchContactVisibility } from "@/lib/contact-members";
import { backToList } from "@/lib/list-return";

import {
  CONNECTION_REQUEST_FOLLOW_UP, CONNECTION_REQUEST_UNCONFIRMED,
  connectionRequestResult, formatUiError, type ConnectionRequestResult
} from "@illamhelp/shared-types";
import { isMemberId } from "@illamhelp/shared-types/registration";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useLayoutEffect, useRef, useState } from "react";

import { ProfileGallery, useProfileGallery } from "@/components/media/ProfileGallery";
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
  ApiRequestError,
  getProfileByUserId,
  ProfileRecord,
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
  return <MemberDetails key={`${user?.userId}:${user?.publicUserId}:${targetUserId}`} targetUserId={targetUserId} />;
}

function MemberDetails({ targetUserId }: { targetUserId: string }): JSX.Element {
  const { accessToken, user } = useSession();
  const [profile, setProfile] = useState<ProfileRecord | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [requestLoading, setRequestLoading] = useState(false);
  const [result, setResult] = useState<ConnectionRequestResult | null>(null);
  const sending = useRef(false);
  const [blocked, setBlocked] = useState(false);

  const [retryAccess, setRetryAccess] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const details = profile && memberContact(profile);
  const isOwnProfile = user?.publicUserId.toLowerCase() === (profile?.userId ?? targetUserId).toLowerCase();

  const profileRead = useRef(0);
  const clear = useCallback(() => {
    profileRead.current++;
    sending.current = false;
    setProfile(null);
    setLoading(false);
    setRequestLoading(false);
    setResult(null);
    setError(null);
    setRetryAccess(false);
  }, []);
  const sharedDetails = !!profile && Object.values(profile.visibility).some(Boolean);
  const onGalleryDenied = useCallback((status: number, paged: boolean) => {
    // A first 403 is normal for strangers. After access was granted, the pair may now be blocked.
    if (status === 403 && !paged && !sharedDetails) return;
    clear();
    setRetryAccess(true);
  }, [clear, sharedDetails]);
  const gallery = useProfileGallery(profile?.userId, accessToken, onGalleryDenied);
  const profilePicture = gallery.items.find((asset) => asset.kind === "image");

  const loadProfile = useCallback(async (signal: AbortSignal): Promise<void> => {
    clear();
    if (!accessToken || targetUserId !== targetUserId.trim() || !isMemberId(targetUserId)) return;
    const read = profileRead.current;
    setLoading(true);
    try {
      const profileRecord = await getProfileByUserId(targetUserId, accessToken, signal);
      if (read !== profileRead.current) return;
      if (!isMemberId(profileRecord.userId) || profileRecord.userId.toLowerCase() !== targetUserId.toLowerCase()) throw new Error();
      setProfile(profileRecord);
    } catch (requestError) {
      if (read !== profileRead.current) return;
      setError(formatUiError(requestError, "Couldn’t load this profile. Go back and try opening it again."));
    } finally {
      if (read === profileRead.current) setLoading(false);
    }
  }, [accessToken, targetUserId, clear]);

  useLayoutEffect(() => {
    if (blocked) return;
    let controller: AbortController | undefined;
    return watchContactVisibility(() => {
      controller?.abort();
      clear();
    }, () => {
      controller?.abort();
      controller = new AbortController();
      void loadProfile(controller.signal);
    });
  }, [loadProfile, blocked, clear, refresh]);

  const onRequestConnection = async (): Promise<void> => {
    if (!accessToken || !user || !profile || isOwnProfile || result || sending.current || document.visibilityState !== "visible") return;
    const read = profileRead.current;
    sending.current = true;
    setRequestLoading(true);
    setError(null);
    try {
      const row = await requestConnection({ targetUserId: profile.userId, viewerId: user.publicUserId }, accessToken);
      if (read !== profileRead.current) return;
      const outcome = connectionRequestResult(row, user.publicUserId, profile.userId);
      if (!outcome) setError(CONNECTION_REQUEST_UNCONFIRMED);
      else setResult(outcome);
    } catch (requestError) {
      if (read !== profileRead.current) return;
      if (requestError instanceof ApiRequestError && [401, 403, 404, 410].includes(requestError.statusCode)) clear();
      setError(formatUiError(requestError, CONNECTION_REQUEST_UNCONFIRMED));
    } finally {
      if (read === profileRead.current) {
        sending.current = false;
        setRequestLoading(false);
      }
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
              {result ? <Banner tone={result.tone}>{result.message}</Banner> : null}
              {loading ? <Skeleton lines={4} /> : null}

              {blocked ? <Banner tone="success">Person blocked. Contact sharing has ended.</Banner> : null}
              {!loading && !profile && !blocked ? (
                <EmptyState
                  title="Profile unavailable"
                  body="This profile may be private, blocked, or unavailable to your account."
                />
              ) : null}
              {retryAccess && <div>
                <Button type="button" variant="secondary" onClick={() => setRefresh(n => n + 1)}>Retry loading media</Button>
              </div>}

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
                        {gallery.loaded && <StatusLabel tone={gallery.items.length > 0 ? "success" : "neutral"}>
                          {gallery.items.length} visible
                        </StatusLabel>}
                      </div>
                      <ProfileGallery
                        gallery={gallery}
                        reportable={!isOwnProfile}
                        suggestConnection={!result}
                        emptyText="No approved profile photos or videos are visible to you."
                        testId="discovered-profile-media-grid"
                      />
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
                          : result ? CONNECTION_REQUEST_FOLLOW_UP : "Send a connection request before asking for private contact details."}
                      </p>
                      {isOwnProfile ? (
                        <Link className="button" href="/profile">Edit my profile</Link>
                      ) : (
                        <>
                          <Button type="button" disabled={requestLoading || !!result} onClick={() => void onRequestConnection()}>
                            {result?.label ?? (requestLoading ? "Sending request" : "Send connection request")}
                          </Button>
                          <SafetyActions subjectType="member" subjectId={profile.userId} label={profile.displayName}
                            disabled={requestLoading} member={{ handle: profile.userId, name: profile.displayName, onBlocked: () => {
                              clear();
                              setBlocked(true);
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
