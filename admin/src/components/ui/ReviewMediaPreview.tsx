"use client";

import { staffTools } from "@illamhelp/shared-types/messages/staffTools";
import { useEffect, useRef, useState } from "react";
import type { ModerationDetails } from "@/lib/api";
import { Banner, CheckboxInput } from "./primitives";

// Keep the deadline in the review screen. A preview can be closed while its
// confirmation is still in use, including when opening another attachment.
export function usePreviewExpiry(deadline: number | null, expire: () => void) {
  useEffect(() => {
    if (deadline === null) return;
    let timer: number;
    const schedule = () => {
      const delay = Math.max(0, Math.min(deadline - Date.now(), 2_147_483_647));
      timer = window.setTimeout(() => {
        if (!Number.isFinite(deadline) || Date.now() >= deadline) expire();
        else schedule();
      }, delay);
    };
    schedule();
    return () => window.clearTimeout(timer);
  }, [deadline, expire]);
}

export function ReviewMediaPreview({
  media,
  alt,
  testIdPrefix,
  onProgress,
  onReady,
  onFailure,
}: {
  media: ModerationDetails["media"];
  alt: string;
  testIdPrefix?: string;
  onProgress: () => void;
  onReady: () => void;
  onFailure: () => void;
}) {
  const { previewUrl, kind } = media;
  // A fresh authorization for the exact same copy must not restart the
  // browser's active transfer. A manual refresh remounts the player.
  const [playerUrl] = useState(previewUrl);
  const [failed, setFailed] = useState(false);
  const [played, setPlayed] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const startedAt = useRef<number | null>(null);
  const player = useRef<HTMLVideoElement>(null);

  const fail = () => {
    setFailed(true);
    onFailure();
  };

  if (!previewUrl) return <Banner tone="info">{staffTools.noPreview}</Banner>;
  if (failed) return <Banner tone="error">{staffTools.previewFailed}</Banner>;
  if (kind === "image") {
    // Signed URLs are served directly by local or deployed object storage.
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={previewUrl} alt={alt} data-testid={testIdPrefix && `${testIdPrefix}-image`} onLoad={onReady} onError={fail} referrerPolicy="no-referrer" />;
  }

  return (
    <div className="stack" style={{ width: "100%", minWidth: 0, gap: "var(--spacing-sm)" }}>
      <video
        ref={player}
        src={playerUrl}
        controls
        playsInline
        preload="metadata"
        aria-label={alt}
        data-testid={testIdPrefix && `${testIdPrefix}-video`}
        onPlaying={({ currentTarget }) => { startedAt.current = currentTarget.currentTime; }}
        onSeeking={() => { startedAt.current = null; }}
        onTimeUpdate={({ currentTarget: video }) => {
          if (startedAt.current !== null && video.currentTime > startedAt.current &&
              (!video.paused || video.ended) && !video.seeking && !video.error &&
              video.readyState >= video.HAVE_CURRENT_DATA && video.videoWidth > 0 && video.videoHeight > 0) {
            startedAt.current = video.currentTime;
            if (!played) setPlayed(true);
            onProgress();
          }
        }}
        onError={fail}
      />
      {!played ? <p className="muted-text">{staffTools.playbackHint}</p> : null}
      <label style={{ display: "flex", alignItems: "center", minHeight: 44 }}>
        <CheckboxInput
          disabled={!played}
          checked={confirmed}
          onChange={({ target }) => {
            if (!played || !player.current || player.current.error ||
                !(Date.parse(media.previewUrlExpiresAt) > Date.now())) {
              fail();
              return;
            }
            setConfirmed(target.checked);
            if (target.checked) onReady();
            else onFailure();
          }}
        />
        {staffTools.playbackConfirmation}
      </label>
    </div>
  );
}
