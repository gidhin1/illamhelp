import { navigation } from "./messages/navigation";

export * from "./job-inventory";
export * from "./job-address";
export * from "./legal-ui";
export * from "./member-session";

export * from "./alerts-ui";
export * from "./unread-count";
export * from "./settings-ui";
export * from "./verification-ui";
export * from "./booking-ui";

export * from "./analytics";
export * from "./legal";
export { formatUiError, mustRecheckMutation, needsPageRestart, safeResponseMessage } from "./ui-errors";

export type UserRole = "seeker" | "provider" | "admin" | "support";

export type ConnectionStatus = "pending" | "accepted" | "declined" | "blocked";

export type ConsentField =
  | "phone"
  | "alternate_phone"
  | "email"
  | "full_address";

export type ConsentGrantStatus = "active" | "revoked" | "expired";

export type MediaKind = "image" | "video";

export type MetadataValue =
  | string
  | number
  | boolean
  | null
  | MetadataDto
  | MetadataValue[];

export interface MetadataDto {
  [key: string]: MetadataValue;
}

export interface CursorPageDto<T> {
  items: T[];
  limit: number;
  nextCursor: string | null;
}

export interface JobDto {
  id: string;
  seekerUserId: string;
  category: string;
  title: string;
  description: string;
  locationText: string;
  locationLatitude: number | null;
  locationLongitude: number | null;
  seekerRating: number | null;
  visibility: "public" | "connections_only";
  status:
    | "posted"
    | "accepted"
    | "in_progress"
    | "completed"
    | "payment_done"
    | "payment_received"
    | "closed"
    | "cancelled";
  assignedProviderUserId: string | null;
  bookingPaused?: boolean;
  acceptedApplicationId: string | null;
  assignmentRevokeUntil: string | null;
  serverNow: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface JobApplicationDto {
  id: string;
  jobId: string;
  providerUserId: string;
  status: "applied" | "shortlisted" | "accepted" | "rejected" | "withdrawn" | "cancelled";
  message: string | null;
  createdAt: string;
  updatedAt: string;
}

export type MediaState =
  | "uploaded"
  | "scanning"
  | "ai_reviewed"
  | "human_review_pending"
  | "approved"
  | "rejected"
  | "appeal_pending"
  | "appeal_resolved";

export type ThemePreference = "system" | "dark" | "light";

export type AppNavPlacement = "bottomBar" | "drawer" | "contextual";

export type AppNavIcon =
  | "home"
  | "people"
  | "profile"
  | "verify"
  | "jobs"
  | "alerts"
  | "privacy"
  | "settings"
  | "help"
  | "chevronDown"
  | "chevronRight"
  | "menu"
  | "theme";

export type AppNavRouteKey =
  | "home"
  | "people"
  | "profile"
  | "verify"
  | "jobs"
  | "jobs-discover"
  | "jobs-posted"
  | "jobs-applications"
  | "jobs-assigned"
  | "alerts"
  | "privacy"
  | "settings"
  | "help";

export interface AppNavItem {
  key: AppNavRouteKey;
  label: string;
  shortLabel: string;
  icon: AppNavIcon;
  placement: AppNavPlacement;
  order: number;
  mobileTitle: string;
  webHref?: string;
  children?: AppNavItem[];
}

export const MOBILE_NAVIGATION: AppNavItem[] = [
  {
    key: "home",
    label: navigation.home,
    shortLabel: navigation.home,
    icon: "home",
    placement: "bottomBar",
    order: 1,
    mobileTitle: navigation.home,
    webHref: "/"
  },
  {
    key: "people",
    label: navigation.people,
    shortLabel: navigation.people,
    icon: "people",
    placement: "drawer",
    order: 2,
    mobileTitle: navigation.people,
    webHref: "/connections"
  },
  {
    key: "jobs-discover",
    label: navigation.jobs,
    shortLabel: navigation.jobs,
    icon: "jobs",
    placement: "bottomBar",
    order: 2,
    mobileTitle: navigation.jobs,
    webHref: "/jobs/discover"
  },
  {
    key: "privacy",
    label: navigation.privacy,
    shortLabel: navigation.privacy,
    icon: "privacy",
    placement: "bottomBar",
    order: 3,
    mobileTitle: navigation.privacy,
    webHref: "/consent"
  },
  {
    key: "profile",
    label: navigation.profile,
    shortLabel: navigation.profile,
    icon: "profile",
    placement: "bottomBar",
    order: 4,
    mobileTitle: navigation.profile,
    webHref: "/profile"
  },
  {
    key: "verify",
    label: navigation.verify,
    shortLabel: navigation.verify,
    icon: "verify",
    placement: "drawer",
    order: 4,
    mobileTitle: navigation.verify,
    webHref: "/verification"
  },
  {
    key: "jobs",
    label: navigation.jobs,
    shortLabel: navigation.jobs,
    icon: "jobs",
    placement: "drawer",
    order: 3,
    mobileTitle: navigation.jobs,
    webHref: "/jobs/discover",
    children: [
      {
        key: "jobs-discover",
        label: navigation.discover,
        shortLabel: navigation.discover,
        icon: "jobs",
        placement: "drawer",
        order: 1,
        mobileTitle: navigation.jobs,
        webHref: "/jobs/discover"
      },
      {
        key: "jobs-posted",
        label: navigation.postedByMe,
        shortLabel: navigation.posted,
        icon: "jobs",
        placement: "drawer",
        order: 2,
        mobileTitle: navigation.myJobs,
        webHref: "/jobs/posted"
      },
      {
        key: "jobs-assigned",
        label: navigation.assignedToMe,
        shortLabel: navigation.assigned,
        icon: "jobs",
        placement: "drawer",
        order: 3,
        mobileTitle: navigation.assignedJobs,
        webHref: "/jobs/assigned"
      },
      {
        key: "jobs-applications",
        label: navigation.myApplications,
        shortLabel: navigation.applications,
        icon: "jobs",
        placement: "drawer",
        order: 4,
        mobileTitle: navigation.myApplications,
        webHref: "/jobs/applications"
      }
    ]
  },
  {
    key: "alerts",
    label: navigation.alerts,
    shortLabel: navigation.alerts,
    icon: "alerts",
    placement: "drawer",
    order: 5,
    mobileTitle: navigation.alerts,
    webHref: "/notifications"
  },
  {
    key: "settings",
    label: navigation.settings,
    shortLabel: navigation.settings,
    icon: "settings",
    placement: "drawer",
    order: 6,
    mobileTitle: navigation.settings,
    webHref: "/settings"
  },
  {
    key: "help",
    label: navigation.help,
    shortLabel: navigation.help,
    icon: "help",
    placement: "drawer",
    order: 7,
    mobileTitle: navigation.help,
    webHref: "/help"
  }
];

export const BOTTOM_BAR_NAV = MOBILE_NAVIGATION.filter(
  (item) => item.placement === "bottomBar"
).sort((a, b) => a.order - b.order);

export const DRAWER_NAV = MOBILE_NAVIGATION.filter((item) => item.placement === "drawer").sort(
  (a, b) => a.order - b.order
);

export { applicationMessageHint, validateApplicationMessage } from "./job-application";

export {
  contactApprovalPurpose, contactChangeMessage, contactPurposeHint, contactRequestStatusLabel, contactShareStatus,
  formatContactDecisionTime, formatShareEnd, validateStopSharingReason
} from "./contact-sharing";

export { mediaAppealError, mediaAppealReceipt, pendingMediaReviewLabel } from "./media-review";
export * from "./people";
export * from "./list-pages";

export * from "./member-commands";

export * from "./profile-edit";
export * from "./session-expiry";

// Aggregate fields alone cannot prove a review of completed work.
export const UNRATED_MEMBER = "No rating yet";
export * from "./safety";
