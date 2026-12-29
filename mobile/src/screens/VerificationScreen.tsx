import { useMediaUploader } from "../media-upload";
import type { JSX } from "react";
import {
  addVerificationUpload, mustRecheckMutation, verificationBookingHint, verificationDocumentLabel, verificationForm,
  toggleVerificationDocument, verificationConfirmation, verificationDocumentsForStatus, verificationDraft,
  verificationLimitHint, verificationNeedsRefresh, verificationPageError, verificationPrivacy, verificationStatus,
  verificationVideoRejection
} from "@illamhelp/shared-types";

import {
  formatDate,
  getMyVerification,
  listVerificationDocumentsPage,
  MediaAssetRecord,
  MediaKind,
  submitVerification,
  VerificationRecord
} from "../api";

import {
  shouldForceSignOut, asError
} from "../utils";

import { useCallback, useEffect, useRef, useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { Checkbox } from "react-native-paper";
import * as DocumentPicker from "expo-document-picker";
import { useAppStyles } from "../theme-context";
import { AppButton, Banner, InputField, SectionCard, StatusLabel } from "../components";
import {
  MediaUploadPanel,
  PickedMediaFile
} from "../MediaUploadPanel";

function inferMediaKind(contentType: string): MediaKind | null {
  if (contentType.startsWith("image/")) return "image";
  if (contentType.startsWith("video/")) return "video";
  return null;
}

export function VerificationScreen({
  accessToken,
  onSessionInvalid
}: {
  accessToken: string;
  onSessionInvalid: () => void;
}): JSX.Element {
  const styles = useAppStyles();
  const [verification, setVerification] = useState<VerificationRecord | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const writing = useRef(false);
  const revision = useRef(0);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [documentType, setDocumentType] = useState("government_id");
  const [draft, setDraft] = useState(() => verificationDraft<MediaAssetRecord>());
  const [loadingMore, setLoadingMore] = useState(false);
  const [pageError, setPageError] = useState<string | null>(null);
  const [pickedDocumentFile, setPickedDocumentFile] = useState<PickedMediaFile | null>(null);
  const [documentUploading, setDocumentUploading] = useState(false);
  const uploadMedia = useMediaUploader();
  const [documentError, setDocumentError] = useState<string | null>(null);
  const [documentSuccess, setDocumentSuccess] = useState<string | null>(null);
  const [notes, setNotes] = useState("");

  const { canSubmitNew, renewing, documentTypes, choices, selected, summary, problem, canFilter, canConfirm } =
    verificationForm(verification, draft);
  const selectedType = renewing ? "government_id" : documentType;
  const busy = loadingMore || submitting || documentUploading;
  const canSend = canConfirm && draft.confirmed && !busy && !pickedDocumentFile;

  const load = useCallback(async (): Promise<void> => {
    const read = ++revision.current;
    setLoading(true);
    setSubmitting(false);
    setDocumentUploading(false);
    setLoadingMore(false);
    setPageError(null);
    setDraft(verificationDraft());
    setSuccess(null);
    setDocumentSuccess(null);
    setLoadError(null);
    setError(null);
    setDocumentError(null);
    try {
      const [record, documentsPage] = await Promise.all([
        getMyVerification(accessToken),
        listVerificationDocumentsPage(accessToken)
      ]);
      const files = await verificationDocumentsForStatus(documentsPage, record,
        cursor => listVerificationDocumentsPage(accessToken, cursor), () => read === revision.current);
      if (read !== revision.current) return;
      setVerification(record);
      setDraft(verificationDraft({ items: files, nextCursor: documentsPage.nextCursor }));
    } catch (requestError) {
      if (read !== revision.current) return;
      setVerification(null);
      const message = asError(requestError, "Couldn’t load your verification status. Refresh and try again.");
      setLoadError(message);
      if (shouldForceSignOut(requestError)) {
        onSessionInvalid();
      }
    } finally {
      if (read === revision.current) setLoading(false);
    }
  }, [accessToken, onSessionInvalid]);

  useEffect(() => {
    void load();
    return () => {
      revision.current++;
      writing.current = false;
    };
  }, [load]);

  function requireRefresh(message: string) {
    setVerification(null);
    setDraft(verificationDraft());
    setDocumentSuccess(null);
    setLoadError(message);
  }

  async function loadMore() {
    if (!draft.nextCursor || busy || writing.current || loading || loadError) return;
    const read = revision.current;
    writing.current = true;
    setPageError(null);
    setLoadingMore(true);
    setDraft({ ...draft, confirmed: false });
    try {
      const page = await listVerificationDocumentsPage(accessToken, draft.nextCursor);
      if (read === revision.current) setDraft(verificationDraft(page, draft));
    } catch (err) {
      if (read !== revision.current) return;
      if (shouldForceSignOut(err)) onSessionInvalid();
      else if (verificationNeedsRefresh(err)) requireRefresh(verificationPageError);
      else setPageError(asError(err, "Couldn’t load older documents. Try again."));
    } finally {
      if (read === revision.current) {
        writing.current = false;
        setLoadingMore(false);
      }
    }
  }

  const onSubmit = async (): Promise<void> => {
    if (writing.current || loading || loadError || !canSubmitNew || !canSend) return;

    const read = revision.current;
    writing.current = true;
    setSubmitting(true);
    setError(null);
    setSuccess(null);
    try {
      const created = await submitVerification(
        {
          documentType: selectedType,
          documentMediaIds: selected.map(file => file.id),
          notes: notes.trim() || undefined
        },
        accessToken
      );
      if (read !== revision.current) return;
      setVerification(created);
      setDraft(verificationDraft());
      setNotes("");
      setSuccess("Request sent. Check this page for the review result.");
    } catch (requestError) {
      if (read !== revision.current) return;
      if (shouldForceSignOut(requestError)) {
        onSessionInvalid();
      } else if (requestError instanceof Error && "code" in requestError && requestError.code === "INVALID_DOCUMENT_SELECTION") {
        requireRefresh(verificationPageError);
      } else if (mustRecheckMutation(requestError)) {
        // Only a fresh read may reopen the form after an uncertain commit.
        requireRefresh(asError(requestError, "We couldn’t confirm your request. Refresh verification to check its status before sending another."));
      } else {
        setError(asError(requestError, "Check the document type and try again."));
      }
    } finally {
      if (read === revision.current) {
        writing.current = false;
        setSubmitting(false);
      }
    }
  };

  const onPickDocument = useCallback(async (): Promise<void> => {
    if (writing.current) return;
    const read = revision.current;
    setDocumentError(null);
    setDocumentSuccess(null);
    const result = await DocumentPicker.getDocumentAsync({
      type: ["image/*", "video/*"],
      multiple: false,
      copyToCacheDirectory: true
    }).catch(() => {
      if (read === revision.current) setDocumentError("Couldn’t open the file picker. Try choosing the document again.");
      return null;
    });
    if (!result || read !== revision.current || writing.current) return;
    if (result.canceled) {
      return;
    }
    const asset = result.assets[0];
    if (!asset?.mimeType || !asset.size) {
      setDocumentError("Choose an image or video with a readable file size.");
      return;
    }
    if (!inferMediaKind(asset.mimeType)) {
      setDocumentError("Choose a photo or video of your document.");
      return;
    }
    setDraft(previous => ({ ...previous, confirmed: false }));
    setPickedDocumentFile({
      uri: asset.uri,
      name: asset.name || `verification-document-${Date.now()}`,
      mimeType: asset.mimeType,
      size: asset.size
    });
  }, []);

  const onUploadDocument = useCallback(async (): Promise<void> => {
    if (writing.current || documentUploading || submitting || loading || loadError) return;
    if (!pickedDocumentFile) {
      setDocumentError("Choose a private verification document first.");
      return;
    }
    const kind = inferMediaKind(pickedDocumentFile.mimeType);
    if (!kind) {
      setDocumentError("Choose a photo or video of your document.");
      return;
    }

    const read = revision.current;
    writing.current = true;
    let completing = false;
    setDocumentUploading(true);
    setDocumentError(null);
    setDocumentSuccess(null);
    try {
      const completed = await uploadMedia(pickedDocumentFile, {
        kind, purpose: "verification_document", contentType: pickedDocumentFile.mimeType
      }, accessToken, {
        current: () => read === revision.current,
        completing: () => { completing = true; }
      });
      if (read !== revision.current) return;
      setDraft(previous => addVerificationUpload(previous, completed));
      setPickedDocumentFile(null);
      if (completed.state !== "rejected") setDocumentSuccess("Document uploaded. Select it below to include it in this request.");
    } catch (requestError) {
      if (read !== revision.current) return;
      if (shouldForceSignOut(requestError)) {
        onSessionInvalid();
      } else if (completing && mustRecheckMutation(requestError)) {
        setPickedDocumentFile(null);
        requireRefresh("We couldn’t confirm your upload. Refresh verification to check your documents before uploading again.");
      } else {
        setDocumentError(asError(requestError, "Couldn’t upload the document. Choose the file and try again."));
      }
    } finally {
      if (read === revision.current) {
        writing.current = false;
        setDocumentUploading(false);
      }
    }
  }, [accessToken, documentUploading, loadError, loading, onSessionInvalid, pickedDocumentFile, submitting, uploadMedia]);

  const status = verification ? verificationStatus(verification.status, verification.bookingEligible) : null;
  const videoRejection = verificationVideoRejection(draft.items, verification);

  return (
    <ScrollView
      contentContainerStyle={styles.screenScroll}
      testID="verification-scroll"
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      automaticallyAdjustKeyboardInsets
    >
      <View style={styles.screenHeader}>
        <Text style={styles.screenTitle} accessibilityRole="header">Verify your profile</Text>
        <Text style={styles.screenSubtitle}>{verificationBookingHint}</Text>
      </View>
      {loadError ? <Banner tone="error" message={loadError} testID="verification-load-error" /> : null}
      {success ? <Banner tone="success" message={success} testID="verification-success-banner" /> : null}
      {loading && !verification ? <Text style={styles.cardBodyMuted}>Loading verification…</Text> : null}
      {verification && status ? (
        <SectionCard variant="review" title="Current status">
          <StatusLabel label={status.label} tone={status.tone} testID="verification-status" />
          <Text style={styles.cardBodyMuted}>{status.detail}{!canSubmitNew && videoRejection ? " " + videoRejection : null}</Text>
          <Text style={styles.dataMeta}>Document type: {verificationDocumentLabel(verification.documentType)}</Text>
          <Text style={styles.dataMeta}>Submitted: {formatDate(verification.createdAt)}</Text>
          {verification.reviewerNotes ? (
            <View style={styles.dataRow}>
              <Text style={styles.dataTitle}>Review feedback</Text>
              <Text style={styles.cardBodyMuted}>{verification.reviewerNotes}</Text>
            </View>
          ) : null}
        </SectionCard>
      ) : null}

      {!loading && !loadError && canSubmitNew ? (
        <>
          <SectionCard title="1. Choose a document type">
            <View style={styles.roleRow}>
              {documentTypes.map(([value, label]) => (
                <Pressable
                  key={value}
                  style={[styles.roleChip, selectedType === value ? styles.roleChipSelected : null]}
                  disabled={busy}
                  onPress={() => {
                    setDocumentType(value);
                    setDraft({ ...draft, confirmed: false });
                  }}
                  testID={`verification-doc-type-${value}`}
                  accessibilityRole="radio"
                  accessibilityLabel={label}
                  accessibilityState={{ checked: selectedType === value, disabled: busy }}
                >
                  <Text style={[styles.roleChipLabel, selectedType === value ? styles.roleChipLabelSelected : null]}>{label}</Text>
                </Pressable>
              ))}
            </View>
          </SectionCard>
          <SectionCard title="2. Upload your document">
            <MediaUploadPanel
              title="Private verification documents"
              description={verificationPrivacy}
              pickLabel="Add private document"
              uploadLabel="Upload private document"
              pickedFiles={pickedDocumentFile ? [pickedDocumentFile] : []}
              pendingItems={[]}
              uploading={busy}
              error={documentError ?? (pickedDocumentFile ? null : videoRejection)}
              success={documentSuccess}
              testID="verification-document-upload"
              onPick={() => void onPickDocument()}
              onClear={() => setPickedDocumentFile(null)}
              onRemove={() => setPickedDocumentFile(null)}
              onUpload={() => void onUploadDocument()}
            />
          </SectionCard>
          <SectionCard title="3. Choose documents">
            <Text style={styles.cardBodyMuted}>{verificationLimitHint}</Text>
            {canFilter ? (
              <Checkbox.Item mode="android" label="Show selected only" status={draft.selectedOnly ? "checked" : "unchecked"}
                onPress={() => setDraft({ ...draft, selectedOnly: !draft.selectedOnly })}
                disabled={busy || !selected.length} testID="verification-selected-only" />
            ) : null}
            {choices.map(file => (
              <Checkbox.Item key={file.id} mode="android" label={file.label} status={file.checked ? "checked" : "unchecked"}
                onPress={() => {
                  setError(null);
                  setDocumentSuccess(null);
                  setDraft(current => toggleVerificationDocument(current, file.id));
                }} disabled={busy} testID={`verification-document-${file.number}`} />
            ))}
            {!choices.length ? <Text style={styles.cardBodyMuted}>No available documents here. Upload a private document to continue.</Text> : null}
            {pageError ? <Banner tone="error" message={pageError} testID="verification-page-error" /> : null}
            {draft.nextCursor && !draft.selectedOnly ? (
              <AppButton label={loadingMore ? "Loading…" : "Load older documents"} variant="ghost" disabled={busy}
                onPress={() => void loadMore()} testID="verification-load-more" />
            ) : null}
          </SectionCard>
          <SectionCard title="4. Review and send">
            {error ? <Banner tone="error" message={error} testID="verification-error-banner" /> : null}
            <Text accessibilityLiveRegion="polite" style={styles.dataMeta} testID="verification-document-count">{summary}</Text>
            {selected.map(file => <Text style={styles.cardBody} key={file.id}>{file.label}</Text>)}
            {problem ? <Banner tone="error" message={problem} testID="verification-limit-error" /> : null}
            <InputField label="Notes for the reviewer (optional)" value={notes} editable={!busy} onChangeText={text => {
              setNotes(text);
              setDraft({ ...draft, confirmed: false });
            }} maxLength={500} multiline testID="verification-notes" />
            {pickedDocumentFile ? <Text style={styles.cardBodyMuted}>Upload or remove the selected file before submitting.</Text> : null}
            {canConfirm && !pickedDocumentFile ? (
              <Checkbox.Item mode="android" label={verificationConfirmation} status={draft.confirmed ? "checked" : "unchecked"}
                onPress={() => setDraft({ ...draft, confirmed: !draft.confirmed })} disabled={busy} testID="verification-confirm" />
            ) : null}
            <AppButton
              label={submitting ? "Submitting…" : "Submit verification request"}
              onPress={() => void onSubmit()}
              disabled={!canSend}
              testID="verification-submit"
            />
          </SectionCard>
        </>
      ) : null}

      <AppButton label={loading ? "Refreshing…" : "Refresh verification"} onPress={() => void load()} variant="ghost" disabled={loading || busy} testID="verification-refresh" />
    </ScrollView>
  );
}
