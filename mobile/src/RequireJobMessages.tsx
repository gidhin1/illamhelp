import { useEffect, useState, type ReactElement } from "react";
import { jobWordingReady, onJobWordingFailure } from "@illamhelp/shared-types/job-wording";
import { jobNative, matchesPackagedText } from "@illamhelp/shared-types/messages/jobNative";
import { jobRecovery } from "@illamhelp/shared-types/messages/jobRecovery";
import { AppButton, Banner, SectionCard } from "./components";

function ready() {
  return jobWordingReady() && matchesPackagedText(jobNative);
}

export function RequireJobMessages({ children }: { children: ReactElement }) {
  // A retry must recheck even when the initial render failed before any
  // command fired. A fresh state object also covers changes on parent renders.
  const [{ blocked }, setState] = useState({ blocked: false });
  useEffect(() => onJobWordingFailure(() => setState({ blocked: true })), []);
  if (!blocked && ready()) return children;
  // A successful retry mounts a fresh screen, never a saved submission.
  return <SectionCard title={jobRecovery.title}>
    <Banner tone="error" message={jobRecovery.message} />
    <AppButton label={jobRecovery.retry} wrapLabel onPress={() => setState({ blocked: !ready() })} />
  </SectionCard>;
}
