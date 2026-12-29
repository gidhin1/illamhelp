"use client";

import { useMediaUpload } from "@/lib/use-media-upload";
import { JobAddressPanel } from "./JobAddressPanel";
import { useRevokeWindow } from "@/lib/use-revoke-window";
import { refreshAlertCount } from "@/lib/use-alerts";
import { backToList } from "@/lib/list-return";
import { useJobApplications } from "@/lib/use-job-applications";
import { profileSummary, useApplicantPreview, type ApplicantProfile } from "@/lib/contact-members";

import { applicationMessageHint, bookingActions, bookingConfirmation, bookingConflict, bookingControls, revokeRemainingMs, validateApplicationMessage, type BookingAction } from "@illamhelp/shared-types";
import {
  applicantStatusLabel, formatJobDate, jobError, jobStatusLabel, jobVisibilityLabel, safeJobText
} from "@illamhelp/shared-types/job-copy";
import { jobCommon } from "@illamhelp/shared-types/messages/jobCommon";
import { jobDetails as copy } from "@illamhelp/shared-types/messages/jobDetails";
import { Dialog } from "@illamhelp/ui-web/dialog";

import { LinkButton } from "@/components/ui/LinkButton";
import { ChangeEvent, FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useParams } from "next/navigation";

import {
  approvedMedia,
  MediaUploadPanel,
  pendingReviewMedia
} from "@/components/media/MediaUploadPanel";
import { MediaPreviewGrid } from "@/components/media/MediaPreviewGrid";
import { PageShell } from "@/components/PageShell";
import { PersonSummary, type SummaryProfile } from "@/components/PersonSummary";
import { SafetyActions } from "@/components/SafetyActions";
import { RequireJobMessages } from "@/components/session/RequireJobMessages";
import { RequireSession } from "@/components/session/RequireSession";
import { useSession } from "@/components/session/SessionProvider";
import {
  acceptJobApplication,
  applyToJob,
  cancelBooking,
  closeBooking,
  completeBooking,
  requestMediaReview,
  getProfileByUserId,
  JobApplicationRecord,
  JobRecord,
  listJobMediaPage,
  listOwnJobMedia,
  getJob,
  ApiRequestError,
  markPaymentDone,
  markPaymentReceived,
  MediaAssetRecord,
  MediaKind,
  ProfileRecord,
  PublicMediaAssetRecord,
  rejectJobApplication,
  revokeJobAssignment,
  setJobApplicationShortlisted,
  startBooking,
  withdrawJobApplication
} from "@/lib/api";
import {
  Banner,
  Button,
  Card,
  EmptyState,
  Field,
  SectionHeader,
  StatusLabel,
  TextArea
} from "@/components/ui/primitives";

function isPendingApplication(status: JobApplicationRecord["status"]): boolean {
  return status === "applied" || status === "shortlisted";
}

function finalApplicationMessage(status: JobApplicationRecord["status"]): string {
  switch (status) {
    case "withdrawn": return copy.withdrawn;
    case "rejected": return copy.rejected;
    case "cancelled": return copy.cancelled;
    case "accepted": return copy.accepted;
    default: return copy.applicationUnknown;
  }
}

function ApplicantPreview({ profile, onClose, onBlocked }: {
  profile?: ApplicantProfile | null;
  onClose: () => void;
  onBlocked?: () => void;
}) {
  return (
    <Dialog open onClose={onClose} titleId="applicant-profile-title">
      <h2 id="applicant-profile-title">{copy.profileTitle}</h2>
      {profile === null ? (
        <Banner tone="error">{copy.profileError}</Banner>
      ) : profile ? (
        <>
          <PersonSummary userId={profile.userId} profile={profile} />
          <div className="data-meta">
            {copy.services} <bdi>{profile.serviceCategories.join(", ") || copy.notProvided}</bdi>
          </div>
          <div className="data-meta">
            {copy.phone} <bdi>{profile.phone}</bdi>
          </div>
          <SafetyActions subjectType="member" subjectId={profile.userId} label={profile.displayName}
            member={onBlocked ? { handle: profile.userId, name: profile.displayName, onBlocked } : undefined} />
        </>
      ) : <p role="status">{copy.profileLoading}</p>}
      <Button type="button" variant="secondary" onClick={onClose}>{copy.backToApplicants}</Button>
    </Dialog>
  );
}

function inferMediaKind(contentType: string): MediaKind | null {
  if (contentType.startsWith("image/")) return "image";
  if (contentType.startsWith("video/")) return "video";
  return null;
}

export default function JobDetailPage(): JSX.Element {
  const { user } = useSession();
  const params = useParams<{ id: string }>();
  return (
    <PageShell>
      <section className="section">
        <div className="container stack" style={{ overflowWrap: "anywhere" }}>
          <RequireSession>
            <RequireJobMessages>
              <JobDetail key={JSON.stringify([params.id, user?.publicUserId])} jobId={params.id} />
            </RequireJobMessages>
          </RequireSession>
        </div>
      </section>
    </PageShell>
  );
}

function JobDetail({ jobId }: { jobId: string }): JSX.Element {
  const { accessToken, user } = useSession();

  const [job, setJob] = useState<JobRecord | null>(null);
  const { sync: syncRevokeWindow, remainingMs, requestedAt } = useRevokeWindow();
  const {
    page: applicationPage, error: applicantError, loading: applicantsLoading, shortlistedOnly,
    load: loadApplicants, reset: resetApplicants, record: recordApplication
  } = useJobApplications(jobId, accessToken);
  const applications = applicationPage?.items ?? [];
  const applicantsList = useRef<HTMLDivElement>(null);
  const firstNewIndex = useRef<number | null>(null);
  const [ownJobMedia, setOwnJobMedia] = useState<MediaAssetRecord[]>([]);
  const [mediaLoading, setMediaLoading] = useState(false);
  const [mediaLoadError, setMediaLoadError] = useState<string | null>(null);
  const [jobMedia, setJobMedia] = useState<PublicMediaAssetRecord[]>([]);
  const [profilesByUserId, setProfilesByUserId] = useState<Record<string, SummaryProfile>>({});
  const [blockedMembers, setBlockedMembers] = useState<Set<string>>(() => new Set());
  const { preview, openPreview, closePreview } = useApplicantPreview(accessToken);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionLoading, setActionLoading] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const [applyMessage, setApplyMessage] = useState("");
  const [applicationError, setApplicationError] = useState<string | null>(null);
  const [decisionReason, setDecisionReason] = useState("");
  const [assigningId, setAssigningId] = useState<string | null>(null);
  const [assignmentError, setAssignmentError] = useState<string | null>(null);
  const [shortlistErrorId, setShortlistErrorId] = useState<string | null>(null);
  const [bookingDecision, setBookingDecision] = useState<{
    action: "cancel" | "revoke"; applicationId: string | null;
  } | null>(null);
  const [bookingReason, setBookingReason] = useState("");
  const [bookingError, setBookingError] = useState<string | null>(null);
  const [bookingSuccess, setBookingSuccess] = useState<string | null>(null);
  const { upload, busy } = useMediaUpload();
  const [uploadFiles, setUploadFiles] = useState<File[]>([]);
  const [uploadingMedia, setUploadingMedia] = useState(false);
  const [mediaMessage, setMediaMessage] = useState<string | null>(null);
  const [mediaError, setMediaError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const loadGeneration = useRef(0);
  const pendingDetail = useRef<{ token: string; startedAt: number; request: Promise<JobRecord> } | null>(null);

  const refreshJobMedia = useCallback(async (id: string, owner: boolean): Promise<void> => {
    if (!accessToken) return;
    setMediaLoading(true);
    setMediaLoadError(null);
    try {
      const [approved, owned] = await Promise.allSettled([
        listJobMediaPage(id, accessToken),
        owner ? listOwnJobMedia(id, accessToken) : Promise.resolve([])
      ]);
      if (approved.status === "fulfilled") setJobMedia(approved.value.items);
      if (owned.status === "fulfilled") setOwnJobMedia(owned.value);
      if (approved.status === "rejected" || owned.status === "rejected") {
        setMediaLoadError(copy.mediaLoadError);
      }
    } finally {
      setMediaLoading(false);
    }
  }, [accessToken]);

  const loadJobContext = useCallback(async (reusePending = false, shortlist = false): Promise<void> => {
    if (!accessToken || !user?.publicUserId || !jobId) {
      return;
    }
    setLoading(true);
    setError(null);
    setActionError(null);
    resetApplicants();
    closePreview();
    setAssigningId(null);
    setBookingDecision(null);
    setBookingReason("");
    setShortlistErrorId(null);
    firstNewIndex.current = null;
    const generation = ++loadGeneration.current;
    const pending = reusePending && pendingDetail.current?.token === accessToken
      ? pendingDetail.current
      : { token: accessToken, startedAt: performance.now(), request: getJob(jobId, accessToken) };
    pendingDetail.current = pending;
    try {
      const foundJob = await pending.request;
      if (generation !== loadGeneration.current) return;
      const owner = foundJob.seekerUserId === user?.publicUserId;
      syncRevokeWindow(foundJob, pending.startedAt);
      setJob(foundJob);
      void refreshJobMedia(jobId, owner);
      if (owner || foundJob.status === "posted") {
        await loadApplicants(undefined, owner && foundJob.status === "posted" && shortlist);
      }
    } catch (requestError) {
      if (generation !== loadGeneration.current) return;
      setJob(null);
      if (!(requestError instanceof ApiRequestError && requestError.statusCode === 404)) {
        setError(jobError(requestError, copy.loadError));
      }
    } finally {
      if (pendingDetail.current === pending) pendingDetail.current = null;
      if (generation === loadGeneration.current) setLoading(false);
    }
  }, [accessToken, closePreview, jobId, loadApplicants, refreshJobMedia, resetApplicants, syncRevokeWindow, user?.publicUserId]);

  useEffect(() => {
    const generation = loadGeneration;
    void loadJobContext(true);
    return () => { generation.current++; };
  }, [loadJobContext]);

  useEffect(() => {
    if (!accessToken || !job) return;
    const ids = Array.from(
      new Set(
        [
          job.seekerUserId,
          job.assignedProviderUserId
        ].filter((userId): userId is string => Boolean(userId))
      )
    ).filter((userId) => !profilesByUserId[userId] && !blockedMembers.has(userId));
    if (ids.length === 0) return;

    const controller = new AbortController();
    void (async () => {
      const entries = await Promise.all(
        ids.map(async (userId) => {
          try {
            const profile = await getProfileByUserId(userId, accessToken, controller.signal);
            return [userId, profileSummary(profile)] as const;
          } catch {
            return null;
          }
        })
      );
      if (!controller.signal.aborted && entries.some((entry) => entry !== null)) {
        setProfilesByUserId((previous) => ({
          ...previous,
          ...Object.fromEntries(entries.filter((entry) => entry !== null))
        }));
      }
    })();
    return () => controller.abort();
  }, [accessToken, job, profilesByUserId, blockedMembers]);

  const isOwner = useMemo(() => {
    if (!job || !user?.publicUserId) {
      return false;
    }
    return job.seekerUserId === user.publicUserId;
  }, [job, user?.publicUserId]);

  const isAssignedProvider = useMemo(() => {
    if (!job || !user?.publicUserId) {
      return false;
    }
    return job.assignedProviderUserId === user.publicUserId;
  }, [job, user?.publicUserId]);

  const myApplication = applications.find(application => application.providerUserId === user?.publicUserId);

  function memberSafety(handle: string) {
    if (blockedMembers.has(handle)) return undefined;
    return {
      handle, name: profilesByUserId[handle]?.displayName || handle,
      onBlocked: () => {
        setBlockedMembers(previous => new Set(previous).add(handle));
        setActionError(null);
        setActionSuccess(copy.blocked);
        setJob(null);
        setJobMedia([]);
        setProfilesByUserId({});
        // The server still returns existing bookings between blocked participants.
        void loadJobContext();
      }
    };
  }

  const backToJobsHref = useMemo(() => {
    if (isOwner) {
      return "/jobs/posted";
    }

    if (isAssignedProvider) {
      return "/jobs/assigned";
    }

    return "/jobs/discover";
  }, [isAssignedProvider, isOwner]);

  useEffect(() => {
    if (!loading && isOwner && window.location.hash === "#job-applicants") {
      document.getElementById("job-applicants")?.scrollIntoView();
    }
  }, [isOwner, loading]);

  useEffect(() => {
    if (applicantsLoading || firstNewIndex.current === null) return;
    const next = applicantsList.current?.children[firstNewIndex.current];
    firstNewIndex.current = null;
    if (next instanceof HTMLElement) next.focus();
  }, [applicationPage, applicantsLoading]);

  const runAction = async (
    actionKey: string,
    operation: () => Promise<JobRecord | JobApplicationRecord | ProfileRecord | void>,
    showError = setActionError
  ): Promise<void> => {
    if (actionLoading) return;
    setActionLoading(actionKey);
    setActionError(null);
    setActionSuccess(null);
    try {
      await operation();
    } catch (requestError) {
      showError(jobError(requestError, copy.updateError));
    } finally {
      setActionLoading(null);
    }
  };

  const onApply = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (!accessToken || !job || actionLoading) return;
    const validationError = validateApplicationMessage(applyMessage);
    setApplicationError(validationError);
    if (validationError) return;
    await runAction("apply", async () => {
      let created: JobApplicationRecord;
      try {
        created = await applyToJob(job.id, { message: applyMessage.trim() || undefined }, accessToken);
      } catch (requestError) {
        setApplicationError(jobError(requestError, jobCommon.applyError));
        return;
      }
      recordApplication(created);
      setApplyMessage("");
      setActionSuccess(jobCommon.submitted);
    });
  };

  const onWithdraw = async (application: JobApplicationRecord): Promise<void> => {
    if (!accessToken) {
      return;
    }
    await runAction("withdraw", async () => {
      try {
        const updated = await withdrawJobApplication(application.id, accessToken);
        recordApplication(updated);
        setActionSuccess(jobCommon.withdrawn);
      } catch (failure) {
        if (!(failure instanceof ApiRequestError) || ![403, 404, 409].includes(failure.statusCode)) throw failure;
        refreshAlertCount();
        await loadJobContext();
        setActionError(jobCommon.applicationChanged);
      }
    });
  };

  const runApplicantAction = async (key: string, action: () => Promise<void>, showError = setActionError) => {
    if (!isOwner || job?.status !== "posted" || applicantsLoading || actionLoading) return;
    setShortlistErrorId(null);
    await runAction(key, async () => {
      try {
        await action();
      } catch (failure) {
        // Keep the user's input and confirmation on validation or network failures.
        if (!(failure instanceof ApiRequestError) || ![401, 403, 404, 409].includes(failure.statusCode)) throw failure;
        refreshAlertCount();
        setAssignmentError(null);
        setDecisionReason("");
        await loadJobContext(false, shortlistedOnly);
        setActionError(key.startsWith("accept-")
          ? bookingConflict("assign", true, failure.statusCode, failure.code, copy.applicationChanged)
          : copy.applicationChanged);
      }
    }, showError);
  };

  const onAcceptApplicant = async (application: JobApplicationRecord): Promise<void> => {
    if (!accessToken || !job || job.status !== "posted" || !isOwner || actionLoading) return;
    if (assigningId !== application.id || !isPendingApplication(application.status)) return;
    setAssignmentError(null);
    await runApplicantAction(`accept-${application.id}`, async () => {
      const accepted = await acceptJobApplication(application.id, accessToken);
      setJob((previous) => previous?.id === job.id
        ? { ...previous, status: "accepted", assignedProviderUserId: accepted.providerUserId }
        : previous);
      setAssigningId(null);
      await loadJobContext();
      setActionSuccess(copy.assigned);
    }, setAssignmentError);
  };

  function filterApplicants(shortlist: boolean) {
    if (actionLoading || applicantsLoading) return;
    setAssigningId(null);
    setShortlistErrorId(null);
    setDecisionReason("");
    firstNewIndex.current = null;
    void loadApplicants(undefined, shortlist);
  }

  const onShortlist = async (application: JobApplicationRecord): Promise<void> => {
    if (!accessToken || !isPendingApplication(application.status)) return;
    await runApplicantAction(`shortlist-${application.id}`, async () => {
      const updated = await setJobApplicationShortlisted(application.id, application.status === "applied", accessToken);
      await recordApplication(updated);
    }, () => setShortlistErrorId(application.id));
  };

  const onRejectApplicant = async (applicationId: string): Promise<void> => {
    if (!accessToken) {
      return;
    }
    await runApplicantAction(`reject-${applicationId}`, async () => {
      const updated = await rejectJobApplication(
        applicationId,
        { reason: decisionReason.trim() || undefined },
        accessToken
      );
      await recordApplication(updated);
      setDecisionReason("");
      setActionSuccess(copy.rejectionSuccess);
    });
  };

  const booking = !loading && job && (isOwner || isAssignedProvider)
    ? bookingControls(job.status, isOwner ? "owner" : "provider", remainingMs, job.bookingPaused)
    : null;

  useEffect(() => {
    if ((job?.status !== "accepted" && !job?.bookingPaused) || loading || actionLoading) return;
    const resume = () => {
      if (document.visibilityState !== "visible") return;
      void loadJobContext();
    };
    document.addEventListener("visibilitychange", resume);
    return () => document.removeEventListener("visibilitychange", resume);
  }, [job?.status, job?.bookingPaused, loadJobContext, loading, actionLoading]);

  const applicationId = job?.acceptedApplicationId ?? null;
  const decision = bookingDecision?.applicationId === applicationId ? bookingDecision.action : null;
  const activeBookingDecision = decision === "cancel" && booking?.canCancel ||
    decision === "revoke" && booking?.canRevoke ? decision : null;

  const onLifecycleAction = async (action: BookingAction): Promise<void> => {
    if (!job || !accessToken || !booking || actionLoading) return;
    if ((action === "revoke" || action === "cancel") && action !== activeBookingDecision) return;
    const reason = { reason: bookingReason.trim() || undefined };
    const operations = {
      start: () => startBooking(job.id, accessToken),
      complete: () => completeBooking(job.id, accessToken),
      "payment-done": () => markPaymentDone(job.id, accessToken),
      "payment-received": () => markPaymentReceived(job.id, accessToken),
      close: () => closeBooking(job.id, accessToken),
      cancel: () => cancelBooking(job.id, { applicationId, ...reason }, accessToken)
    };
    setBookingError(null);
    setBookingSuccess(null);
    await runAction(action, async () => {
      try {
        let updated: JobRecord;
        if (action === "revoke") {
          if (!booking.canRevoke || !job.acceptedApplicationId || !revokeRemainingMs(job, performance.now() - requestedAt)) {
            setBookingDecision(null);
            setBookingReason("");
            await loadJobContext();
            return;
          }
          updated = await revokeJobAssignment(job.id, { ...reason, applicationId: job.acceptedApplicationId }, accessToken);
        } else {
          updated = await operations[action]();
        }
        setJob(updated);
        setBookingDecision(null);
        setBookingReason("");
        setBookingSuccess(bookingActions[action].success);
        if (action === "revoke" || action === "cancel") {
          refreshAlertCount();
          setAssigningId(null);
          await loadApplicants();
        }
      } catch (failure) {
        if (!(failure instanceof ApiRequestError) || ![403, 404, 409].includes(failure.statusCode)) throw failure;
        refreshAlertCount();
        setBookingDecision(null);
        setBookingReason("");
        await loadJobContext();
        setActionError(bookingConflict(action, isOwner, failure.statusCode, failure.code,
          action === "revoke" ? copy.revokeChanged : copy.bookingChanged));
      }
    }, setBookingError);
  };

  const reviewBookingDecision = (action: "cancel" | "revoke" | null): void => {
    setBookingDecision(action ? { action, applicationId } : null);
    setBookingReason("");
    setBookingError(null);
  };

  const onFileChange = (event: ChangeEvent<HTMLInputElement>): void => {
    const selected = Array.from(event.target.files ?? []);
    setUploadFiles((previous) => [...previous, ...selected]);
    setMediaMessage(null);
    setMediaError(null);
  };

  const clearUploadFile = (): void => {
    setUploadFiles([]);
    setMediaMessage(null);
    setMediaError(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const removeUploadFile = (index: number): void => {
    setUploadFiles((previous) => previous.filter((_, itemIndex) => itemIndex !== index));
    setMediaMessage(null);
    setMediaError(null);
  };

  const onUploadJobMedia = async (): Promise<void> => {
    if (uploadingMedia || busy()) return;
    if (!accessToken || !job || uploadFiles.length === 0) {
      setMediaError(copy.chooseFiles);
      return;
    }
    const invalidFile = uploadFiles.find((file) => !inferMediaKind(file.type.trim().toLowerCase()));
    if (invalidFile) {
      setMediaError(copy.invalidFile({ name: safeJobText(invalidFile.name) }));
      return;
    }

    setUploadingMedia(true);
    setMediaError(null);
    setMediaMessage(null);
    let uploadedCount = 0;
    try {
      for (const file of uploadFiles) {
        const contentType = file.type.trim().toLowerCase();
        const kind = inferMediaKind(contentType);
        if (!kind) continue;
        const uploaded = await upload(file, { kind, purpose: "job", jobId: job.id, contentType }, accessToken);
        setOwnJobMedia((previous) => [uploaded, ...previous.filter((item) => item.id !== uploaded.id)]);
        uploadedCount += 1;
        setUploadFiles((previous) => previous.slice(1));
      }
      if (fileInputRef.current) fileInputRef.current.value = "";
    } catch (requestError) {
      setMediaError(jobError(requestError, copy.uploadError));
    } finally {
      if (uploadedCount) setMediaMessage(copy.uploaded({ count: uploadedCount }));
      setUploadingMedia(false);
    }
  };

  return (
    <>
      <SectionHeader
        eyebrow={copy.title}
        title={isOwner ? copy.manage : safeJobText(job?.title, copy.title)}
        subtitle={isOwner ? copy.ownerHint : undefined}
        actions={
          <>
            <LinkButton href={backToJobsHref} onClick={event => { if (!event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey && backToList(user?.publicUserId)) event.preventDefault(); }} variant="ghost">{copy.back}</LinkButton>
            {isOwner ? <a className="button secondary" href="#job-applicants">{copy.reviewApplicants}</a> : null}
            {booking ? <a className="button secondary" href="#job-booking">{copy.goToBooking}</a> : null}
            {isOwner ? <a className="button secondary" href="#job-media">{copy.manageMedia}</a> : null}
          </>
        }
      />
      <div className="stack">
        {error ? <><Banner tone="error">{error}</Banner><Button variant="secondary" onClick={() => void loadJobContext()}>{copy.retry}</Button></> : null}
        {actionError ? <Banner tone="error">{actionError}</Banner> : null}
        {actionSuccess ? <Banner tone="success">{actionSuccess}</Banner> : null}
        {loading ? <p className="muted-text">{copy.loading}</p> : null}
        {!loading && !error && !job ? (
          <Card variant="action" className="stack">
            <h3>{copy.unavailable}</h3>
            <p className="muted-text">{copy.findOpen}</p>
          </Card>
        ) : null}

        {job ? (
          <div className="grid two" style={{ alignItems: "start" }}>
            <Card variant="record" className="stack">
              <StatusLabel tone="info">{jobStatusLabel(job.status)}</StatusLabel>
              <h2>{isOwner ? <bdi>{safeJobText(job.title, copy.title)}</bdi> : copy.about}</h2>
              <div className="data-meta">
                <bdi>{job.category}</bdi>
                {job.locationText && !(isOwner && job.acceptedApplicationId && (job.status === "accepted" || job.status === "in_progress"))
                  ? <> · <bdi>{job.locationText}</bdi></> : null}
              </div>
              <div className="data-meta">
                {jobCommon.visibility({ visibility: jobVisibilityLabel(job.visibility) })}
              </div>
              <div className="data-row">
                <div className="data-title">{copy.postedBy}</div>
                <PersonSummary userId={job.seekerUserId} profile={profilesByUserId[job.seekerUserId]} compact />
                {!isOwner && <SafetyActions subjectType="member" subjectId={job.seekerUserId}
                  reportLabel={jobCommon.reportOwner} disabled={!!actionLoading} member={memberSafety(job.seekerUserId)} />}
              </div>
              <div className="data-row">
                <div className="data-title">{copy.assignedProvider}</div>
                {job.assignedProviderUserId ? (
                  <PersonSummary
                    userId={job.assignedProviderUserId}
                    profile={profilesByUserId[job.assignedProviderUserId]}
                    compact
                  />
                ) : (
                  <div className="data-meta">{copy.noProvider}</div>
                )}
                {isOwner && job.assignedProviderUserId && <SafetyActions subjectType="member"
                  subjectId={job.assignedProviderUserId} reportLabel={jobCommon.reportWorker} disabled={!!actionLoading}
                  member={memberSafety(job.assignedProviderUserId)} />}
              </div>
              <div className="field-hint">{copy.created({ date: formatJobDate(job.createdAt) })}</div>
              <div className="field-hint">{copy.updated({ date: formatJobDate(job.updatedAt) })}</div>
              <div className="data-row">
                <div className="data-title">{copy.description}</div>
                <div className="data-meta" dir="auto">{job.description}</div>
              </div>
              {!isOwner ? (
                <>
                  <SafetyActions subjectType="job" subjectId={job.id} reportLabel={jobCommon.reportJob} />
                  {mediaLoadError ? <Banner tone="error">{mediaLoadError}</Banner> : null}
                  <MediaPreviewGrid
                    reportable
                    items={approvedMedia(jobMedia.filter((asset) => asset.jobId === job.id))}
                    emptyText={mediaLoading ? copy.mediaLoading : copy.mediaEmpty}
                    testId="job-detail-media-grid"
                  />
                  {mediaLoadError ? <Button type="button" variant="secondary" disabled={mediaLoading} onClick={() => void refreshJobMedia(job.id, false)}>{copy.refreshMedia}</Button> : null}
                </>
              ) : null}
            </Card>

            <div className="stack">
              {!isOwner && applicantError && !applicationPage ? (
                <Card id="job-application" variant="action" className="stack">
                  <Banner tone="error">{applicantError}</Banner>
                  <Button variant="secondary" onClick={() => void loadJobContext()}>
                    {copy.retryApplication}
                  </Button>
                </Card>
              ) : null}
              {!loading && applicationPage && !isOwner && job.status === "posted" ? (
                <Card variant="action" className="stack" id="job-application">
                  <h2>{myApplication ? copy.yourApplication : copy.apply}</h2>
                  {myApplication && isPendingApplication(myApplication.status) ? (
                    <>
                      <p className="muted-text">
                        {copy.submittedOn({ date: formatJobDate(myApplication.createdAt) })}
                      </p>
                      <Button
                        type="button"
                        variant="secondary"
                        disabled={actionLoading === "withdraw"}
                        onClick={() => void onWithdraw(myApplication)}
                      >
                        {actionLoading === "withdraw"
                          ? copy.withdrawing
                          : jobCommon.withdraw}
                      </Button>
                    </>
                  ) : myApplication ? (
                    <p>{finalApplicationMessage(myApplication.status)}</p>
                  ) : (
                    <form className="stack" onSubmit={(event) => void onApply(event)}>
                      <p className="muted-text">{jobCommon.applicationVerification}</p>
                      <Field label={jobCommon.applicationMessage} hint={applicationMessageHint} error={applicationError ?? undefined}>
                        <TextArea
                          dir="auto"
                          value={applyMessage}
                          onChange={(event) => { setApplyMessage(event.target.value); setApplicationError(null); }}
                          readOnly={actionLoading === "apply"}
                        />
                      </Field>
                      <Button type="submit" disabled={actionLoading === "apply"}>
                        {actionLoading === "apply" ? jobCommon.submitting : jobCommon.submit}
                      </Button>
                    </form>
                  )}
                </Card>
              ) : null}

              {!loading && isOwner ? (
                <Card variant="review" className="stack" id="job-applicants">
                  <div className="job-mobile-title-row">
                    <h2>{copy.applicants}</h2>
                    <span className="data-meta" role="status">
                      {applicationPage
                        ? (shortlistedOnly ? copy.shortlistedTotal : copy.applicantTotal)({
                            shown: applications.length, count: applicationPage.total
                          })
                        : applicantsLoading ? copy.applicantsLoading : null}
                    </span>
                  </div>
                  {job.status === "posted" ? (
                    <div className="job-task-copy">
                      <div className="applicant-filters" role="group" aria-label={copy.applicantFilters}>
                        <Button type="button" variant={shortlistedOnly ? "secondary" : "primary"}
                          disabled={!!actionLoading || applicantsLoading} aria-pressed={!shortlistedOnly}
                          onClick={() => { if (shortlistedOnly) filterApplicants(false); }}>{copy.allApplicants}</Button>
                        <Button type="button" variant={shortlistedOnly ? "primary" : "secondary"}
                          disabled={!!actionLoading || applicantsLoading} aria-pressed={shortlistedOnly}
                          onClick={() => { if (!shortlistedOnly) filterApplicants(true); }}>{copy.shortlist}</Button>
                      </div>
                      <p className="field-hint">{copy.shortlistPrivacy}</p>
                    </div>
                  ) : null}
                  {job.assignedProviderUserId ? <p>{copy.assignedTo({
                    member: safeJobText(profilesByUserId[job.assignedProviderUserId]?.displayName, safeJobText(job.assignedProviderUserId))
                  })}</p> : null}
                  {!applicationPage ? null : applications.length === 0 ? (
                    <EmptyState
                      title={shortlistedOnly ? copy.shortlistEmpty : copy.applicantsEmpty}
                      body={shortlistedOnly
                        ? copy.shortlistHint
                        : copy.applicantsHint}
                    />
                  ) : (
                    <div className="card-row-list" ref={applicantsList}>
                      {applications.map((application) => (
                        <article key={application.id} className="card-list-row stack"
                          aria-label={application.providerUserId} tabIndex={-1}>
                          <div className="card-record-heading">
                            <div>
                              <h3><bdi>{application.providerUserId}</bdi></h3>
                              <div className="data-meta">{copy.appliedOn({ date: formatJobDate(application.createdAt) })}</div>
                            </div>
                            <StatusLabel tone={application.status === "shortlisted" ? "success" : "info"}>{applicantStatusLabel(application.status)}</StatusLabel>
                          </div>
                          {application.message ? (
                            <p dir="auto">{application.message}</p>
                          ) : null}
                          <div className="applicant-actions">
                            <Button
                              type="button"
                              variant="ghost"
                              disabled={!!actionLoading || applicantsLoading}
                              onClick={event => {
                                if (!accessToken) return;
                                event.currentTarget.focus({ preventScroll: true });
                                void openPreview(application.providerUserId);
                              }}
                            >
                              {copy.viewProfile}
                            </Button>
                            <SafetyActions subjectType="interaction" subjectId={application.id} reportLabel={jobCommon.reportApplication}
                              disabled={!!actionLoading || applicantsLoading} member={memberSafety(application.providerUserId)} />
                            {job.status === "posted" && isPendingApplication(application.status) && assigningId !== application.id ? (
                              <>
                                <Button
                                  type="button"
                                  variant="secondary"
                                  disabled={!!actionLoading || applicantsLoading}
                                  loading={actionLoading === `shortlist-${application.id}`}
                                  onClick={() => void onShortlist(application)}
                                >
                                  {application.status === "shortlisted" ? copy.removeShortlist : copy.addShortlist}
                                </Button>
                                <Button
                                  type="button"
                                  disabled={!!actionLoading || applicantsLoading}
                                  onClick={() => { setAssigningId(application.id); setAssignmentError(null); }}
                                >
                                  {copy.reviewAssignment}
                                </Button>
                                <Button
                                  type="button"
                                  variant="secondary"
                                  disabled={!!actionLoading || applicantsLoading}
                                  onClick={() => void onRejectApplicant(application.id)}
                                >
                                  {copy.rejectApplicant}
                                </Button>
                              </>
                            ) : null}
                          </div>
                          {shortlistErrorId === application.id ? (
                            <Banner tone="error">{copy.shortlistError}</Banner>
                          ) : null}
                          {job.status === "posted" && isPendingApplication(application.status) && assigningId === application.id ? (
                            <div className="stack job-review-panel">
                              <p>{copy.assignmentPrompt({ member: safeJobText(application.providerUserId) })}</p>
                              {assignmentError ? <Banner tone="error">{assignmentError}</Banner> : null}
                              <div className="job-mobile-actions">
                                <Button type="button" disabled={!!actionLoading || applicantsLoading} onClick={() => void onAcceptApplicant(application)}>
                                  {actionLoading === `accept-${application.id}` ? copy.assigning : copy.assign}
                                </Button>
                                <Button type="button" variant="ghost" disabled={!!actionLoading} onClick={() => setAssigningId(null)}>{copy.keepReviewing}</Button>
                              </div>
                            </div>
                          ) : null}
                        </article>
                      ))}
                    </div>
                  )}
                  {applicantError ? <Banner tone="error">{applicantError}</Banner> : null}
                  {applicantError && !applicationPage ? (
                    <Button type="button" variant="secondary" onClick={() => filterApplicants(shortlistedOnly)}>{copy.refreshApplicants}</Button>
                  ) : null}
                  {applicationPage?.nextCursor ? (
                    <Button
                      type="button"
                      variant="secondary"
                      disabled={applicantsLoading || !!actionLoading}
                      onClick={() => {
                        if (!applicationPage.nextCursor) return;
                        firstNewIndex.current = applications.length;
                        void loadApplicants(applicationPage.nextCursor, shortlistedOnly);
                      }}
                    >
                      {applicantsLoading ? copy.applicantsLoading : applicantError ? copy.retryMore : copy.loadMore}
                    </Button>
                  ) : null}
                  {preview ? (
                    <ApplicantPreview profile={preview.profile} onClose={closePreview}
                      onBlocked={preview.profile ? memberSafety(preview.profile.userId)?.onBlocked : undefined} />
                  ) : null}
                  {job.status === "posted" && applications.some((application) => isPendingApplication(application.status)) ? (
                    <Field label={copy.decisionReason} hint={copy.decisionHint}>
                      <TextArea
                        dir="auto"
                        value={decisionReason}
                        onChange={(event) => setDecisionReason(event.target.value)}
                        placeholder={copy.decisionPlaceholder}
                      />
                    </Field>
                  ) : null}
                </Card>
              ) : null}

              {booking ? (
                <Card variant="action" className="stack" id="job-booking">
                  <div className="job-task-copy">
                    <h3>{copy.booking}</h3>
                    <p><strong>{booking.label}</strong></p>
                    {actionError !== booking.next ? <p className="muted-text">{booking.next}</p> : null}
                    {isOwner && job.status === "accepted" ? (
                      <p className="field-hint" role="status">
                        {booking.canRevoke && job.assignmentRevokeUntil
                          ? <time dateTime={job.assignmentRevokeUntil}>
                              {copy.revokeUntil({ date: formatJobDate(job.assignmentRevokeUntil) })}
                            </time>
                          : copy.revokeEnded}
                      </p>
                    ) : null}
                  </div>
                  {bookingError ? <Banner tone="error">{bookingError}</Banner> : null}
                  {bookingSuccess ? <Banner tone="success">{bookingSuccess}</Banner> : null}
                  {!activeBookingDecision && !actionLoading && accessToken && user && (
                    <JobAddressPanel job={job} viewer={user.publicUserId} accessToken={accessToken}
                      onChanged={() => {
                        setBookingError(copy.addressChanged);
                        setBookingSuccess(null);
                        void loadJobContext();
                      }} />
                  )}
                  {activeBookingDecision ? (
                    <form className="stack job-decision" onSubmit={(event) => {
                      event.preventDefault();
                      void onLifecycleAction(activeBookingDecision);
                    }}>
                      <strong>{bookingConfirmation[activeBookingDecision].prompt}</strong>
                      <Field label={bookingConfirmation[activeBookingDecision].reason}>
                        <TextArea dir="auto" value={bookingReason} onChange={(event) => setBookingReason(event.target.value)} />
                      </Field>
                      <div className="job-action-row">
                        <Button type="submit" disabled={!!actionLoading}>
                          {actionLoading ? copy.updating : bookingActions[activeBookingDecision].label}
                        </Button>
                        <Button type="button" variant="ghost" disabled={!!actionLoading} onClick={() => reviewBookingDecision(null)}>
                          {copy.keepBooking}
                        </Button>
                      </div>
                    </form>
                  ) : (
                    <div className="job-action-row">
                      {booking.primary ? (
                        <Button type="button" disabled={!!actionLoading} onClick={() => {
                          if (booking.primary) void onLifecycleAction(booking.primary);
                        }}>
                          {actionLoading === booking.primary ? copy.updating : bookingActions[booking.primary].label}
                        </Button>
                      ) : null}
                      {booking.canRevoke ? (
                        <Button type="button" variant="secondary" disabled={!!actionLoading} onClick={() => reviewBookingDecision("revoke")}>
                          {copy.reviewRevoke}
                        </Button>
                      ) : null}
                      {booking.canCancel ? (
                        <Button type="button" variant="ghost" disabled={!!actionLoading} onClick={() => reviewBookingDecision("cancel")}>
                          {copy.reviewCancel}
                        </Button>
                      ) : null}
                    </div>
                  )}
                </Card>
              ) : null}
              {isOwner ? (
                <Card variant="action" className="stack" id="job-media">
                  <MediaUploadPanel
                    title={copy.mediaTitle}
                    description={copy.mediaHint}
                    pickerLabel={copy.mediaPicker}
                    uploadLabel={copy.upload}
                    selectedFiles={uploadFiles}
                    inputRef={fileInputRef}
                    pendingItems={pendingReviewMedia(ownJobMedia.filter((asset) => asset.jobId === job.id && asset.state !== "uploaded"))}
                    rejectedItems={ownJobMedia.filter((asset) => asset.jobId === job.id && asset.state === "rejected")}
                    onRequestReview={async (mediaId) => {
                      if (!accessToken) throw new Error(copy.mediaReviewSignIn);
                      const updated = await requestMediaReview(mediaId, accessToken);
                      setOwnJobMedia((previous) => previous.map((asset) => asset.id === updated.id ? updated : asset));
                    }}
                    error={mediaError}
                    success={mediaMessage}
                    uploading={uploadingMedia}
                    testId="job-media-upload"
                    onFileChange={onFileChange}
                    onClearFile={clearUploadFile}
                    onRemoveFile={removeUploadFile}
                    onUpload={() => void onUploadJobMedia()}
                  />
                  {mediaLoadError ? <Banner tone="error">{mediaLoadError}</Banner> : null}
                  <h3>{copy.mediaApproved}</h3>
                  <MediaPreviewGrid
                    items={approvedMedia(jobMedia.filter((asset) => asset.jobId === job.id))}
                    emptyText={mediaLoading ? copy.mediaLoading : copy.mediaEmpty}
                    testId="job-detail-media-grid"
                  />
                  <div><Button type="button" variant="secondary" disabled={mediaLoading || uploadingMedia} onClick={() => void refreshJobMedia(job.id, true)}>
                    {mediaLoading ? copy.mediaRefreshing : copy.refreshMedia}
                  </Button></div>
                </Card>
              ) : null}
            </div>
          </div>
        ) : null}

      </div>
    </>
  );
}
