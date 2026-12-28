"use client";

import { staffTools } from "@illamhelp/shared-types/messages/staffTools";
import { ArrowLeft } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Dialog } from "@illamhelp/ui-web/dialog";
import { Banner, Button } from "./primitives";

export type ReviewDecision = "approved" | "rejected";

export function useReviewWorkspace(queueHeadingId: string, reviewHeadingId: string) {
  const [open, setOpen] = useState(false);
  const returnTarget = useRef<HTMLButtonElement | null>(null);
  const [focusRevision, setFocusRevision] = useState(0);

  useEffect(() => {
    if (!focusRevision) return;

    const target = returnTarget.current;
    if (!open && target?.isConnected && target.getClientRects().length) {
      target.focus();
      return;
    }
    document.getElementById(open ? reviewHeadingId : queueHeadingId)?.focus();
  }, [focusRevision, open, queueHeadingId, reviewHeadingId]);

  return {
    open,
    show(trigger: HTMLButtonElement) {
      returnTarget.current = trigger;
      setOpen(true);
      setFocusRevision((current) => current + 1);
    },
    dismiss() {
      returnTarget.current = null;
      setOpen(false);
      setFocusRevision(0);
    },
    close() {
      if (open) {
        setOpen(false);
        setFocusRevision((current) => current + 1);
      }
    },
  };
}

export function BackToQueue({ onClick }: { onClick: () => void }) {
  return (
    <Button type="button" variant="ghost" className="review-back" onClick={onClick}>
      <ArrowLeft size={16} aria-hidden="true" /> {staffTools.back}
    </Button>
  );
}

export function ReviewReceipt({ children }: { children: React.ReactNode }) {
  const summary = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => summary.current?.focus());
    return () => window.cancelAnimationFrame(frame);
  }, []);

  return <div ref={summary} tabIndex={-1}><Banner tone="success">{children}</Banner></div>;
}

export function ReviewConfirmation({ decision, subject, children, busy, onClose, onConfirm }: {
  decision: ReviewDecision | null;
  subject: "upload" | "verification";
  children: React.ReactNode;
  busy: boolean;
  onClose: () => void;
  onConfirm: () => void;
}) {
  const rejecting = decision === "rejected";
  const title = subject === "upload"
    ? (rejecting ? staffTools.rejectUpload : staffTools.approveUpload)
    : (rejecting ? staffTools.rejectVerification : staffTools.approveVerification);

  return (
    <Dialog open={decision !== null} onClose={() => { if (!busy) onClose(); }} titleId="confirm-review-title">
      <h2 id="confirm-review-title">{title}</h2>
      <div className="stack">{children}</div>
      <div className="review-confirm-actions">
        <Button type="button" variant="secondary" disabled={busy} onClick={onClose}>{staffTools.cancel}</Button>
        <Button type="button" variant={rejecting ? "danger" : "primary"} loading={busy} onClick={onConfirm}>
          {rejecting ? staffTools.reject : staffTools.approve}
        </Button>
      </div>
    </Dialog>
  );
}
