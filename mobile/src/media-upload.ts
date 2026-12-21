import { checkVerificationUpload } from "@illamhelp/shared-types";
import { useCallback, useEffect, useRef } from "react";
import {
  completeMediaUpload, createMediaUploadTicket, listMyMediaPage, listVerificationDocumentsPage,
  type MediaAssetRecord, type MediaKind, type MediaPurpose
} from "./api";
import type { PickedMediaFile } from "./MediaUploadPanel";
import { mediaChecksum } from "./media-checksum";
import { shouldForceSignOut } from "./utils";

type Destination = { kind: MediaKind; contentType: string; purpose: MediaPurpose; jobId?: string };
type Confirmation = { mediaId: string; etag?: string; purpose: MediaPurpose; jobId?: string };
type UploadGuard = { current: () => boolean; completing: () => void };

// The navigator is keyed by member. Unmount closes the batch and discards
// pending confirmations. Selecting the same URI again creates a fresh object.
export function useMediaUploader() {
  const active = useRef<WeakMap<PickedMediaFile, Confirmation> | null>(null);
  useEffect(() => {
    active.current = new WeakMap();
    return () => { active.current = null; };
  }, []);

  return useCallback(async function upload(
    file: PickedMediaFile, destination: Destination, accessToken: string, guard?: UploadGuard
  ): Promise<MediaAssetRecord> {
    const confirmations = active.current;
    if (!confirmations) throw new Error("Upload cancelled.");
    const requireCurrent = () => {
      if (confirmations !== active.current || (guard && !guard.current())) throw new Error("Upload cancelled.");
    };
    const { kind, contentType, purpose, jobId } = destination;
    let confirmation = confirmations.get(file);
    if (confirmation && (confirmation.purpose !== purpose || confirmation.jobId !== jobId)) {
      throw new Error("Choose the file again for this upload.");
    }
    if (!confirmation) {
      const checksumSha256 = await mediaChecksum(file.uri);
      requireCurrent();
      const ticket = await createMediaUploadTicket({
        ...destination, fileSizeBytes: file.size, checksumSha256, originalFileName: file.name
      }, accessToken);
      requireCurrent();
      const response = await fetch(ticket.uploadUrl, {
        method: "PUT", headers: ticket.requiredHeaders,
        body: { uri: file.uri, name: file.name, type: contentType } as unknown as RequestInit["body"]
      });
      if (!response.ok) throw new Error("Upload failed.");
      const etag = response.headers.get("etag")?.replace(/"/g, "") || undefined;
      confirmation = { mediaId: ticket.mediaId, etag, purpose, jobId };
      confirmations.set(file, confirmation);
    }

    requireCurrent();
    guard?.completing();
    const { mediaId, etag } = confirmation;
    let completed: MediaAssetRecord;
    try {
      completed = await completeMediaUpload(mediaId, { etag }, accessToken);
    } catch (error) {
      requireCurrent();
      const failure = error as { statusCode?: number; status?: number } | null;
      const status = failure?.statusCode ?? failure?.status;
      if (status && status < 500 && status !== 408) throw error;
      // A lost acknowledgement can follow a committed completion. Only a
      // matching owner receipt proves success. Never reserve or PUT on retry.
      const read = purpose === "verification_document" ? listVerificationDocumentsPage : listMyMediaPage;
      const page = await read(accessToken).catch(cause => {
        if (shouldForceSignOut(cause)) throw cause;
        throw error;
      });
      const existing = page.items.find(item => item.id === mediaId && item.state !== "uploaded");
      if (!existing) throw error;
      completed = existing;
    }
    requireCurrent();
    if (purpose === "verification_document") checkVerificationUpload(mediaId, completed);
    if (completed.id !== mediaId || completed.kind !== kind || completed.purpose !== purpose ||
        (completed.jobId ?? undefined) !== jobId || completed.state === "uploaded") {
      throw new Error("Couldn’t confirm the uploaded file.");
    }
    confirmations.delete(file);
    return completed;
  }, []);
}
