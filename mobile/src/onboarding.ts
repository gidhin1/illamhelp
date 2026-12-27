import { CURRENT_LEGAL_VERSIONS } from "@illamhelp/shared-types";
import { onboarding } from "@illamhelp/shared-types/messages/onboarding";
import { readOnboarding } from "@illamhelp/shared-types/messages/onboardingRecovery";
import type { OnboardingStatus } from "./api";

// Setup may only accept the exact policies shown by this client.
export function hasOnboardingReceipt(status: OnboardingStatus, complete: boolean): boolean {
  return status?.complete === complete &&
    status.termsVersion === CURRENT_LEGAL_VERSIONS.terms &&
    status.privacyPolicyVersion === CURRENT_LEGAL_VERSIONS.privacyPolicy;
}

export function setupCopy(status: OnboardingStatus): typeof onboarding | null {
  return hasOnboardingReceipt(status, false) ? readOnboarding(onboarding) : null;
}
