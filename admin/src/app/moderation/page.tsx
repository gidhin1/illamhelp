"use client";

import { mustRecheckMutation } from "@illamhelp/shared-types";
import { staffTools } from "@illamhelp/shared-types/messages/staffTools";
import { staffModeration as copy } from "@illamhelp/shared-types/messages/staffModeration";

import { ActionControl } from "@illamhelp/ui-web";

import { useCallback, useEffect, useRef, useState } from "react";
import { useStaffQueue, useStaffReadToken } from "@/components/ui/useStaffQueue";
import { hasPreview } from "@/lib/review";
import { staffWordingReady } from "@/lib/staff-wording";

import { PageShell } from "@/components/PageShell";
import { BackToQueue, ReviewConfirmation, ReviewReceipt, useReviewWorkspace, type ReviewDecision } from "@/components/ui/ReviewWorkspace";
import { ReviewMediaPreview, usePreviewExpiry } from "@/components/ui/ReviewMediaPreview";
import { checkedFile, usePreviewRenewal } from "@/components/ui/usePreviewRenewal";
import { RequireAdminSession } from "@/components/session/RequireAdminSession";
import { useSession } from "@/components/session/SessionProvider";
import {
  Banner,
  Button,
  Card,
  EmptyState,
  Field,
  SelectInput,
  TextArea,
  TextInput
} from "@/components/ui/primitives";
import {
  ModerationDetails,
  ModerationProcessResult,
  ModerationQueueItem,
  formatDate,
  formatStaffNumber,
  formatUiError,
  getModerationDetails,
  listModerationQueue,
  processModerationQueue,
  reviewMedia
} from "@/lib/api";

const statusOptions = ["pending", "running", "approved", "rejected", "error"] as const;

type QueueSortOrder = "oldest" | "newest";

function shortId(value: string): string {
  return value.length > 12 ? `${value.slice(0, 8)}...${value.slice(-4)}` : value;
}

function purposeLabel(purpose: ModerationQueueItem["purpose"]): string {
  if (purpose === "profile") return copy.profileMedia;
  return purpose === "job" ? copy.jobMedia : copy.unknownStatus;
}

const reviewReasons = [
  { value: "policy_contact_details", label: copy.contactDetails },
  { value: "policy_private_information", label: copy.privateInformation },
  { value: "policy_prohibited_content", label: copy.prohibitedContent },
  { value: "policy_unrelated_media", label: copy.unrelatedMedia }
];

type ReviewState = ModerationQueueItem["mediaState" | "stage" | "status"];
const stateLabels: Record<ReviewState, string> = {
  pending: copy.pending,
  running: copy.running,
  approved: copy.approved,
  rejected: copy.rejected,
  error: copy.error,
  uploaded: copy.uploaded,
  scanning: copy.scanning,
  ai_reviewed: copy.aiReviewed,
  human_review_pending: copy.humanReviewPending,
  appeal_pending: copy.appealPending,
  appeal_resolved: copy.appealResolved,
  technical_validation: copy.detailTechnical,
  ai_review: copy.detailAutomatic,
  human_review: copy.detailHuman
};

function stateLabel(value: ReviewState): string {
  return Object.hasOwn(stateLabels, value) ? stateLabels[value] : copy.unknownStatus;
}

const reasons = new Map<string, string>([
  ...reviewReasons.map(({ value, label }) => [value, label] as const),
  ["technical_photo_format_mismatch", copy.formatMismatch],
  ["technical_size_out_of_bounds", copy.unsupportedSize],
  ["technical_unsupported_content_type", copy.unsupportedType],
  ["technical_video_too_long", copy.videoTooLong],
  ["malware_detected", copy.malwareDetected],
  ["scanner_unavailable", copy.scannerUnavailable],
  ["processing_error", copy.processingError]
]);

// A future code or malformed scanner field must never expose raw evidence.
const screeningLabels = new Map<string, string>([
  ["clean", copy.detailClean],
  ["unverified", copy.detailUnverified],
  ["decoded", copy.detailDecoded],
  ["undecodable", copy.detailUndecodable],
  ["dimensions_out_of_bounds", copy.detailDimensions],
  ["animated_photo", copy.detailAnimated],
  ["format_mismatch", copy.formatMismatch],
  ["malware_detected", copy.malwareDetected],
  ["no_candidate", copy.detailNoContact],
  ["contact_candidate", copy.detailPossibleContact],
  ["ambiguous_number", copy.detailAmbiguousNumber],
  ["not_run", copy.detailNotRun],
  ["disabled", copy.detailNotRun],
  ["unavailable", copy.detailUnavailable],
  ["scanner_unavailable", copy.scannerUnavailable],
  ["no_candidate_in_sample", copy.detailNoContactInSample],
  ["incomplete_frame_check", copy.detailIncompleteFrames],
  ["outside_screening_limits", copy.detailScreeningLimits],
  ["audio_not_checked", copy.detailAudioNotChecked],
  ["no_audio_stream", copy.detailNoAudio],
  ["silent_audio", copy.detailSilentAudio],
  ["multiple_audio_tracks", copy.detailMultipleTracks],
  ["unsupported_audio_language", copy.detailUnsupportedLanguage],
  ["speech_unconfirmed", copy.detailSpeechUnconfirmed],
  ["spoken_contact_candidate", copy.detailSpokenContact],
  ["spoken_number_needs_review", copy.detailSpokenNumber],
  ["no_contact_in_transcript", copy.detailNoSpokenContact],
  ["possible_explicit_imagery", copy.detailExplicit],
  ["no_visual_candidate", copy.detailNoExplicit],
  ["incomplete_visual_check", copy.detailVisualIncomplete],
  ["below_50", copy.detailLowScore],
  ["50_to_89", copy.detailMediumScore],
  ["90_or_above", copy.detailHighScore],
  ["no_scene_sample", copy.detailNoScene],
  ["scene_sampled", copy.detailScene],
  ["scene_already_sampled", copy.detailSceneCovered],
  ["scene_timestamp_unavailable", copy.detailSceneTimeUnavailable]
]);

type Evidence = ModerationDetails["moderationJobs"][number]["details"];

// The scanner emits up to four sample times and a single speech hint, in seconds.
function screeningHints(evidence: Evidence) {
  const hints: string[] = [];
  const count = (value: unknown, label: (args: { count: number }) => string) => {
    if (value === undefined) return;
    hints.push(typeof value === "string" && /^[0-4]$/.test(value)
      ? label({ count: Number(value) }) : copy.detailUnavailable);
  };
  const detector = (value: unknown, allowed: RegExp, label: (args: { name: string }) => string) => {
    if (value === undefined) return;
    hints.push(typeof value === "string" && allowed.test(value) ? label({ name: value }) : copy.detailUnavailable);
  };
  const time = (value: string) => /^\d{1,2}\.\d{2}$/.test(value) && Number(value) <= 60
    ? formatStaffNumber(Number(value), 2) : null;
  const flags = (value: unknown, label: (args: { times: string }) => string) => {
    if (value === undefined) return;
    const times = typeof value === "string" ? value.split(",", 5).map(time) : [];
    hints.push(times.length > 0 && times.length <= 4 && times.every((entry) => entry !== null)
      ? label({ times: times.map((entry) => copy.detailSeconds({ time: entry })).join(", ") })
      : copy.detailUnavailable);
  };

  count(evidence.videoFrameCount, copy.detailSampleCount);
  count(evidence.videoVisualFrameCount, copy.detailVisualCount);
  flags(evidence.videoVisualFlaggedSeconds, copy.detailVisualFlags);
  detector(evidence.visualDetector, /^Falconsai · [0-9a-f]{7}$/, copy.detailVisualDetector);
  flags(evidence.videoFlaggedSeconds, copy.detailFrameFlags);
  if (evidence.videoAudioFlaggedSeconds !== undefined) {
    const value = typeof evidence.videoAudioFlaggedSeconds === "string" ? time(evidence.videoAudioFlaggedSeconds) : null;
    hints.push(value ? copy.detailListen({ time: value }) : copy.detailUnavailable);
  }
  detector(evidence.videoAudioDetector, /^whisper\.cpp$/, copy.detailSpeechDetector);
  detector(evidence.contactDetector, /^tesseract eng\+mal$/, copy.detailTextDetector);
  return hints;
}

const mediaKey = (item: ModerationQueueItem) => item.mediaId;

function ModerationContent(): React.JSX.Element {
  const { accessToken, reviewAccess } = useSession();
  const [statusFilter, setStatusFilter] = useState("pending");
  const [purpose, setPurpose] = useState<"" | "job" | "profile">("");
  const [queueSearch, setQueueSearch] = useState("");
  const query = queueSearch.trim();
  const [queueSortOrder, setQueueSortOrder] = useState<QueueSortOrder>("oldest");
  const [details, setDetails] = useState<ModerationDetails | null>(null);
  const [selectedItem, setSelectedItem] = useState<ModerationQueueItem | null>(null);
  const selectedMediaId = selectedItem?.mediaId;
  const [reviewedSha256, setReviewedSha256] = useState("");
  const [notes, setNotes] = useState("");
  const [reasonCode, setReasonCode] = useState("");
  const [decision, setDecision] = useState<ReviewDecision | null>(null);
  const [decisionError, setDecisionError] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<ReviewDecision | null>(null);
  const [showPreview, setShowPreview] = useState(false);
  const [detailRevision, setDetailRevision] = useState(0);
  const [detailError, setDetailError] = useState<string | null>(null);
  const workspace = useReviewWorkspace("moderation-queue-title", "moderation-review-title");
  const [banner, setBanner] = useState<{ tone: "success" | "error" | "info"; message: string } | null>(null);
  const [processingResult, setProcessingResult] = useState<ModerationProcessResult | null>(null);
  const [loadingDetails, setLoadingDetails] = useState(false);
  const writing = useRef(false);
  const [submitting, setSubmitting] = useState(false);

  const readToken = useStaffReadToken(accessToken);
  const load = useCallback((cursor?: string) => listModerationQueue(readToken(), {
    status: statusFilter, purpose: purpose || undefined, limit: 100, query, newestFirst: queueSortOrder === "newest", cursor
  }), [readToken, purpose, query, queueSortOrder, statusFilter]);
  const queue = useStaffQueue(load, query, mediaKey);

  useEffect(() => {
    if (!selectedItem || !selectedMediaId) return;

    let cancelled = false;
    void (async () => {
      setLoadingDetails(true);
      setDetailError(null);
      try {
        const result = await getModerationDetails(selectedMediaId, readToken());
        if (result.media.id !== selectedMediaId || result.media.purpose === "verification_document" ||
            result.media.kind !== selectedItem.kind || result.media.ownerUserId !== selectedItem.ownerUserId ||
            result.media.purpose !== selectedItem.purpose) {
          if (!cancelled) {
            setDetails(null);
            setDetailError(copy.detailChanged);
          }
          return;
        }
        if (!cancelled) {
          setReviewedSha256("");
          setDecision(null);
          setDetails(result);
        }
      } catch (requestError) {
        if (!cancelled) {
          setDetails(null);
          setDetailError(formatUiError(requestError, copy.detailLoadFailed));
        }
      } finally {
        if (!cancelled) setLoadingDetails(false);
      }
    })();
    return () => { cancelled = true; };
  }, [readToken, detailRevision, selectedMediaId, selectedItem]);

  function clearReview() {
    setSelectedItem(null);
    setReviewedSha256("");
    setLoadingDetails(false);
    setDecision(null);
    setDecisionError(null);
    workspace.dismiss();
    setDetails(null);
    setDetailError(null);
    setShowPreview(false);
    setReceipt(null);
    setNotes("");
    setReasonCode("");
  }

  function revokeReview() {
    setReviewedSha256("");
    setDecision(null);
  }

  function expireReview() {
    revokeReview();
    setShowPreview(false);
    setBanner({ tone: "error", message: staffTools.previewExpired });
  }

  usePreviewExpiry(details && !loadingDetails && !receipt && (showPreview || reviewedSha256)
    ? Date.parse(details.media.previewUrlExpiresAt) : null, expireReview);

  function backToQueue() {
    revokeReview();
    setShowPreview(false);
    if (receipt) clearReview();
    workspace.close();
  }

  function filterQueue(value: string) {
    setStatusFilter(value);
    clearReview();
  }

  function openReview(item: ModerationQueueItem, trigger: HTMLButtonElement) {
    if (selectedMediaId !== item.mediaId || selectedItem?.moderationJobId !== item.moderationJobId || receipt) {
      clearReview();
      setSelectedItem(item);
      setLoadingDetails(true);
      setDetailRevision((current) => current + 1);
    }
    setBanner(null);
    workspace.show(trigger);
  }

  function refreshQueue() {
    clearReview();
    queue.refresh();
  }

  function refreshDetails() {
    revokeReview();
    setBanner(null);
    setLoadingDetails(true);
    setDetailRevision((current) => current + 1);
  }

  async function onProcessPending(): Promise<void> {
    if (!staffWordingReady() || !accessToken || writing.current || queue.loading || queue.error) return;

    writing.current = true;
    setBanner(null);
    setProcessingResult(null);
    setSubmitting(true);
    try {
      const result = await processModerationQueue(accessToken, 20);
      setProcessingResult(result);
      refreshQueue();
    } catch (requestError) {
      if (mustRecheckMutation(requestError)) refreshQueue();
      setBanner({ tone: "error", message: formatUiError(requestError, copy.queueRunFailed) });
    } finally {
      writing.current = false;
      setSubmitting(false);
    }
  }

  async function onReview(nextDecision: ReviewDecision): Promise<void> {
    if (!staffWordingReady() || !accessToken || !selectedMediaId || writing.current || submitting || !canReview || !reviewedSha256) return;
    if (!details || !hasPreview(details.media, selectedMediaId, false)) {
      expireReview();
      return;
    }
    if (nextDecision === "rejected" && !reviewReasons.some((reason) => reason.value === reasonCode)) return;

    writing.current = true;
    setDecisionError(null);
    setSubmitting(true);
    try {
      const reviewed = await reviewMedia(
        selectedMediaId,
        {
          decision: nextDecision, reviewedSha256,
          ...(details.media.kind === "video" ? { playbackConfirmed: true } : {}),
          reasonCode: nextDecision === "rejected" ? reasonCode : undefined, notes: notes.trim() || undefined
        },
        accessToken
      );
      setDetails((current) => current?.media.id === reviewed.id ? {
        ...current,
        media: { ...current.media, state: reviewed.state },
        moderationJobs: current.moderationJobs.map((job) => job.stage === "human_review" && job.status === "pending" ? {
          ...job, status: nextDecision, reasonCode: nextDecision === "rejected" ? reasonCode : null,
          details: { ...job.details, notes: notes.trim() }
        } : job)
      } : current);
      setReceipt(nextDecision);
      setShowPreview(false);
      setDecision(null);
      queue.refresh();
    } catch (requestError) {
      if (mustRecheckMutation(requestError)) {
        refreshQueue();
        setBanner({ tone: "error", message: formatUiError(requestError, copy.detailUnconfirmed) });
      } else {
        setDecisionError(formatUiError(requestError, copy.detailDecisionFailed));
      }
    } finally {
      writing.current = false;
      setSubmitting(false);
    }
  }

  const screening = details?.moderationJobs.filter((job) => job.stage === "ai_review" &&
    (typeof job.details?.malwareCheck === "string" || job.reasonCode === "malware_detected" ||
      job.reasonCode === "technical_photo_format_mismatch")).at(-1);
  const screeningChecks = [
    ["malwareCheck", copy.detailMalware, screening?.reasonCode === "malware_detected" ? "malware_detected" : screening?.details.malwareCheck],
    ["photoValidation", copy.detailPhotoFormat, screening?.reasonCode === "technical_photo_format_mismatch"
      ? "format_mismatch" : screening?.details.photoValidation],
    ["contactCheck", copy.detailContact, screening?.details.contactCheck],
    ["visualCheck", copy.detailPhotoVisual, screening?.details.visualCheck],
    ["videoFrames", copy.detailFrames, screening?.details.videoFrames],
    ["videoVisualCheck", copy.detailVideoVisual, screening?.details.videoVisualCheck],
    ["visualConfidence", copy.detailConfidence, screening?.details.visualConfidence],
    ["videoSceneCheck", copy.detailScenes, screening?.details.videoSceneCheck],
    ["videoAudio", copy.detailAudio, screening?.details.videoAudio]
  ] as const;

  const awaitingReview = selectedItem?.status === "pending" && details?.moderationJobs.some((job) =>
    job.id === selectedItem.moderationJobId && job.stage === "human_review" && job.status === "pending"
  );
  const { renew, renewing } = usePreviewRenewal(
    reviewAccess?.moderation && awaitingReview && !loadingDetails && !receipt && (showPreview || reviewedSha256)
      ? `${selectedItem.moderationJobId}/${detailRevision}` : null, accessToken);

  function checkPlayback() {
    if (!details || !selectedItem || writing.current) return;
    const { media } = details;
    void renew([checkedFile(media)], {
      moderationJobId: selectedItem.moderationJobId, ownerUserId: media.ownerUserId,
      purpose: media.purpose, state: media.state
    }, ([fresh]) => {
      setDetails(current => current?.media === media ? { ...current, media: fresh } : current);
    }, error => {
      refreshQueue();
      setBanner({ tone: "error", message: formatUiError(error, copy.detailChanged) });
    });
  }

  const previewAvailable = selectedItem?.stage === "human_review" && !!details && !!selectedMediaId && hasPreview(details.media, selectedMediaId, false);
  const canReview = awaitingReview && !loadingDetails && !renewing && previewAvailable && reviewedSha256 === details.media.checksumSha256;
  const recordedReview = details?.moderationJobs.find((job) => job.stage === "human_review" && (job.status === "approved" || job.status === "rejected"));
  const recordedNote = recordedReview?.details?.notes;

  return (
    <div className="stack admin-review-page" data-review-open={workspace.open}>
      <div className="admin-review-topbar">
        <div className="admin-review-title-block">

          <h1 className="display-title admin-review-title">{copy.queueTitle}</h1>
        </div>
        <div className="admin-review-actions review-queue-filters">
           <Button type="button" variant="secondary" data-testid="moderation-process-pending" disabled={submitting || queue.loading || !!queue.error} onClick={() => void onProcessPending()}>
             {copy.queueRun}
           </Button>
        </div>
      </div>

      <div className="admin-review-shell">
        {banner && <div className="review-queue-filters" style={{ marginBottom: "var(--spacing-md)" }}><Banner tone={banner.tone}>{banner.message}</Banner></div>}
        {processingResult && (
           <div className="review-queue-filters" style={{ marginBottom: "var(--spacing-md)" }}>
             <Banner tone={processingResult.errors ? "error" : "success"}>
               {copy.queueResults({
                 selected: formatStaffNumber(processingResult.selected),
                 processed: formatStaffNumber(processingResult.processed),
                 errors: formatStaffNumber(processingResult.errors)
               })}
               {processingResult.errors ? <> {copy.queueRetryChecks}</> : null}
             </Banner>
           </div>
        )}

        <div className="admin-review-layout moderation-layout">
          <Card variant="summary" className="stack admin-review-panel review-queue-panel" style={{ padding: 0 }}>
            <div className="admin-review-panel-header">
               <div>
                  <h2 id="moderation-queue-title" tabIndex={-1}>{copy.queueHeading}</h2>
                  <p role="status" data-testid="moderation-queue-count" className="muted-text">
                    {queue.total !== undefined ? copy.queueCount({ shown: queue.items.length, count: queue.total }) : null}
                  </p>
               </div>
               <Button type="button" variant="ghost" disabled={queue.loading || submitting} onClick={refreshQueue}>{copy.queueRefresh}</Button>
            </div>
            <div className="admin-review-queue-tools">
               <Field label={copy.queueStatus}>
                   <SelectInput disabled={submitting} data-testid="moderation-status-filter" value={statusFilter} onChange={(e) => filterQueue(e.target.value)}>
                     {statusOptions.map((opt) => <option key={opt} value={opt}>{stateLabel(opt)}</option>)}
                   </SelectInput>
               </Field>
              <Field label={copy.queuePurpose}>
                <SelectInput data-testid="moderation-purpose-filter" disabled={submitting} value={purpose} onChange={(event) => {
                  clearReview();
                  setPurpose(event.target.value as typeof purpose);
                }}>
                  <option value="">{copy.queueAllPurposes}</option>
                  <option value="profile">{copy.profileMedia}</option>
                  <option value="job">{copy.jobMedia}</option>
                </SelectInput>
              </Field>
              <Field label={copy.queueSearch} hint={copy.queueSearchHint}>
                <TextInput
                  data-testid="moderation-queue-search"
                  value={queueSearch}
                  disabled={submitting}
                  onChange={(event) => { clearReview(); setQueueSearch(event.target.value); }}
                  maxLength={160}
                />
              </Field>
              <Field label={copy.queueOrder}>
                <SelectInput
                  data-testid="moderation-sort-order"
                  value={queueSortOrder}
                  disabled={submitting}
                  onChange={(event) => { clearReview(); setQueueSortOrder(event.target.value as QueueSortOrder); }}
                >
                  <option value="oldest">{copy.queueOldest}</option>
                  <option value="newest">{copy.queueNewest}</option>
                </SelectInput>
              </Field>
            </div>

            <div className="admin-review-list-wrap">
              {queue.loading ? (
                <div role="status" className="admin-review-loading">{copy.queueLoading}</div>
              ) : !queue.items.length && !queue.error ? (
                <div className="admin-review-loading">
                  <EmptyState title={copy.queueEmpty} body={copy.queueEmptyHint} />
                </div>
              ) : (
                <div className="admin-review-list admin-review-list-group" role="region" aria-label={copy.queueRegion}>
                  {queue.items.map((item) => (
                    <ActionControl
                      key={item.mediaId}
                      type="button"
                      className={`admin-review-list-item ${selectedMediaId === item.mediaId ? "selected" : ""}`}
                      aria-pressed={selectedMediaId === item.mediaId}
                      disabled={submitting}
                      data-testid={`moderation-review-${item.mediaId}`}
                      onClick={(event) => openReview(item, event.currentTarget)}
                    >
                      <span className="admin-review-list-row">
                        <strong>{item.ownerDisplayName ? <bdi>{item.ownerDisplayName}</bdi> : copy.member({ id: shortId(item.ownerUserId) })}</strong>
                        <span className="pill">{stateLabel(item.mediaState)}</span>
                      </span>
                      {item.reasonCode ? <span className="muted-text">{reasons.get(item.reasonCode) ?? copy.unknownReason}</span> : null}
                      <span className="admin-review-id">{copy.queueMediaId({ id: shortId(item.mediaId) })}</span>
                      <span className="muted-text">{copy.queueSummary({
                        purpose: purposeLabel(item.purpose),
                        kind: item.kind === "image" ? copy.queuePhoto : copy.queueVideo,
                        date: formatDate(item.moderationCreatedAt)
                      })}</span>
                    </ActionControl>
                  ))}
                </div>
              )}
              {queue.error ? <Banner tone="error">{queue.error}</Banner> : null}
              {queue.nextCursor ? (
                <div className="queue-page-actions">
                  <Button type="button" variant="secondary" onClick={queue.loadMore} disabled={queue.loadingMore || submitting}>
                    {queue.loadingMore ? copy.queueLoadingMore : copy.queueLoadMore}
                  </Button>
                </div>
              ) : null}
            </div>
          </Card>

          <Card as="section" id="moderation-review" tabIndex={-1} aria-labelledby="moderation-review-title" variant="review" className="stack admin-review-panel admin-review-detail-panel" data-testid="moderation-details-panel">
            <BackToQueue onClick={backToQueue} />
            <div className="admin-review-detail-header">
              <h2 id="moderation-review-title" tabIndex={-1}>{details ? (details.media.kind === "image" ? copy.detailPhoto : copy.detailVideo) : copy.detailTitle}</h2>
              {details ? <span className="pill">{stateLabel(details.media.state)}</span> : null}
            </div>
            {receipt ? <ReviewReceipt>{receipt === "approved" ? copy.detailApproved : copy.detailRejected}</ReviewReceipt> : null}
            {detailError ? (
              <div className="stack">
                <Banner tone="error">{detailError}</Banner>
                <Button type="button" variant="secondary" onClick={refreshDetails}>{copy.detailRetry}</Button>
              </div>
            ) : null}
            {loadingDetails && !details ? <p role="status" className="muted-text">{copy.detailLoading}</p> : null}
            {!loadingDetails && !details && !detailError ? (
                <EmptyState title={copy.detailEmpty} body={copy.detailEmptyHint} />
            ) : details ? (
              <div className="stack" style={{ gap: "var(--spacing-lg)" }}>
                <div className="admin-review-facts" data-testid="moderation-media-summary" aria-label={copy.detailSummary}>
                  <div>
                    <span className="muted-text">{copy.detailMember}</span>
                    <strong>{selectedItem?.ownerDisplayName
                      ? <bdi>{selectedItem.ownerDisplayName}</bdi>
                      : copy.member({ id: shortId(details.media.ownerUserId) })}</strong>
                    <span>{copy.detailOwnerId({ id: details.media.ownerUserId })}</span>
                  </div>
                  <div>
                    <span className="muted-text">{copy.detailFileAccess}</span>
                    <strong>{purposeLabel(details.media.purpose)}</strong>
                    <span>{copy.detailAccessHint}</span>
                  </div>
                  <div>
                    <span className="muted-text">{copy.detailFile}</span>
                    <strong>{copy.detailSize({ size: formatStaffNumber(details.media.fileSizeBytes / 1024, 1) })}</strong>
                    <bdi>{details.media.contentType}</bdi>
                    <bdi className="admin-review-id">{details.media.id}</bdi>
                  </div>
                </div>

                {screening ? (
                  <section className="stack" aria-labelledby="moderation-screening-title">
                    <h3 id="moderation-screening-title">{copy.detailScreening}</h3>
                    <dl className="admin-screening-results">
                      {screeningChecks.map(([key, label, result]) => typeof result === "string" ? (
                        <div key={key}><dt>{label}</dt><dd>{screeningLabels.get(result) ?? copy.detailUnavailable}</dd></div>
                      ) : null)}
                    </dl>
                    {screeningHints(screening.details).map((hint, index) => (
                      <p className="muted-text" key={index}>{hint}</p>
                    ))}
                  </section>
                ) : null}

                <section className="stack" aria-labelledby="media-evidence-title" data-testid="moderation-media-preview">
                  <h3 id="media-evidence-title">{copy.detailEvidence}</h3>
                  {!previewAvailable && !loadingDetails ? (
                    <Banner tone="info">{copy.detailPreviewUnavailable}</Banner>
                  ) : showPreview && loadingDetails ? <p role="status" className="muted-text">{copy.detailPreviewLoading}</p> : showPreview ? (
                    <div className="admin-review-preview">
                      <ReviewMediaPreview
                        key={detailRevision}
                        media={details.media}
                        alt={copy.detailPreviewAlt}
                        testIdPrefix="moderation-preview"
                        onProgress={checkPlayback}
                        onReady={() => setReviewedSha256(details.media.checksumSha256)}
                        onFailure={revokeReview}
                      />
                    </div>
                  ) : <p className="muted-text">{copy.detailInspectHint}</p>}
                  <div className="review-preview-actions">
                    <Button type="button" variant="secondary" disabled={loadingDetails} onClick={() => {
                      setShowPreview(previewAvailable);
                      refreshDetails();
                    }}>{loadingDetails ? copy.detailRefreshing : !previewAvailable ? copy.detailRefresh : showPreview ? copy.detailRefreshPreview : copy.detailPreview}</Button>
                    {showPreview ? <Button type="button" variant="ghost" onClick={() => setShowPreview(false)}>{copy.detailClosePreview}</Button> : null}
                  </div>
                </section>

                {awaitingReview ? (
                  <div className="stack admin-review-form">
                    <h3>{details.media.state === "appeal_pending" ? copy.detailDecideAppeal : copy.detailDecide}</h3>
                    {details.media.state === "appeal_pending" ? (
                      <p className="muted-text">{copy.detailAppealHint}</p>
                    ) : null}
                    <Field label={copy.detailRejectionReason} hint={copy.detailReasonRequired}>
                      <SelectInput data-testid="moderation-reason-code" value={reasonCode} onChange={(event) => setReasonCode(event.target.value)}>
                        <option value="">{copy.detailChooseReason}</option>
                        {reviewReasons.map((reason) => <option key={reason.value} value={reason.value}>{reason.label}</option>)}
                      </SelectInput>
                    </Field>
                    <Field label={copy.detailNotes} hint={copy.detailNotesHint}>
                      <TextArea data-testid="moderation-notes" dir="auto" value={notes} onChange={(event) => {
                        setNotes(event.target.value);
                        if (reviewedSha256) checkPlayback();
                      }} placeholder={copy.detailNotesPlaceholder} />
                    </Field>
                    <div className="admin-review-decision-actions">
                      <Button type="button" data-testid="moderation-approve" disabled={submitting || !canReview} onClick={() => { setDecisionError(null); setDecision("approved"); }}>
                        {copy.detailApprove}
                      </Button>
                      <Button type="button" variant="secondary" data-testid="moderation-reject" disabled={submitting || !canReview || !reasonCode} onClick={() => { setDecisionError(null); setDecision("rejected"); }}>
                        {copy.detailReject}
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div className="stack admin-review-form">
                    <h3>{recordedReview ? copy.detailRecorded : copy.detailStatus}</h3>
                    <p>{recordedReview ? stateLabel(recordedReview.status) : copy.detailNoPendingReview}</p>
                    {typeof recordedNote === "string" && recordedNote ? <p dir="auto">{recordedNote}</p> : null}
                  </div>
                )}

                <div className="stack" style={{ gap: "8px" }}>
                  <h3 style={{ fontSize: "0.9rem", color: "var(--muted)" }}>{copy.detailHistory}</h3>
                  {details.moderationJobs.map((job) => (
                    <div key={job.id} className="admin-review-job-log-row">
                      <div>
                        <div style={{ fontWeight: 600, color: "var(--ink)" }}>{job.details?.source === "owner_appeal" ? copy.detailOwnerAppeal : job.stage === "ai_review"
                          ? job.details?.screeningStatus === "human_review_required"
                            ? copy.detailRouted
                            : job.details?.aiScores ? copy.detailSimulated : stateLabel(job.stage)
                          : stateLabel(job.stage)}</div>
                        {job.reasonCode ? <div className="muted-text">{reasons.get(job.reasonCode) ?? copy.unknownReason}</div> : null}
                      </div>
                      <span className="pill" style={{ padding: "2px 8px" }}>{stateLabel(job.status)}</span>
                    </div>
                  ))}
                </div>

                {receipt ? <Button type="button" variant="secondary" className="review-receipt-back" onClick={backToQueue}>{copy.detailReturn}</Button> : null}
                <ReviewConfirmation
                  decision={decision}
                  subject="upload"
                  busy={submitting || renewing}
                  onClose={() => setDecision(null)}
                  onConfirm={() => { if (decision) void onReview(decision); }}
                >
                  <p>{decision === "rejected"
                    ? copy.detailRejectEffect
                    : copy.detailApproveEffect}</p>
                  {decision === "rejected" ? <p><strong>{copy.detailReason}</strong> {reviewReasons.find((reason) => reason.value === reasonCode)?.label}</p> : null}
                  {notes.trim() ? <p className="review-confirm-note" dir="auto">{notes.trim()}</p> : null}
                  {decisionError ? <Banner tone="error">{decisionError}</Banner> : null}
                </ReviewConfirmation>
              </div>
            ) : null}
          </Card>
        </div>
      </div>
    </div>
  );
}

export default function ModerationPage(): React.JSX.Element {
  return (
    <PageShell>
      <RequireAdminSession review="moderation">
        <ModerationContent />
      </RequireAdminSession>
    </PageShell>
  );
}
