import { staffTools, matchesPackagedText as toolsMatch } from "@illamhelp/shared-types/messages/staffTools";
import { staffDashboard, matchesPackagedText as dashboardMatches } from "@illamhelp/shared-types/messages/staffDashboard";
import { staffAudit, matchesPackagedText as auditMatches } from "@illamhelp/shared-types/messages/staffAudit";
import { staffModeration, matchesPackagedText as uploadsMatch } from "@illamhelp/shared-types/messages/staffModeration";
import { staffVerification, matchesPackagedText as verificationMatches } from "@illamhelp/shared-types/messages/staffVerification";

export function staffWordingReady(): boolean {
  return toolsMatch(staffTools) && dashboardMatches(staffDashboard) && auditMatches(staffAudit) &&
    uploadsMatch(staffModeration) && verificationMatches(staffVerification);
}
