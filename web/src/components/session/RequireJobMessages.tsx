"use client";

import { useEffect, useState, type SyntheticEvent } from "react";
import { jobWordingReady, onJobWordingFailure } from "@illamhelp/shared-types/job-wording";
import { jobRecovery } from "@illamhelp/shared-types/messages/jobRecovery";
import { Button, Card } from "@/components/ui/primitives";

export function RequireJobMessages({ children }: { children: JSX.Element }) {
  const [blocked, setBlocked] = useState(false);
  useEffect(() => onJobWordingFailure(() => setBlocked(true)), []);
  if (blocked || !jobWordingReady()) {
    return <Card className="stack">
      <h2>{jobRecovery.title}</h2>
      <p role="alert">{jobRecovery.message}</p>
      <div><Button type="button" onClick={() => window.location.reload()}>{jobRecovery.retry}</Button></div>
    </Card>;
  }
  // Capture submissions inside dialogs too. Unmount the job and any open draft.
  function guard(event: SyntheticEvent) {
    if (jobWordingReady()) return;
    event.preventDefault();
    event.stopPropagation();
    setBlocked(true);
  }
  return <div style={{ display: "contents" }} onClickCapture={guard} onSubmitCapture={guard}>{children}</div>;
}
