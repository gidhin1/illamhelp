import { jobCommon } from "./messages/jobCommon";

export const applicationMessageHint = jobCommon.applicationHint;

export function validateApplicationMessage(message: string): string | null {
  const length = message.trim().length;
  if (length > 500) return jobCommon.tooLong;
  if (length > 0 && length < 4) return jobCommon.tooShort;
  return null;
}
