"use client";

import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { formatUiError } from "@illamhelp/shared-types";
import { isMemberId } from "@illamhelp/shared-types/registration";
import { Banner, Button } from "@/components/ui/primitives";
import {
  listMyMediaPage, listPublicApprovedMediaPage,
  type MediaAssetRecord, type PublicMediaAssetRecord
} from "@/lib/api";
import { watchContactVisibility } from "@/lib/contact-members";
import { MediaPreviewGrid } from "./MediaPreviewGrid";

type Page<T> = { items: T[]; nextCursor: string | null };
type ReadPage<T> = (member: string, token: string, cursor?: string) => Promise<Page<T>>;
type AccessDenied = (status: number, paged: boolean) => void;
type MediaState<T> = Page<T> & {
  loading: boolean;
  loaded: boolean;
  error: string | null;
  restricted: boolean;
};

function initial<T>(): MediaState<T> {
  return { items: [], nextCursor: null, loading: false, loaded: false, error: null, restricted: false };
}

class InvalidPage extends Error {}

function matchesMember(value: string | null, member: string) {
  return typeof value === "string" && isMemberId(value) && value.toLowerCase() === member.toLowerCase();
}

async function readGallery(member: string, token: string, cursor?: string) {
  const page = await listPublicApprovedMediaPage(member, token, cursor);
  if (!Array.isArray(page?.items) || !page.items.every(item => item?.purpose === "profile" && item.state === "approved" &&
    matchesMember(item.profileUserId, member) && matchesMember(item.ownerUserId, member) &&
    item.jobId === null && item.downloadUrl && (item.kind === "image" || item.kind === "video"))) {
    throw new InvalidPage();
  }
  return page;
}

function readUploads(_member: string, token: string, cursor?: string) {
  return listMyMediaPage(token, cursor);
}

function useMediaPages<T extends { id: string }>(
  member: string | null | undefined, token: string | null, read: ReadPage<T>, subject: string, onDenied?: AccessDenied
) {
  const [page, setPage] = useState(initial<T>);
  // Media reads cannot be aborted. Invalidate the request itself, even on A → B → A.
  const pending = useRef<symbol | null>(null);
  const clear = useCallback(() => {
    pending.current = null;
    setPage(initial<T>());
  }, []);

  const load = useCallback(async (cursor?: string) => {
    if (!member || !token || pending.current || document.visibilityState !== "visible") return;
    const request = Symbol();
    pending.current = request;
    setPage(previous => ({ ...(cursor || !previous.loaded ? previous : initial<T>()),
      loading: true, restricted: false, error: null }));
    try {
      const result = await read(member, token, cursor);
      if (pending.current !== request) return;
      if (!Array.isArray(result?.items) || !result.items.every(item => typeof item?.id === "string" && item.id) ||
        (result.nextCursor !== null && (typeof result.nextCursor !== "string" || !result.nextCursor || result.nextCursor === cursor))) {
        throw new InvalidPage();
      }
      setPage(previous => {
        // Keep a newer upload or review receipt that arrived while this page was in flight.
        const items = new Map(previous.items.map(item => [item.id, item]));
        for (const item of result.items) if (!items.has(item.id)) items.set(item.id, item);
        return { ...initial<T>(), loaded: true, items: [...items.values()], nextCursor: result.nextCursor };
      });
    } catch (cause) {
      if (pending.current !== request) return;
      const details = cause && typeof cause === "object" ? cause : {};
      const status = "statusCode" in details ? details.statusCode : "status" in details ? details.status : undefined;
      const invalid = cause instanceof InvalidPage || ("grpcStatus" in details && details.grpcStatus === 15);
      const temporary = !invalid && ((status === undefined && cause instanceof Error) || status === 408 || status === 429 ||
        (typeof status === "number" && status >= 500));
      const message = formatUiError(cause, `Couldn’t load ${cursor && temporary ? "more" : "these"} ${subject}.`);
      setPage(previous => ({ ...(temporary ? previous : initial<T>()), loading: false, error: message, restricted: status === 403 }));
      if (status === 401 || status === 403 || status === 404 || status === 410) onDenied?.(status, !!cursor);
    } finally {
      if (pending.current === request) pending.current = null;
    }
  }, [member, token, read, subject, onDenied]);

  useLayoutEffect(() => {
    if (!member || !token) return;
    let visible = false;
    return watchContactVisibility(() => {
      visible = false;
      clear();
    }, () => {
      // A token change may also invalidate the profile in this commit.
      visible = true;
      queueMicrotask(() => { if (visible) void load(); });
    });
  }, [member, token, load, clear]);

  const updateItems = (update: (items: T[]) => T[]) =>
    setPage(previous => ({ ...previous, items: update(previous.items) }));
  return { ...page, load, updateItems, next: () => void load(page.nextCursor ?? undefined) };
}

export function useProfileUploads(member: string | undefined, token: string | null) {
  return useMediaPages<MediaAssetRecord>(member, token, readUploads, "uploads");
}

export function useProfileGallery(member: string | null | undefined, token: string | null, onDenied?: AccessDenied) {
  return useMediaPages<PublicMediaAssetRecord>(member, token, readGallery, "photos and videos", onDenied);
}

export function ProfileGallery({ gallery, reportable, testId, emptyText, moreLabel = "Load more media", suggestConnection = false }: {
  gallery: ReturnType<typeof useProfileGallery>;
  reportable: boolean;
  testId: string;
  emptyText: string;
  moreLabel?: string;
  suggestConnection?: boolean;
}) {
  const { items, loading, loaded, restricted, error, nextCursor } = gallery;
  return <>
    {loaded && (items.length > 0 || !nextCursor) && (
      <MediaPreviewGrid reportable={reportable} items={items} emptyText={emptyText} testId={testId} />
    )}
    {loading && <p role="status">{loaded ? "Loading more photos and videos…" : "Loading photos and videos…"}</p>}
    {error && (restricted && reportable
      ? <Banner tone="info">{suggestConnection
          ? "Connect with this member to see their approved photos and videos."
          : "You don’t have access to these photos and videos. Retry to check your access."}</Banner>
      : <Banner tone="error">{error}</Banner>)}
    {(error || nextCursor) && <div className="media-picker-actions">
      <Button type="button" variant="secondary" disabled={loading} onClick={gallery.next}>
        {error ? "Retry loading media" : moreLabel}
      </Button>
    </div>}
  </>;
}
