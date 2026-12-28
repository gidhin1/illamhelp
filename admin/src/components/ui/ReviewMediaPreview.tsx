"use client";

import { staffTools } from "@illamhelp/shared-types/messages/staffTools";
import { useState } from "react";
import type { ModerationDetails } from "@/lib/api";
import { Banner } from "./primitives";

export function ReviewMediaPreview({
  media,
  alt,
  testIdPrefix,
  onReady,
  onFailure,
}: {
  media: ModerationDetails["media"];
  alt: string;
  testIdPrefix?: string;
  onReady: () => void;
  onFailure: () => void;
}) {
  const { previewUrl, kind } = media;
  const [failedUrl, setFailedUrl] = useState<string | null>(null);

  const fail = () => {
    setFailedUrl(previewUrl);
    onFailure();
  };

  if (!previewUrl) return <Banner tone="info">{staffTools.noPreview}</Banner>;
  if (failedUrl === previewUrl) {
    return <Banner tone="error">{staffTools.previewFailed}</Banner>;
  }
  if (kind === "image") {
    // Signed URLs are served directly by local or deployed object storage.
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={previewUrl} alt={alt} data-testid={testIdPrefix && `${testIdPrefix}-image`} onLoad={onReady} onError={fail} referrerPolicy="no-referrer" />;
  }
  return <video src={previewUrl} controls preload="metadata" aria-label={alt} data-testid={testIdPrefix && `${testIdPrefix}-video`} onLoadedMetadata={onReady} onError={fail} />;
}
