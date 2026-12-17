"use client";

import { formatUiError, mustRecheckMutation } from "@illamhelp/shared-types";

import { ActionControl } from "@illamhelp/ui-web";

import { useCallback, useEffect, useRef, useState } from "react";
import { useStaffQueue } from "@/components/ui/useStaffQueue";
import { hasPreview } from "@/lib/review";

import { PageShell } from "@/components/PageShell";
import { BackToQueue, ReviewConfirmation, ReviewReceipt, useReviewWorkspace, type ReviewDecision } from "@/components/ui/ReviewWorkspace";
import { ReviewMediaPreview } from "@/components/ui/ReviewMediaPreview";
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

function formatDate(value: string): string {
  return new Intl.DateTimeFormat("en", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit"
  }).format(new Date(value));
}

function purposeLabel(purpose: ModerationQueueItem["purpose"]): string {
  return purpose === "profile" ? "Profile media" : "Job media";
}

const reviewReasons = [
  { value: "policy_contact_details", label: "Contact details" },
  { value: "policy_private_information", label: "Private information" },
  { value: "policy_prohibited_content", label: "Prohibited content" },
  { value: "policy_unrelated_media", label: "Unrelated media" }
];

function stateLabel(value: string): string {
  if (value === "appeal_pending") return "Appeal pending";
  if (value === "human_review_pending") return "Human review pending";
  const label = value.replaceAll("_", " ");
  return label.charAt(0).toUpperCase() + label.slice(1);
}

function screeningLabel(value: string): string {
  const labels: Record<string, string> = {
    clean: "No malware detected",
    unverified: "File checksum could not be verified",
    decoded: "Photo decoded",
    animated_photo: "Animation needs review",
    format_mismatch: "File format mismatch",
    technical_photo_format_mismatch: "File format mismatch",
    malware_detected: "Malware detected",
    no_candidate: "No contact details flagged",
    contact_candidate: "Possible contact details",
    ambiguous_number: "Number needs review",
    not_run: "Check not run",
    disabled: "Check not run",
    unavailable: "Check unavailable",
    scanner_unavailable: "Scanner unavailable",
    no_candidate_in_sample: "No contact details flagged in sampled frames",
    incomplete_frame_check: "Frame check incomplete",
    outside_screening_limits: "Video exceeds screening limits",
    audio_not_checked: "Audio track found. Listen during review.",
    no_audio_stream: "No audio track found",
    silent_audio: "Decoded audio is silent",
    multiple_audio_tracks: "Multiple audio tracks. Check each track.",
    unsupported_audio_language: "Audio language needs review",
    speech_unconfirmed: "Speech could not be confirmed",
    spoken_contact_candidate: "Possible spoken contact details",
    spoken_number_needs_review: "Spoken number needs review",
    no_contact_in_transcript: "No contact details flagged in transcript",
    possible_explicit_imagery: "Possible explicit imagery",
    no_visual_candidate: "No explicit imagery flagged",
    incomplete_visual_check: "Visual check incomplete",
    below_50: "Below 50%",
    "50_to_89": "50% to below 90%",
    "90_or_above": "90% or higher",
    no_scene_sample: "No scene change sampled",
    scene_sampled: "Scene change sampled",
    scene_already_sampled: "Scene change covered by a spaced sample",
    scene_timestamp_unavailable: "Scene timestamp unavailable"
  };
  return labels[value] ?? stateLabel(value);
}

const mediaKey = (item: ModerationQueueItem) => item.mediaId;

function ModerationContent(): React.JSX.Element {
  const { accessToken } = useSession();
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

  const load = useCallback((cursor?: string) => listModerationQueue(accessToken!, {
    status: statusFilter, purpose: purpose || undefined, limit: 100, query, newestFirst: queueSortOrder === "newest", cursor
  }), [accessToken, purpose, query, queueSortOrder, statusFilter]);
  const queue = useStaffQueue(load, query, mediaKey);

  useEffect(() => {
    if (!accessToken || !selectedMediaId) return;

    let cancelled = false;
    void (async () => {
      setLoadingDetails(true);
      setDetailError(null);
      try {
        const result = await getModerationDetails(selectedMediaId, accessToken);
        if (result.media.id !== selectedMediaId || result.media.purpose === "verification_document") {
          throw new Error("The upload changed. Refresh the queue.");
        }
        if (!cancelled) setDetails(result);
      } catch (requestError) {
        if (!cancelled) {
          setDetails(null);
          setDetailError(formatUiError(requestError, "Couldn’t load this upload. Try loading the details again."));
        }
      } finally {
        if (!cancelled) setLoadingDetails(false);
      }
    })();
    return () => { cancelled = true; };
  }, [accessToken, detailRevision, selectedMediaId]);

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

  function backToQueue() {
    setShowPreview(false);
    if (receipt) clearReview();
    workspace.close();
  }

  function filterQueue(value: string) {
    setStatusFilter(value);
    clearReview();
  }

  function openReview(item: ModerationQueueItem, trigger: HTMLButtonElement) {
    if (selectedMediaId !== item.mediaId || receipt) {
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
    setReviewedSha256("");
    setLoadingDetails(true);
    setDetailRevision((current) => current + 1);
  }

  async function onProcessPending(): Promise<void> {
    if (!accessToken || writing.current || queue.loading || queue.error) return;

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
      setBanner({ tone: "error", message: formatUiError(requestError, "We couldn’t confirm which checks ran. Check the queue before starting another batch.") });
    } finally {
      writing.current = false;
      setSubmitting(false);
    }
  }

  async function onReview(nextDecision: ReviewDecision): Promise<void> {
    if (!accessToken || !selectedMediaId || writing.current || submitting || !canReview || !reviewedSha256) return;
    if (nextDecision === "rejected" && !reviewReasons.some((reason) => reason.value === reasonCode)) return;

    writing.current = true;
    setDecisionError(null);
    setSubmitting(true);
    try {
      const reviewed = await reviewMedia(
        selectedMediaId,
        { decision: nextDecision, reviewedSha256, reasonCode: nextDecision === "rejected" ? reasonCode : undefined, notes: notes.trim() || undefined },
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
        setBanner({ tone: "error", message: formatUiError(requestError, "We couldn’t confirm your decision. Check the upload’s status before reviewing it again.") });
      } else {
        setDecisionError(formatUiError(requestError, "Check your decision and notes before trying again."));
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
    ["Malware", screening?.reasonCode === "malware_detected" ? "malware_detected" : screening?.details.malwareCheck],
    ["Photo format", screening?.reasonCode === "technical_photo_format_mismatch"
      ? "format_mismatch" : screening?.details.photoValidation],
    ["Visible contact details", screening?.details.contactCheck],
    ["Photo visual check", screening?.details.visualCheck],
    ["Sampled video frames", screening?.details.videoFrames],
    ["Video visual check", screening?.details.videoVisualCheck],
    ["Visual model score band", screening?.details.visualConfidence],
    ["Scene changes", screening?.details.videoSceneCheck],
    ["Video audio", screening?.details.videoAudio]
  ] as const;

  const awaitingReview = selectedItem?.status === "pending" && details?.moderationJobs.some((job) =>
    job.id === selectedItem.moderationJobId && job.stage === "human_review" && job.status === "pending"
  );
  const previewAvailable = selectedItem?.stage === "human_review" && !!details && !!selectedMediaId && hasPreview(details.media, selectedMediaId, false);
  const canReview = awaitingReview && !loadingDetails && previewAvailable && reviewedSha256 === details.media.checksumSha256;
  const recordedReview = details?.moderationJobs.find((job) => job.stage === "human_review" && (job.status === "approved" || job.status === "rejected"));
  const recordedNote = recordedReview?.details?.notes;

  return (
    <div className="stack admin-review-page" data-review-open={workspace.open}>
      <div className="admin-review-topbar">
        <div className="admin-review-title-block">
           <h1 className="display-title admin-review-title">Review photos and videos</h1>
        </div>
        <div className="admin-review-actions review-queue-filters">
           <Button type="button" variant="secondary" data-testid="moderation-process-pending" disabled={submitting || queue.loading || !!queue.error} onClick={() => void onProcessPending()}>
             Run automated checks
           </Button>
        </div>
      </div>

      <div className="admin-review-shell">
        {banner && <div className="review-queue-filters" style={{ marginBottom: "var(--spacing-md)" }}><Banner tone={banner.tone}>{banner.message}</Banner></div>}
        {processingResult && (
           <div className="review-queue-filters" style={{ marginBottom: "var(--spacing-md)" }}>
             <Banner tone={processingResult.errors ? "error" : "success"}>
               Selected: {processingResult.selected}, Processed: {processingResult.processed}, Errors: {processingResult.errors}.
               {processingResult.errors ? " Some checks failed. Run automated checks again when the uploads are eligible for retry." : ""}
             </Banner>
           </div>
        )}

        <div className="admin-review-layout moderation-layout">
          <Card variant="summary" className="stack admin-review-panel review-queue-panel" style={{ padding: 0 }}>
            <div className="admin-review-panel-header">
               <div>
                  <h2 id="moderation-queue-title" tabIndex={-1}>Media queue</h2>
                  <p role="status" data-testid="moderation-queue-count" className="muted-text">
                    {queue.total !== undefined ? `Showing ${queue.items.length} of ${queue.total} ${queue.total === 1 ? "upload" : "uploads"}` : null}
                  </p>
               </div>
               <Button type="button" variant="ghost" disabled={queue.loading || submitting} onClick={refreshQueue}>Refresh queue</Button>
            </div>
            <div className="admin-review-queue-tools">
               <Field label="Status">
                   <SelectInput disabled={submitting} data-testid="moderation-status-filter" value={statusFilter} onChange={(e) => filterQueue(e.target.value)}>
                     {statusOptions.map((opt) => <option key={opt} value={opt}>{stateLabel(opt)}</option>)}
                   </SelectInput>
               </Field>
              <Field label="Purpose">
                <SelectInput data-testid="moderation-purpose-filter" disabled={submitting} value={purpose} onChange={(event) => {
                  clearReview();
                  setPurpose(event.target.value as typeof purpose);
                }}>
                  <option value="">All purposes</option>
                  <option value="profile">Profile media</option>
                  <option value="job">Job media</option>
                </SelectInput>
              </Field>
              <Field label="Search queue">
                <TextInput
                  data-testid="moderation-queue-search"
                  value={queueSearch}
                  disabled={submitting}
                  onChange={(event) => { clearReview(); setQueueSearch(event.target.value); }}
                  placeholder="Member or media ID"
                  maxLength={160}
                />
              </Field>
              <Field label="Order">
                <SelectInput
                  data-testid="moderation-sort-order"
                  value={queueSortOrder}
                  disabled={submitting}
                  onChange={(event) => { clearReview(); setQueueSortOrder(event.target.value as QueueSortOrder); }}
                >
                  <option value="oldest">Oldest first</option>
                  <option value="newest">Newest first</option>
                </SelectInput>
              </Field>
            </div>

            <div className="admin-review-list-wrap">
              {queue.loading ? (
                <div role="status" className="admin-review-loading">Loading queue...</div>
              ) : !queue.items.length && !queue.error ? (
                <div className="admin-review-loading">
                  <EmptyState title="No items found" body="Change the filter, clear your search, or run automated checks." />
                </div>
              ) : (
                <div className="admin-review-list admin-review-list-group" role="region" aria-label="Moderation queue">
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
                        <strong>{item.ownerDisplayName || `Member ${shortId(item.ownerUserId)}`}</strong>
                        <span className="pill">{stateLabel(item.mediaState)}</span>
                      </span>
                      {item.reasonCode ? <span className="muted-text">{screeningLabel(item.reasonCode)}</span> : null}
                      <span className="admin-review-id">Media ID: {shortId(item.mediaId)}</span>
                      <span className="muted-text">{purposeLabel(item.purpose)} · {item.kind === "image" ? "Photo" : "Video"} · {formatDate(item.moderationCreatedAt)}</span>
                    </ActionControl>
                  ))}
                </div>
              )}
              {queue.error ? <Banner tone="error">{queue.error}</Banner> : null}
              {queue.nextCursor ? (
                <div className="queue-page-actions">
                  <Button type="button" variant="secondary" onClick={queue.loadMore} disabled={queue.loadingMore || submitting}>
                    {queue.loadingMore ? "Loading…" : "Load more uploads"}
                  </Button>
                </div>
              ) : null}
            </div>
          </Card>

          <Card as="section" id="moderation-review" tabIndex={-1} aria-labelledby="moderation-review-title" variant="review" className="stack admin-review-panel admin-review-detail-panel" data-testid="moderation-details-panel">
            <BackToQueue onClick={backToQueue} />
            <div className="admin-review-detail-header">
              <h2 id="moderation-review-title" tabIndex={-1}>{details ? (details.media.kind === "image" ? "Review photo" : "Review video") : "Review details"}</h2>
              {details ? <span className="pill">{stateLabel(details.media.state)}</span> : null}
            </div>
            {receipt ? <ReviewReceipt>{receipt === "approved" ? "Media approved." : "Media rejected."}</ReviewReceipt> : null}
            {detailError ? (
              <div className="stack">
                <Banner tone="error">{detailError}</Banner>
                <Button type="button" variant="secondary" onClick={refreshDetails}>Retry details</Button>
              </div>
            ) : null}
            {loadingDetails && !details ? <p role="status" className="muted-text">Loading upload…</p> : null}
            {!loadingDetails && !details && !detailError ? (
                <EmptyState title="Select an upload" body="Choose an upload to see its evidence, checks and review history." />
            ) : details ? (
              <div className="stack" style={{ gap: "var(--spacing-lg)" }}>
                <div className="admin-review-facts" data-testid="moderation-media-summary" aria-label="Media review details">
                  <div>
                    <span className="muted-text">Member details</span>
                    <strong>{selectedItem?.ownerDisplayName || `Member ${shortId(details.media.ownerUserId)}`}</strong>
                    <span>Owner ID: {details.media.ownerUserId}</span>
                  </div>
                  <div>
                    <span className="muted-text">File access</span>
                    <strong>{purposeLabel(details.media.purpose)}</strong>
                    <span>Approval follows existing access rules</span>
                  </div>
                  <div>
                    <span className="muted-text">Media file</span>
                    <strong>{(details.media.fileSizeBytes / 1024).toFixed(1)} KB</strong>
                    <span>{details.media.contentType}</span>
                    <span className="admin-review-id">{details.media.id}</span>
                  </div>
                </div>

                {screening ? (
                  <section className="stack" aria-labelledby="moderation-screening-title">
                    <h3 id="moderation-screening-title">Screening results</h3>
                    <dl className="admin-screening-results">
                      {screeningChecks.map(([label, result]) => typeof result === "string" ? (
                        <div key={label}><dt>{label}</dt><dd>{screeningLabel(result)}</dd></div>
                      ) : null)}
                    </dl>
                    {typeof screening.details.videoFrameCount === "string" ? (
                      <p className="muted-text">Frames sampled {screening.details.videoFrameCount}</p>
                    ) : null}
                    {typeof screening.details.videoVisualFrameCount === "string" ? (
                      <p className="muted-text">Frames checked for explicit imagery {screening.details.videoVisualFrameCount}</p>
                    ) : null}
                    {typeof screening.details.videoVisualFlaggedSeconds === "string" ? (
                      <p className="muted-text">
                        Visual flags near {screening.details.videoVisualFlaggedSeconds.split(",").map((time) => `${time}s`).join(", ")}
                      </p>
                    ) : null}
                    {typeof screening.details.visualDetector === "string" ? (
                      <p className="muted-text">Visual detector {screening.details.visualDetector}</p>
                    ) : null}
                    {typeof screening.details.videoFlaggedSeconds === "string" ? (
                      <p className="muted-text">
                        Frames flagged at {screening.details.videoFlaggedSeconds.split(",").map((time) => `${time}s`).join(", ")}
                      </p>
                    ) : null}
                    {typeof screening.details.videoAudioFlaggedSeconds === "string" ? (
                      <p className="muted-text">Listen near {screening.details.videoAudioFlaggedSeconds}s</p>
                    ) : null}
                    {typeof screening.details.videoAudioDetector === "string" ? (
                      <p className="muted-text">Speech detector {screening.details.videoAudioDetector}</p>
                    ) : null}
                    {typeof screening.details.contactDetector === "string" ? (
                      <p className="muted-text">Text detector {screening.details.contactDetector}</p>
                    ) : null}
                  </section>
                ) : null}

                <section className="stack" aria-labelledby="media-evidence-title" data-testid="moderation-media-preview">
                  <h3 id="media-evidence-title">Upload evidence</h3>
                  {!previewAvailable && !loadingDetails ? (
                    <Banner tone="info">No safe preview is available. Check the screening results and refresh when the file is ready.</Banner>
                  ) : showPreview && loadingDetails ? <p role="status" className="muted-text">Loading preview…</p> : showPreview ? (
                    <div className="admin-review-preview">
                      <ReviewMediaPreview
                        key={detailRevision}
                        media={details.media}
                        alt="Upload preview"
                        testIdPrefix="moderation-preview"
                        onReady={() => setReviewedSha256(details.media.checksumSha256)}
                        onFailure={() => setReviewedSha256("")}
                      />
                    </div>
                  ) : <p className="muted-text">Open the file to inspect it before deciding.</p>}
                  <div className="review-preview-actions">
                    <Button type="button" variant="secondary" disabled={loadingDetails} onClick={() => {
                      setShowPreview(previewAvailable);
                      refreshDetails();
                    }}>{loadingDetails ? "Refreshing…" : !previewAvailable ? "Refresh details" : showPreview ? "Refresh preview" : "Preview upload"}</Button>
                    {showPreview ? <Button type="button" variant="ghost" onClick={() => setShowPreview(false)}>Close preview</Button> : null}
                  </div>
                </section>

                {awaitingReview ? (
                  <div className="stack admin-review-form">
                    <h3>{details.media.state === "appeal_pending" ? "Decide owner appeal" : "Record a decision"}</h3>
                    {details.media.state === "appeal_pending" ? (
                      <p className="muted-text">The owner requested another review. The upload stays hidden until approved.</p>
                    ) : null}
                    <Field label="Rejection reason" hint="Required to reject this upload.">
                      <SelectInput data-testid="moderation-reason-code" value={reasonCode} onChange={(event) => setReasonCode(event.target.value)}>
                        <option value="">Choose a reason</option>
                        {reviewReasons.map((reason) => <option key={reason.value} value={reason.value}>{reason.label}</option>)}
                      </SelectInput>
                    </Field>
                    <Field label="Moderator notes" hint="Optional. These notes are for staff.">
                      <TextArea data-testid="moderation-notes" value={notes} onChange={(event) => setNotes(event.target.value)} placeholder="Add a review note" />
                    </Field>
                    <div className="admin-review-decision-actions">
                      <Button type="button" data-testid="moderation-approve" disabled={submitting || !canReview} onClick={() => { setDecisionError(null); setDecision("approved"); }}>
                        Approve upload
                      </Button>
                      <Button type="button" variant="secondary" data-testid="moderation-reject" disabled={submitting || !canReview || !reasonCode} onClick={() => { setDecisionError(null); setDecision("rejected"); }}>
                        Reject upload
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div className="stack admin-review-form">
                    <h3>{recordedReview ? "Recorded decision" : "Review status"}</h3>
                    <p>{recordedReview ? stateLabel(recordedReview.status) : "There is no pending manual review for this upload."}</p>
                    {typeof recordedNote === "string" && recordedNote ? <p>{recordedNote}</p> : null}
                  </div>
                )}

                <div className="stack" style={{ gap: "8px" }}>
                  <h3 style={{ fontSize: "0.9rem", color: "var(--muted)" }}>Processing history</h3>
                  {details.moderationJobs.map((job) => (
                    <div key={job.id} className="admin-review-job-log-row">
                      <div>
                        <div style={{ fontWeight: 600, color: "var(--ink)", textTransform: "capitalize" }}>{job.details?.source === "owner_appeal" ? "Owner appeal" : job.stage === "ai_review"
                          ? job.details?.screeningStatus === "human_review_required"
                            ? "Routed to human review"
                            : job.details?.aiScores ? "Historical simulated scores" : stateLabel(job.stage)
                          : stateLabel(job.stage)}</div>
                        {job.reasonCode ? <div className="muted-text">{screeningLabel(job.reasonCode)}</div> : null}
                      </div>
                      <span className="pill" style={{ padding: "2px 8px" }}>{job.status}</span>
                    </div>
                  ))}
                </div>

                {receipt ? <Button type="button" variant="secondary" className="review-receipt-back" onClick={backToQueue}>Return to queue</Button> : null}
                <ReviewConfirmation
                  decision={decision}
                  subject="upload"
                  busy={submitting}
                  onClose={() => setDecision(null)}
                  onConfirm={() => { if (decision) void onReview(decision); }}
                >
                  <p>{decision === "rejected"
                    ? "The upload will stay hidden and the owner will be notified."
                    : "People who already have access will be able to view this upload."}</p>
                  {decision === "rejected" ? <p><strong>Reason</strong> {reviewReasons.find((reason) => reason.value === reasonCode)?.label}</p> : null}
                  {notes.trim() ? <p className="review-confirm-note">{notes.trim()}</p> : null}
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
      <RequireAdminSession>
        <ModerationContent />
      </RequireAdminSession>
    </PageShell>
  );
}
