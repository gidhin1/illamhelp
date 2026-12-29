"use client";

import { mustRecheckMutation } from "@illamhelp/shared-types";
import { staffTools } from "@illamhelp/shared-types/messages/staffTools";
import { staffVerification } from "@illamhelp/shared-types/messages/staffVerification";

import { ActionControl } from "@illamhelp/ui-web";

import { useCallback, useRef, useState } from "react";
import { useStaffQueue, useStaffReadToken } from "@/components/ui/useStaffQueue";
import { AssignmentPanel } from "./AssignmentPanel";
import { hasPreview, mustClearRows } from "@/lib/review";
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
    formatDate,
    formatUiError,
    getModerationDetails,
    listVerifications,
    ModerationDetails,
    reviewVerification,
    VerificationRecord
} from "@/lib/api";

const STATUS_OPTS = [
  { value: "pending", label: staffVerification.pending },
  { value: "under_review", label: staffVerification.underReview },
  { value: "approved", label: staffVerification.approved },
  { value: "rejected", label: staffVerification.rejected },
  { value: "", label: staffVerification.all }
];

type VerificationSortOrder = "oldest" | "newest";

function shortId(value: string): string {
    return value.length > 12 ? `${value.slice(0, 8)}...${value.slice(-4)}` : value;
}

function statusLabel(status: VerificationRecord["status"]): string {
    return STATUS_OPTS.find((option) => option.value === status)?.label ?? staffVerification.unknownStatus;
}

function statusColor(status: VerificationRecord["status"]): string {
    if (status === "pending") return "var(--warning-text)";
    if (status === "approved") return "var(--success-text)";
    if (status === "rejected") return "var(--error-text)";
    return "var(--ink)";
}

function documentTypeLabel(documentType: string): string {
    // The API accepts free text. Never print an unrecognized type from an upload.
    switch (documentType) {
        case "government_id": return staffVerification.governmentId;
        case "professional_certification": return staffVerification.professionalCertificate;
        case "business_license": return staffVerification.businessLicence;
        case "utility_bill": return staffVerification.utilityBill;
        case "identity": return staffVerification.identity;
        case "passport": return staffVerification.passport;
        default: return staffVerification.otherDocument;
    }
}

const requestKey = (item: VerificationRecord) => item.id;

function VerificationsContent(): React.JSX.Element {
    const { accessToken, reviewAccess } = useSession();
    const [statusFilter, setStatusFilter] = useState("pending");
    const [queueSearch, setQueueSearch] = useState("");
    const [queueSortOrder, setQueueSortOrder] = useState<VerificationSortOrder>("oldest");
    const [selection, setSelection] = useState<{ id: string; assignmentId: string } | null>(null);
    const [reviewNotesById, setReviewNotesById] = useState<Record<string, string>>({});
    const [preview, setPreview] = useState<(ModerationDetails & { request: number }) | null>(null);
    const [previewError, setPreviewError] = useState<string | null>(null);
    const previewRequest = useRef(0);
    const [seen, setSeen] = useState<ReturnType<typeof checkedFile>[]>([]);
    const [rejectedFile, setRejectedFile] = useState(false);
    const [previewLoadingId, setPreviewLoadingId] = useState<string | null>(null);
    const writing = useRef(false);
    const [queueNotice, setQueueNotice] = useState<string | null>(null);
    const [actionLoading, setActionLoading] = useState(false);
    const [receipt, setReceipt] = useState<VerificationRecord | null>(null);
    const [decision, setDecision] = useState<ReviewDecision | null>(null);
    const [decisionError, setDecisionError] = useState<string | null>(null);
    const workspace = useReviewWorkspace("verification-queue-title", "verification-review-title");

    const query = queueSearch.trim();
    const readToken = useStaffReadToken(accessToken);
    const load = useCallback((cursor?: string) => listVerifications({
        status: statusFilter || undefined, limit: 100, cursor, query, newestFirst: queueSortOrder === "newest"
    }, readToken()), [readToken, query, queueSortOrder, statusFilter]);
    const queue = useStaffQueue(load, query, requestKey);
    const { items, loading, error, nextCursor } = queue;
    const assigned = items.find((item) => item.id === selection?.id && item.assignmentId === selection.assignmentId);
    const selectedRequest = receipt ?? assigned ?? null;
    const draftKey = assigned ? `${assigned.id}/${assigned.assignmentId}` : null;
    const activeReview = reviewAccess?.verification && !receipt &&
        (assigned?.status === "pending" || assigned?.status === "under_review");
    const { renew, renewing, resetRenewals } = usePreviewRenewal(activeReview ? draftKey : null, accessToken);

    function closePreview() {
        previewRequest.current++;
        setPreview(null);
        setRejectedFile(false);
        setPreviewError(null);
        setPreviewLoadingId(null);
    }

    function forgetDocument(mediaId: string) {
        setSeen((current) => current.filter((file) => file.mediaId !== mediaId));
        setDecision(null);
    }

    function invalidateAssignment(error: unknown) {
        clearReview();
        setReviewNotesById({});
        setQueueNotice(formatUiError(error, staffVerification.changed));
        queue.refresh();
    }

    function checkDocuments(playing?: ModerationDetails["media"], opening?: string) {
        if (!assigned || writing.current || rejectedFile) return;
        const files = seen.filter(file => file.mediaId !== opening && file.mediaId !== playing?.id);
        if (playing) files.push(checkedFile(playing));
        if (!files.length || files.some(file => !assigned.documentMediaIds.includes(file.mediaId))) return;
        void renew(files, {
            requestId: assigned.id, ownerUserId: assigned.userId, purpose: "verification_document", state: "approved"
        }, fresh => {
            setSeen(current => current.map(file => {
                const previous = files.find(item => item.mediaId === file.mediaId);
                if (previous?.expiresAt !== file.expiresAt) return file;
                const media = fresh.find(item => item.id === file.mediaId && item.checksumSha256 === file.reviewedSha256);
                return media ? checkedFile(media) : file;
            }));
            setPreview(current => {
                if (!current || current.request !== preview?.request) return current;
                const media = fresh.find(item => item.id === current.media.id);
                return media ? { ...current, media } : current;
            });
        }, error => {
            if (mustClearRows(error)) return invalidateAssignment(error);
            closePreview();
            setSeen([]);
            setDecision(null);
            setPreviewError(formatUiError(error, staffVerification.changed));
        });
    }

    function expireDocuments() {
        const now = Date.now();
        setSeen((current) => current.filter((file) => file.expiresAt > now));
        if (preview && Date.parse(preview.media.previewUrlExpiresAt) <= now) {
            previewRequest.current++;
            setPreview(null);
        }
        setDecision(null);
        setPreviewError(staffTools.previewExpired);
    }

    const deadlines = seen.map((file) => file.expiresAt);
    if (preview) deadlines.push(Date.parse(preview.media.previewUrlExpiresAt));
    usePreviewExpiry(deadlines.length ? Math.min(...deadlines) : null, expireDocuments);

    const onPreviewDocument = async (mediaId: string): Promise<void> => {
        if (!activeReview || !staffWordingReady() || !accessToken || !selectedRequest?.documentMediaIds.includes(mediaId)) return;
        checkDocuments(undefined, mediaId);
        const request = ++previewRequest.current;
        setPreview(null);
        setRejectedFile(false);
        forgetDocument(mediaId);
        setPreviewLoadingId(mediaId);
        setPreviewError(null);
        try {
            const details = await getModerationDetails(mediaId, accessToken, selectedRequest.id);
            if (request !== previewRequest.current || !staffWordingReady()) return;
            if (details.media.id !== mediaId || details.media.ownerUserId !== selectedRequest.userId ||
                details.media.purpose !== "verification_document") {
                setPreviewError(staffVerification.changed);
                return;
            }
            if (details.media.state === "rejected") {
                setRejectedFile(true);
                setPreviewError(staffVerification.screeningFailed);
                return;
            }
            if (details.media.state !== "approved" || !hasPreview(details.media, mediaId, true)) {
                setPreviewError(staffVerification.unavailable);
                return;
            }
            resetRenewals(mediaId);
            setPreview({ ...details, request });
        } catch (err) {
            if (request === previewRequest.current) {
                if (mustClearRows(err)) return invalidateAssignment(err);
                setPreview(null);
                setPreviewError(formatUiError(err, staffVerification.previewError));
            }
        } finally {
            if (request === previewRequest.current) setPreviewLoadingId(null);
        }
    };

    const onReview = async (
        requestId: string,
        notes: string,
        nextDecision: ReviewDecision
    ): Promise<void> => {
        if (!staffWordingReady() || !accessToken || writing.current || actionLoading || receipt ||
            !assigned?.assignmentId || !draftKey || assigned.id !== requestId || selectedRequest?.id !== requestId) return;
        if (nextDecision === "approved" ? !allDocumentsSeen : !canReject) return;
        if (!rejectedFile && seen.some((file) => file.expiresAt <= Date.now())) {
            expireDocuments();
            return;
        }
        const reviewedVideos = selectedRequest.documentMediaIds.flatMap((mediaId) => {
            const video = seen.find((file) => file.mediaId === mediaId && file.video);
            return video ? [{ mediaId, reviewedSha256: video.reviewedSha256 }] : [];
        });
        writing.current = true;
        setActionLoading(true);
        setDecisionError(null);
        try {
            const updated = await reviewVerification(
                requestId,
                {
                    assignmentId: assigned.assignmentId, decision: nextDecision, notes: notes.trim() || undefined,
                    ...(!rejectedFile && reviewedVideos.length ? { reviewedVideos } : {})
                },
                accessToken
            );
            setReceipt(updated);
            setSeen([]);
            queue.refresh();
            setReviewNotesById((previous) => {
                const next = { ...previous };
                delete next[draftKey];
                return next;
            });
            closePreview();
            setDecision(null);
        } catch (err) {
            if (mustRecheckMutation(err)) {
                clearReview();
                setReviewNotesById({});
                setQueueNotice(formatUiError(err, staffVerification.unconfirmed));
                queue.refresh();
            } else {
                setDecisionError(formatUiError(err, staffVerification.retry));
            }
        } finally {
            writing.current = false;
            setActionLoading(false);
        }
    };

    const selectedReviewNotes = draftKey ? reviewNotesById[draftKey] ?? "" : "";
    const selectedHasDocuments = (selectedRequest?.documentMediaIds.length ?? 0) > 0;
    const allDocumentsSeen = selectedHasDocuments && !renewing && !previewLoadingId && !previewError &&
        selectedRequest?.documentMediaIds.every((id) => seen.some((file) => file.mediaId === id));
    const selectedIsComplete = selectedRequest?.status === "approved" || selectedRequest?.status === "rejected";
    const canReject = selectedHasDocuments && !renewing && !previewLoadingId && (allDocumentsSeen || rejectedFile) &&
        selectedReviewNotes.trim().length >= 8;

    function clearReview() {
        setSelection(null);
        setSeen([]);
        setDecision(null);
        setDecisionError(null);
        setReceipt(null);
        closePreview();
        workspace.dismiss();
    }

    function selectFilter(value: string) {
        if (value === statusFilter) return;
        setStatusFilter(value);
        clearReview();
    }

    function backToQueue() {
        setSeen([]);
        setDecision(null);
        closePreview();
        if (receipt && !items.some((item) => item.id === receipt.id)) setSelection(null);
        setReceipt(null);
        workspace.close();
    }

    return (
             <div className="stack admin-review-page" data-review-open={workspace.open}>
               <div className="admin-review-topbar">
                 <div className="admin-review-title-block">
                    <h1 className="display-title admin-review-title">{staffVerification.title}</h1>
                    {reviewAccess?.assignment ? (
                      <a className="review-queue-filters" href="#assignment-title">{staffVerification.assignTitle}</a>
                    ) : null}
                 </div>
                 <div className="admin-review-segmented review-queue-filters" role="group" aria-label={staffVerification.filter}>
                    {STATUS_OPTS.map((opt) => (
                        <ActionControl
                          key={opt.value}
                          disabled={actionLoading}
                          className={statusFilter === opt.value ? "active" : ""}
                          onClick={() => selectFilter(opt.value)}
                          aria-pressed={statusFilter === opt.value}
                        >
                          {opt.label}
                        </ActionControl>
                    ))}
                 </div>
               </div>

                <div className="admin-review-shell">
                        <div className="stack" style={{ gap: "var(--spacing-lg)" }}>
                            <div className="admin-review-layout">
                                <Card variant="summary" className="verification-queue-panel admin-review-panel stack" style={{ padding: 0, overflow: "hidden" }}>
                                    <div className="verification-panel-header admin-review-panel-header">
                                      <div>
                                        <h2 id="verification-queue-title" tabIndex={-1}>{staffVerification.queue}</h2>
                                        <p className="muted-text" data-testid="verification-queue-count" role="status">
                                          {queue.total !== undefined ? staffVerification.showing({ shown: items.length, count: queue.total }) : null}
                                        </p>
                                      </div>
                                      <Button type="button" variant="ghost" disabled={loading || actionLoading} onClick={() => { clearReview(); queue.refresh(); }}>
                                        {staffVerification.refresh}
                                      </Button>
                                    </div>
                                    <div className="admin-review-queue-tools">
                                      <Field label={staffVerification.find} hint={staffVerification.searchHint}>
                                        <TextInput
                                          data-testid="verification-queue-search"
                                          value={queueSearch}
                                          disabled={actionLoading}
                                          maxLength={100}
                                          onChange={(event) => { clearReview(); setQueueSearch(event.target.value); }}
                                        />
                                      </Field>
                                      <Field label={staffVerification.order}>
                                        <SelectInput
                                          data-testid="verification-sort-order"
                                          value={queueSortOrder}
                                          disabled={actionLoading}
                                          onChange={(event) => { clearReview(); setQueueSortOrder(event.target.value as VerificationSortOrder); }}
                                        >
                                          <option value="oldest">{staffVerification.oldest}</option>
                                          <option value="newest">{staffVerification.newest}</option>
                                        </SelectInput>
                                      </Field>
                                    </div>
                                    {queueNotice ? <Banner tone="error">{queueNotice}</Banner> : null}
                                    {error ? <Banner tone="error">{error}</Banner> : null}
                                    {loading ? (
                                        <div style={{ padding: "var(--spacing-xl)", textAlign: "center" }}><p className="muted-text">{staffVerification.loading}</p></div>
                                    ) : !items.length && !error ? (
                                        <div style={{ padding: "var(--spacing-xl)" }}>
                                          <EmptyState
                                              title={staffVerification.empty}
                                              body={queueSearch ? staffVerification.emptySearch : staffVerification.emptyStatus}
                                          />
                                        </div>
                                    ) : (
                                        <div className="verification-queue-list admin-review-list-group" role="region" aria-label={staffVerification.requests}>
                                              {items.map((item) => {
                                                const selected = selectedRequest?.id === item.id;
                                                return (
                                                  <ActionControl
                                                    key={item.id}
                                                    disabled={actionLoading}
                                                    type="button"
                                                    className={`verification-queue-item ${selected ? "selected" : ""}`}
                                                    aria-pressed={selected}
                                                    data-testid={`verification-review-${item.id}`}
                                                    onClick={(event) => {
                                                        if (selection?.id !== item.id || selection.assignmentId !== item.assignmentId || receipt) clearReview();
                                                        setReceipt(null);
                                                        setQueueNotice(null);
                                                        setSelection({ id: item.id, assignmentId: item.assignmentId });
                                                        workspace.show(event.currentTarget);
                                                    }}
                                                  >
                                                    <span className="verification-queue-row">
                                                      <strong>{documentTypeLabel(item.documentType)}</strong>
                                                      <span className="pill" style={{ color: statusColor(item.status) }}>{statusLabel(item.status)}</span>
                                                    </span>
                                                    <span className="verification-queue-id">{staffVerification.memberId} <bdi dir="ltr">{item.userId}</bdi></span>
                                                    <span className="muted-text">{staffVerification.documents({
                                                      count: item.documentMediaIds.length, date: formatDate(item.createdAt)
                                                    })}</span>
                                                  </ActionControl>
                                                );
                                              })}
                                          {nextCursor ? (
                                            <div className="queue-page-actions">
                                              <Button type="button" variant="secondary" disabled={queue.loadingMore || actionLoading} onClick={queue.loadMore}>
                                                {queue.loadingMore ? staffVerification.loadingMore : staffVerification.loadMore}
                                              </Button>
                                            </div>
                                          ) : null}
                                        </div>
                                    )}
                                </Card>

                                <Card as="section" id="verification-review" aria-labelledby="verification-review-title" variant="review" className="verification-review-panel admin-review-panel admin-review-detail-panel stack" data-testid="verification-review-panel">
                                  <BackToQueue onClick={backToQueue} />
                                  <div className="admin-review-detail-header">
                                    <h2 id="verification-review-title" tabIndex={-1}>{selectedRequest ? documentTypeLabel(selectedRequest.documentType) : staffVerification.details}</h2>
                                    {selectedRequest ? <span className="pill" style={{ color: statusColor(selectedRequest.status) }}>{statusLabel(selectedRequest.status)}</span> : null}
                                  </div>
                                  {receipt ? <ReviewReceipt>
                                    {receipt.status === "approved" ? staffVerification.approvedReceipt : staffVerification.rejectedReceipt}
                                  </ReviewReceipt> : null}
                                  {selectedRequest ? (
                                    <>
                                      <div className="verification-facts" aria-label={staffVerification.facts}>
                                        <div>
                                          <span className="muted-text">{staffVerification.applicant}</span>
                                          <strong>{staffVerification.member({ id: shortId(selectedRequest.userId) })}</strong>
                                          <bdi dir="ltr" className="verification-queue-id">{selectedRequest.userId}</bdi>
                                        </div>
                                        <div>
                                          <span className="muted-text">{staffVerification.request}</span>
                                          <strong>{formatDate(selectedRequest.createdAt)}</strong>
                                          <bdi dir="ltr" className="verification-queue-id">{selectedRequest.id}</bdi>
                                        </div>
                                        {selectedRequest.reviewedAt ? (
                                          <div>
                                            <span className="muted-text">{staffVerification.reviewed}</span>
                                            <strong>{formatDate(selectedRequest.reviewedAt)}</strong>
                                          </div>
                                        ) : null}
                                      </div>

                                      {selectedRequest.notes ? (
                                        <Banner tone="info"><strong>{staffVerification.applicantNote}</strong><br /><bdi>{selectedRequest.notes}</bdi></Banner>
                                      ) : null}

                                      {activeReview ? <div className="stack">
                                        <div>
                                          <h3>{staffVerification.privateDocuments}</h3>
                                          <p className="muted-text">{staffVerification.privacy}</p>
                                        </div>
                                        {previewError ? <Banner tone="error">{previewError}</Banner> : null}
                                        {selectedRequest.documentMediaIds.length === 0 ? (
                                          <Banner tone="error">{staffVerification.noDocuments}</Banner>
                                        ) : (
                                          <div className="verification-evidence-grid">
                                            {selectedRequest.documentMediaIds.map((mediaId, index) => {
                                              const details = preview?.media.id === mediaId ? preview : null;
                                              return (
                                                <div key={mediaId} className="verification-document-preview">
                                                  <strong>{seen.some((file) => file.mediaId === mediaId)
                                                    ? staffVerification.previewed({ count: index + 1 })
                                                    : staffVerification.document({ count: index + 1 })}</strong>
                                                  <bdi dir="ltr" className="verification-queue-id">{mediaId}</bdi>
                                                  {details && previewLoadingId !== mediaId ? (
                                                    <div data-testid={`verification-document-preview-${mediaId}`}>
                                                      <ReviewMediaPreview
                                                        key={details.request}
                                                        media={details.media}
                                                        alt={staffVerification.previewDescription}
                                                        onProgress={() => checkDocuments(details.media)}
                                                        onReady={() => {
                                                            if (previewRequest.current !== details.request) return;
                                                            if (!hasPreview(details.media, mediaId, true)) {
                                                                expireDocuments();
                                                                return;
                                                            }
                                                            setSeen((current) => [...current.filter((file) => file.mediaId !== mediaId), checkedFile(details.media)]);
                                                        }}
                                                        onFailure={() => {
                                                            if (previewRequest.current === details.request) forgetDocument(mediaId);
                                                        }}
                                                      />
                                                    </div>
                                                  ) : null}
                                                  <Button
                                                    type="button"
                                                    variant="ghost"
                                                    disabled={previewLoadingId !== null}
                                                    onClick={() => void onPreviewDocument(mediaId)}
                                                  >
                                                    {previewLoadingId === mediaId ? staffVerification.previewLoading : details ? staffVerification.previewRefresh : staffVerification.previewOpen}
                                                  </Button>
                                                  {details ? <Button type="button" variant="ghost" onClick={closePreview}>{staffVerification.previewClose}</Button> : null}
                                                </div>
                                              );
                                            })}
                                          </div>
                                        )}
                                      </div> : null}

                                      {selectedIsComplete ? (
                                        <div className="admin-review-form stack">
                                          <h3>{staffVerification.recorded}</h3>
                                          <p>{selectedRequest.reviewerNotes ? <bdi>{selectedRequest.reviewerNotes}</bdi> : staffVerification.noNote}</p>
                                        </div>
                                      ) : (
                                        <div className="admin-review-form stack">
                                          <h3>{staffVerification.decision}</h3>
                                          <Field label={staffVerification.notes} hint={staffVerification.notesHint}>
                                            <TextArea
                                              dir="auto"
                                              maxLength={1000}
                                              value={selectedReviewNotes}
                                              disabled={actionLoading}
                                              onChange={(event) => {
                                                const value = event.target.value;
                                                checkDocuments();
                                                if (draftKey) setReviewNotesById((previous) => ({ ...previous, [draftKey]: value }));
                                              }}
                                              placeholder={staffVerification.placeholder}
                                            />
                                          </Field>
                                          <div className="verification-decision-actions">
                                            <Button type="button" data-testid={`verification-approve-${selectedRequest.id}`} disabled={actionLoading || !allDocumentsSeen} onClick={() => { setDecisionError(null); setDecision("approved"); }}>
                                              {staffVerification.approve}
                                            </Button>
                                            <Button type="button" variant="secondary" data-testid={`verification-reject-${selectedRequest.id}`} disabled={actionLoading || !canReject} onClick={() => { setDecisionError(null); setDecision("rejected"); }}>
                                              {staffVerification.reject}
                                            </Button>
                                          </div>
                                          {!selectedHasDocuments ? <p className="field-error">{staffVerification.required}</p> :
                                            !allDocumentsSeen && !rejectedFile ? <p className="muted-text">{staffVerification.previewRequired}</p> : null}
                                        </div>
                                      )}
                                      {receipt ? <Button type="button" variant="secondary" className="review-receipt-back" onClick={backToQueue}>{staffVerification.returnToQueue}</Button> : null}
                                      <ReviewConfirmation
                                        decision={decision}
                                        subject="verification"
                                        busy={actionLoading || renewing}
                                        onClose={() => setDecision(null)}
                                        onConfirm={() => { if (decision) void onReview(selectedRequest.id, selectedReviewNotes, decision); }}
                                      >
                                        <p>{decision === "rejected"
                                          ? staffVerification.rejectEffect
                                          : staffVerification.approveEffect}</p>
                                        {selectedReviewNotes.trim() ? <p className="review-confirm-note" dir="auto">{selectedReviewNotes.trim()}</p> : null}
                                        {decisionError ? <Banner tone="error">{decisionError}</Banner> : null}
                                      </ReviewConfirmation>
                                    </>
                                  ) : (
                                    <EmptyState
                                      title={staffVerification.select}
                                      body={staffVerification.instructions}
                                    />
                                  )}
                                </Card>
                            </div>
                        </div>
                </div>
            </div>
    );
}

function VerificationWorkspace() {
    const { reviewAccess } = useSession();
    const [revision, setRevision] = useState(0);
    return (
        <>
            {reviewAccess?.verification ? <VerificationsContent key={revision} /> : null}
            {reviewAccess?.assignment ? (
                <AssignmentPanel standalone={!reviewAccess.verification} onChange={() => setRevision(value => value + 1)} />
            ) : null}
        </>
    );
}

export default function VerificationsPage(): React.JSX.Element {
    return (
        <PageShell>
            <RequireAdminSession review="verification">
                <VerificationWorkspace />
            </RequireAdminSession>
        </PageShell>
    );
}
