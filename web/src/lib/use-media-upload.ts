"use client";

import { checkVerificationUpload } from "@illamhelp/shared-types";
import { useEffect, useRef } from "react";
import { completeMediaUpload, createMediaUploadTicket, type MediaKind, type MediaPurpose } from "./api";

type Destination = { purpose: MediaPurpose; jobId?: string };
type Confirmation = Destination & { mediaId: string; etag?: string };

async function sha256Hex(file: File, signal: AbortSignal) {
  const bytes = new Uint8Array(file.size);
  const chunkSize = 2 * 1024 * 1024;
  for (let offset = 0; offset < file.size; offset += chunkSize) {
    signal.throwIfAborted();
    const slice = file.size <= chunkSize ? file : file.slice(offset, offset + chunkSize);
    bytes.set(new Uint8Array(await slice.arrayBuffer()), offset);
  }
  signal.throwIfAborted();
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

// The screen is keyed by member and, for job media, job. After a successful
// PUT, retries need only the confirmation. Never keep a signed URL or token.
export function useMediaUpload() {
  const confirmations = useRef(new WeakMap<File, Confirmation>());
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);

  async function upload(file: File, target: Destination & { kind: MediaKind; contentType: string },
    accessToken: string, onConfirm?: () => void) {
    const controller = new AbortController();
    const { signal } = controller;
    active.current = controller;
    try {
      let receipt = confirmations.current.get(file);
      if (!receipt || receipt.purpose !== target.purpose || receipt.jobId !== target.jobId) {
        const checksumSha256 = await sha256Hex(file, signal);
        signal.throwIfAborted();
        const ticket = await createMediaUploadTicket({
          ...target, checksumSha256, fileSizeBytes: file.size, originalFileName: file.name
        }, accessToken);
        signal.throwIfAborted();
        const response = await fetch(ticket.uploadUrl, { method: "PUT", headers: ticket.requiredHeaders, body: file, signal });
        if (!response.ok) throw Object.assign(new Error("Upload failed"), { statusCode: response.status });
        receipt = {
          mediaId: ticket.mediaId, etag: response.headers.get("etag")?.replaceAll('"', "") || undefined,
          purpose: target.purpose, jobId: target.jobId
        };
        confirmations.current.set(file, receipt);
      }
      signal.throwIfAborted();
      onConfirm?.();
      const confirmed = await completeMediaUpload(receipt.mediaId, { etag: receipt.etag }, accessToken);
      signal.throwIfAborted();
      if (target.purpose === "verification_document") checkVerificationUpload(receipt.mediaId, confirmed);
      if (confirmed.id !== receipt.mediaId || confirmed.kind !== target.kind || confirmed.purpose !== target.purpose ||
        (confirmed.jobId ?? undefined) !== target.jobId || confirmed.state === "uploaded") {
        throw new Error("Couldn’t confirm the uploaded file.");
      }
      confirmations.current.delete(file);
      return confirmed;
    } finally {
      active.current = null;
    }
  }
  return { upload, busy: () => active.current !== null };
}
