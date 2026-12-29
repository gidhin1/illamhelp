"use client";

import {
    addVerificationUpload, formatUiError, mustRecheckMutation, verificationBookingHint, verificationDocumentLabel, verificationForm,
    toggleVerificationDocument, verificationConfirmation, verificationDocumentsForStatus, verificationDraft,
    verificationLimitHint, verificationNeedsRefresh, verificationPageError, verificationPrivacy, verificationStatus,
    verificationVideoRejection
} from "@illamhelp/shared-types";

import { useCallback, useEffect, useRef, useState } from "react";

import { FilePicker } from "@/components/media/FilePicker";
import { PageShell } from "@/components/PageShell";
import { RequireSession } from "@/components/session/RequireSession";
import { useSession } from "@/components/session/SessionProvider";
import {
    Banner,
    Button,
    Card,
    CheckboxInput,
    Field,
    SectionHeader,
    Skeleton,
    StatusLabel,
    TextInput
} from "@/components/ui/primitives";
import {
    formatDate,
    getMyVerification,
    listVerificationDocumentsPage,
    MediaAssetRecord,
    submitVerification,
    VerificationRecord
} from "@/lib/api";
import { useMediaUpload } from "@/lib/use-media-upload";
import { trackEvent } from "@/lib/analytics";

export default function VerificationPage(): JSX.Element {
    const { user } = useSession();
    return <VerificationContent key={user?.userId} />;
}

function VerificationContent(): JSX.Element {
    const { accessToken } = useSession();
    const readId = useRef(0);
    const writing = useRef(false);
    const [verification, setVerification] = useState<VerificationRecord | null>(null);
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [success, setSuccess] = useState<string | null>(null);
    const [submitting, setSubmitting] = useState(false);
    const [uploading, setUploading] = useState(false);

    const [documentType, setDocumentType] = useState("government_id");
    const { upload } = useMediaUpload();
    const [documentFile, setDocumentFile] = useState<File | null>(null);
    const [draft, setDraft] = useState(() => verificationDraft<MediaAssetRecord>());
    const [loadingMore, setLoadingMore] = useState(false);
    const [pageError, setPageError] = useState<string | null>(null);
    const [notes, setNotes] = useState("");
    const fileInput = useRef<HTMLInputElement>(null);
    const { canSubmitNew, renewing, documentTypes, choices, selected, summary, problem, canFilter, canConfirm } =
        verificationForm(verification, draft);
    const selectedType = renewing ? "government_id" : documentType;
    const busy = loadingMore || submitting || uploading;
    const canSend = canConfirm && draft.confirmed && !busy && !documentFile;

    const loadVerification = useCallback(async (): Promise<void> => {
        if (!accessToken) return;
        const id = ++readId.current;
        writing.current = false;
        setSubmitting(false);
        setUploading(false);
        setLoadingMore(false);
        setPageError(null);
        setDraft(verificationDraft());
        setLoading(true);
        setLoadError(null);
        setError(null);
        setSuccess(null);
        try {
            const [result, documents] = await Promise.all([
                getMyVerification(accessToken),
                listVerificationDocumentsPage(accessToken)
            ]);
            const files = await verificationDocumentsForStatus(documents, result,
                cursor => listVerificationDocumentsPage(accessToken, cursor), () => id === readId.current);
            if (id !== readId.current) return;
            setVerification(result);
            setDraft(verificationDraft({ items: files, nextCursor: documents.nextCursor }));
        } catch (err) {
            if (id !== readId.current) return;
            setVerification(null);
            setLoadError(formatUiError(err, "Couldn’t load your verification details. Refresh and try again."));
        } finally {
            if (id === readId.current) setLoading(false);
        }
    }, [accessToken]);

    useEffect(() => {
        trackEvent("verification_started", {
            surface: "web"
        });
    }, []);

    useEffect(() => {
        const reads = readId;
        void loadVerification();
        return () => { reads.current++; };
    }, [loadVerification]);

    function requireRefresh(message: string) {
        setVerification(null);
        setDraft(verificationDraft());
        setSuccess(null);
        setLoadError(message);
        setLoading(false);
    }

    async function loadMore() {
        if (!accessToken || !draft.nextCursor || busy || writing.current || loading || loadError) return;
        const id = readId.current;
        writing.current = true;
        setPageError(null);
        setLoadingMore(true);
        setDraft({ ...draft, confirmed: false });
        try {
            const page = await listVerificationDocumentsPage(accessToken, draft.nextCursor);
            if (id === readId.current) setDraft(verificationDraft(page, draft));
        } catch (err) {
            if (id !== readId.current) return;
            if (verificationNeedsRefresh(err)) requireRefresh(verificationPageError);
            else setPageError(formatUiError(err, "Couldn’t load older documents. Try again."));
        } finally {
            if (id === readId.current) {
                writing.current = false;
                setLoadingMore(false);
            }
        }
    }

    const onSubmit = async (event: React.FormEvent): Promise<void> => {
        event.preventDefault();
        if (!accessToken || writing.current || loading || loadError || !canSubmitNew || !canSend) return;

        const id = readId.current;
        writing.current = true;
        setSubmitting(true);
        setError(null);
        setSuccess(null);
        try {
            const result = await submitVerification(
                {
                    documentType: selectedType,
                    documentMediaIds: selected.map(file => file.id),
                    notes: notes.trim() || undefined
                },
                accessToken
            );
            if (id !== readId.current) return;
            setVerification(result);
            setDraft(verificationDraft());
            setNotes("");
            setSuccess("Request sent. Check this page for the review result.");
        } catch (err) {
            if (id !== readId.current) return;
            if (err instanceof Error && "code" in err && err.code === "INVALID_DOCUMENT_SELECTION") {
                requireRefresh(verificationPageError);
            } else if (mustRecheckMutation(err)) {
                requireRefresh(formatUiError(err, "We couldn’t confirm your request. Refresh verification to check its status before sending another."));
            } else {
                setError(formatUiError(err, "Check your document type and try again."));
            }
        } finally {
            if (id === readId.current) {
                writing.current = false;
                setSubmitting(false);
            }
        }
    };

    const onUploadDocument = async (): Promise<void> => {
        if (!accessToken || !documentFile || writing.current || uploading || submitting || loading || loadError) return;
        const contentType = documentFile.type.trim().toLowerCase();
        if ((!contentType.startsWith("image/") && !contentType.startsWith("video/")) || !documentFile.size) {
            setError("Choose a readable photo or video of your document.");
            return;
        }
        const kind = contentType.startsWith("video/") ? "video" : "image";
        const id = readId.current;
        writing.current = true;
        let completing = false;
        setUploading(true);
        setError(null);
        setSuccess(null);
        try {
            const completed = await upload(documentFile, { kind, purpose: "verification_document", contentType },
                accessToken, () => { completing = true; });
            if (id !== readId.current) return;
            setDraft(previous => addVerificationUpload(previous, completed));
            clearFile();
            if (completed.state !== "rejected") setSuccess("Document uploaded. Select it below to include it in this request.");
        } catch (err) {
            if (id !== readId.current) return;
            if (completing && mustRecheckMutation(err)) {
                clearFile();
                requireRefresh("We couldn’t confirm the upload. Refresh verification to check your documents before uploading again.");
            } else {
                setError(formatUiError(err, "Couldn’t upload the document. Choose the file and try again."));
            }
        } finally {
            if (id === readId.current) {
                writing.current = false;
                setUploading(false);
            }
        }
    };

    function clearFile(): void {
        setDocumentFile(null);
        if (fileInput.current) fileInput.current.value = "";
    }

    const status = verification ? verificationStatus(verification.status, verification.bookingEligible) : null;
    const videoRejection = verificationVideoRejection(draft.items, verification);
    const uploadError = error ?? (documentFile ? null : videoRejection);

    return (
        <PageShell>
            <section className="section">
                <div className="container stack">
                    <SectionHeader title="Verify your profile" subtitle={verificationBookingHint} />
                    <RequireSession>
                        <div className="stack verification-flow">
                            {loadError ? <Banner tone="error">{loadError}</Banner> : null}
                            {success && !canSubmitNew ? <Banner tone="success">{success}</Banner> : null}
                            {loading && !verification ? <Skeleton lines={3} /> : null}
                            {verification && status ? (
                                <Card variant="review" className="stack">
                                    <h2 className="verification-status-heading">
                                        Current status <StatusLabel tone={status.tone}>{status.label}</StatusLabel>
                                    </h2>
                                    <p>{status.detail}{!canSubmitNew && videoRejection ? " " + videoRejection : null}</p>
                                    <dl className="grid two verification-request-details">
                                        <div><dt>Document type</dt><dd>{verificationDocumentLabel(verification.documentType)}</dd></div>
                                        <div><dt>Submitted</dt><dd>{formatDate(verification.createdAt)}</dd></div>
                                    </dl>
                                    {verification.reviewerNotes ? (
                                        <div className="verification-feedback">
                                            <h3>Review feedback</h3>
                                            <p>{verification.reviewerNotes}</p>
                                        </div>
                                    ) : null}
                                </Card>
                            ) : null}
                            {!loading && !loadError && canSubmitNew ? (
                                <Card variant="action" className="stack">
                                    <h2>{verification ? "Submit a new request" : "Submit a verification request"}</h2>
                                    <form className="stack" onSubmit={(event) => void onSubmit(event)}>
                                        <fieldset className="verification-document-types" disabled={busy}>
                                            <legend>1. Choose a document type</legend>
                                            {documentTypes.map(([value, label]) => (
                                                <label key={value}>
                                                    <input name="verification-document-type" type="radio" value={value} checked={selectedType === value} onChange={() => {
                                                        setDocumentType(value);
                                                        setDraft({ ...draft, confirmed: false });
                                                    }} />
                                                    <span>{label}</span>
                                                </label>
                                            ))}
                                        </fieldset>
                                        <div className="stack verification-step">
                                            <h3>2. Upload your document</h3>
                                            <p className="muted-text" id="verification-file-hint">{verificationPrivacy} Choose a photo or video of the document.</p>
                                            {uploadError ? <Banner tone="error">{uploadError}</Banner> : null}
                                            {success ? <Banner tone="success">{success}</Banner> : null}
                                            <div className="job-action-row">
                                                <FilePicker label="Choose private verification document" inputRef={fileInput} accept="image/*,video/*" secondary disabled={busy} aria-describedby="verification-file-hint" onChange={(event) => {
                                                    setError(null);
                                                    setSuccess(null);
                                                    setDraft({ ...draft, confirmed: false });
                                                    setDocumentFile(event.target.files?.[0] ?? null);
                                                }} />
                                            </div>
                                            {documentFile ? (
                                                <div className="stack verification-feedback">
                                                    <p role="status">{documentFile.name}</p>
                                                    <div className="job-action-row">
                                                        <Button type="button" disabled={busy} onClick={() => void onUploadDocument()}>{uploading ? "Uploading…" : "Upload private document"}</Button>
                                                        <Button type="button" variant="ghost" disabled={busy} onClick={clearFile}>Remove file</Button>
                                                    </div>
                                                </div>
                                            ) : null}
                                        </div>
                                        <div className="stack verification-step">
                                            <h3>3. Choose documents</h3>
                                            <p className="muted-text">{verificationLimitHint}</p>
                                            {canFilter ? (
                                                <label className="verification-reuse">
                                                    <CheckboxInput checked={draft.selectedOnly} disabled={busy || !selected.length}
                                                        onChange={() => setDraft({ ...draft, selectedOnly: !draft.selectedOnly })} />
                                                    Show selected only
                                                </label>
                                            ) : null}
                                            {choices.map(file => (
                                                <label key={file.id} className="verification-reuse">
                                                    <CheckboxInput checked={file.checked} disabled={busy} onChange={() => {
                                                        setError(null);
                                                        setSuccess(null);
                                                        setDraft(current => toggleVerificationDocument(current, file.id));
                                                    }} />
                                                    {file.label}
                                                </label>
                                            ))}
                                            {!choices.length ? <p>No available documents here. Upload a private document to continue.</p> : null}
                                            {pageError ? <Banner tone="error">{pageError}</Banner> : null}
                                            {draft.nextCursor && !draft.selectedOnly ? (
                                                <div><Button type="button" variant="ghost" disabled={busy} onClick={() => void loadMore()}>
                                                    {loadingMore ? "Loading…" : "Load older documents"}
                                                </Button></div>
                                            ) : null}
                                        </div>
                                        <div className="stack verification-step">
                                            <h3>4. Review and send</h3>
                                            <p role="status">{summary}</p>
                                            {selected.length ? <ul className="verification-feedback">
                                                {selected.map(file => <li key={file.id}>{file.label}</li>)}
                                            </ul> : null}
                                            {problem ? <Banner tone="error">{problem}</Banner> : null}
                                            <Field label="Notes for the reviewer (optional)">
                                                <TextInput maxLength={500} value={notes} disabled={busy} onChange={(event) => {
                                                    setNotes(event.target.value);
                                                    setDraft({ ...draft, confirmed: false });
                                                }} />
                                            </Field>
                                            {documentFile ? <p>Upload or remove the selected file before submitting.</p> : null}
                                            {canConfirm && !documentFile ? (
                                                <label className="verification-reuse">
                                                    <CheckboxInput checked={draft.confirmed} disabled={busy} onChange={event =>
                                                        setDraft({ ...draft, confirmed: event.target.checked })} />
                                                    {verificationConfirmation}
                                                </label>
                                            ) : null}
                                            <div><Button type="submit" disabled={!canSend}>
                                                {submitting ? "Submitting…" : "Submit verification request"}
                                            </Button></div>
                                        </div>
                                    </form>
                                </Card>
                            ) : null}
                            <div><Button type="button" variant="ghost" disabled={loading || busy} onClick={() => void loadVerification()}>
                                {loading ? "Refreshing…" : "Refresh verification"}
                            </Button></div>
                        </div>
                    </RequireSession>
                </div>
            </section>
        </PageShell>
    );
}
