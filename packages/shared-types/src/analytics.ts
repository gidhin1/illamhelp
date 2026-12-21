export type AnalyticsSurface = "web" | "mobile";

export type AnalyticsConsentStatus = "granted" | "denied";

export type AnalyticsEventName =
  | "landing_viewed"
  | "page_viewed"
  | "signup_started"
  | "signup_completed"
  | "login_completed"
  | "legal_consent_updated"
  | "profile_updated"
  | "profile_media_uploaded"
  | "job_created"
  | "job_media_uploaded"
  | "job_applied"
  | "connection_requested"
  | "connection_accepted"
  | "consent_requested"
  | "consent_granted"
  | "consent_revoked"
  | "verification_started"
  | "verification_submitted"
  | "help_topic_viewed"
  | "faq_viewed"
  | "legal_document_viewed";

export interface AnalyticsConsentChoice {
  analytics: AnalyticsConsentStatus;
  ads: AnalyticsConsentStatus;
  updatedAt: string;
}

// A partial or damaged preference must never activate measurement while the
// member is still being asked to choose. Only restore a complete UTC receipt.
export function parseAnalyticsConsent(stored: string | null | undefined): AnalyticsConsentChoice {
  const denied = { analytics: "denied", ads: "denied", updatedAt: "" } as const;
  if (!stored) return denied;
  try {
    const choice = JSON.parse(stored) as Partial<AnalyticsConsentChoice> | null;
    if ((choice?.analytics !== "granted" && choice?.analytics !== "denied") ||
        choice.ads !== "denied" || typeof choice.updatedAt !== "string") return denied;
    const normalized = new Date(choice.updatedAt).toISOString();
    if (choice.updatedAt !== normalized && choice.updatedAt !== normalized.replace(".000Z", "Z")) return denied;
    return { analytics: choice.analytics, ads: "denied", updatedAt: choice.updatedAt };
  } catch {
    return denied;
  }
}

export interface AnalyticsBaseParams {
  surface: AnalyticsSurface;
}

export type AnalyticsParamsByEvent = {
  landing_viewed: AnalyticsBaseParams & { surface: "web" | "mobile"; route: string };
  page_viewed: AnalyticsBaseParams & { surface: "web" | "mobile"; route: string };
  signup_started: AnalyticsBaseParams & { surface: "web" | "mobile"; source: string };
  signup_completed: AnalyticsBaseParams & { surface: "web" | "mobile"; method: string; user_type: string };
  login_completed: AnalyticsBaseParams & { surface: "web" | "mobile"; method: string };
  legal_consent_updated: AnalyticsBaseParams & {
    surface: "web" | "mobile";
    analytics_consent: AnalyticsConsentStatus;
    ad_consent: AnalyticsConsentStatus;
  };
  profile_updated: AnalyticsBaseParams & { surface: "web" | "mobile"; fields_changed_count: number };
  profile_media_uploaded: AnalyticsBaseParams & {
    surface: "web" | "mobile";
    media_kind: "image" | "video" | "mixed";
    media_count: number;
  };
  job_created: AnalyticsBaseParams & { surface: "web" | "mobile"; visibility: string };
  job_media_uploaded: AnalyticsBaseParams & {
    surface: "web" | "mobile";
    media_kind: "image" | "video" | "mixed";
    media_count: number;
  };
  job_applied: AnalyticsBaseParams & { surface: "web" | "mobile" };
  connection_requested: AnalyticsBaseParams & { surface: "web" | "mobile"; source: string };
  connection_accepted: AnalyticsBaseParams & { surface: "web" | "mobile" };
  consent_requested: AnalyticsBaseParams & { surface: "web" | "mobile"; field_count: number };
  consent_granted: AnalyticsBaseParams & { surface: "web" | "mobile"; field_count: number };
  consent_revoked: AnalyticsBaseParams & { surface: "web" | "mobile" };
  verification_started: AnalyticsBaseParams;
  verification_submitted: AnalyticsBaseParams;
  help_topic_viewed: AnalyticsBaseParams;
  faq_viewed: AnalyticsBaseParams;
  legal_document_viewed: AnalyticsBaseParams & {
    surface: "web" | "mobile";
    document_type: "privacy_policy" | "terms";
    version: string;
  };
};

export type AnalyticsEventPayload<TName extends AnalyticsEventName = AnalyticsEventName> = {
  [Name in AnalyticsEventName]: {
    event: Name;
    params: AnalyticsParamsByEvent[Name];
  };
}[TName];

// Events can originate in forms, URL parameters and loosely typed native bridges.
// Project each event onto its own low-cardinality, non-identifying fields.
const fields = {
  landing_viewed: ["route"], page_viewed: ["route"],
  signup_started: ["source"], signup_completed: ["method", "user_type"], login_completed: ["method"],
  legal_consent_updated: ["analytics_consent", "ad_consent"],
  profile_updated: ["fields_changed_count"],
  profile_media_uploaded: ["media_kind", "media_count"], job_media_uploaded: ["media_kind", "media_count"],
  job_created: ["visibility"], job_applied: [], connection_requested: ["source"], connection_accepted: [],
  consent_requested: ["field_count"], consent_granted: ["field_count"], consent_revoked: [],
  verification_started: [], verification_submitted: [], help_topic_viewed: [], faq_viewed: [],
  legal_document_viewed: ["document_type"]
} as const satisfies Record<AnalyticsEventName, readonly string[]>;

const values: Record<string, readonly string[]> = {
  source: ["register_form", "register_page", "profile", "search"],
  method: ["password", "google", "facebook", "apple"],
  user_type: ["both", "provider", "seeker"],
  visibility: ["public", "connections_only"],
  media_kind: ["image", "video", "mixed"],
  document_type: ["privacy_policy", "terms"],
  analytics_consent: ["granted"], ad_consent: ["denied"]
};

const webPaths = new Set([
  "/", "/auth/login", "/auth/onboarding", "/auth/register", "/connections", "/consent", "/delete-account",
  "/faq", "/help", "/jobs", "/jobs/applications", "/jobs/assigned", "/jobs/discover", "/jobs/posted",
  "/notifications", "/privacy-policy", "/profile", "/settings", "/terms", "/verification"
]);
const mobilePaths = new Set([
  "home", "people", "profile", "verify", "jobs", "jobs-discover", "jobs-posted", "jobs-applications",
  "jobs-assigned", "alerts", "privacy", "settings", "help", "faq", "terms", "privacy-policy"
]);

export function analyticsRoute(input: string, surface: AnalyticsSurface): string {
  const path = input.split(/[?#]/, 1)[0];
  if (surface === "mobile") return mobilePaths.has(path) ? path : "other";
  if (webPaths.has(path)) return path;
  if (/^\/jobs\/[^/]+\/?$/.test(path)) return "/jobs/[id]";
  if (/^\/profile\/[^/]+\/?$/.test(path)) return "/profile/[userId]";
  return "/other";
}

export function analyticsFields<T extends AnalyticsEventName>(
  surface: AnalyticsSurface, event: T, params: AnalyticsParamsByEvent[T]
): Record<string, string | number> | null {
  if (!Object.prototype.hasOwnProperty.call(fields, event) || params.surface !== surface) return null;
  const result: Record<string, string | number> = { surface };
  for (const key of fields[event]) {
    const value: unknown = Reflect.get(params, key);
    if (key === "route" && typeof value === "string") result.route = analyticsRoute(value, surface);
    else if (key.endsWith("_count") && typeof value === "number" && Number.isInteger(value)
      && value >= 0 && value <= 100) result[key] = value;
    else if (typeof value === "string" && values[key]?.includes(value)) result[key] = value;
  }
  return result;
}
