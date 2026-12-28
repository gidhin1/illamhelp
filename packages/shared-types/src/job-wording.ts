import { jobCommon, matchesPackagedText as commonMatch } from "./messages/jobCommon";
import { jobBooking, matchesPackagedText as bookingMatch } from "./messages/jobBooking";
import { jobLists, matchesPackagedText as listMatch } from "./messages/jobLists";
import { jobDetails, matchesPackagedText as detailMatch } from "./messages/jobDetails";

const listeners = new Set<() => void>();

export function jobWordingReady(): boolean {
  return commonMatch(jobCommon) && bookingMatch(jobBooking) && listMatch(jobLists) && detailMatch(jobDetails);
}

export function onJobWordingFailure(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

// A command can wait for local storage or renewal after the initial press.
// Check at dispatch too. Never put the rejected wording or payload in an error.
export function requireJobWording(platformReady = true): void {
  if (platformReady && jobWordingReady()) return;
  for (const notify of listeners) notify();
  throw new Error("MESSAGE_UNAVAILABLE");
}
