import { PeoplePager } from "@illamhelp/shared-types";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { SummaryProfile } from "../components/PersonSummary";
import { ApiRequestError, getProfileByUserId, relationshipPage, type PeopleRelationship, type ProfileRecord } from "./api";

// Relationship summaries are enough for both selectors. Never fetch a page of private profiles.
export function useContactMembers(token: string | null, me: string | null) {
  const pager = useMemo(() => new PeoplePager<PeopleRelationship>(
    (cursor, signal) => relationshipPage("accepted", token!, cursor, signal), row => row.id
  ), [token]);
  const page = useSyncExternalStore(pager.subscribe, pager.snapshot, pager.snapshot);
  useEffect(() => {
    if (token && me) void pager.load();
    return () => pager.cancel();
  }, [token, me, pager]);
  const people = useMemo(() => page.items.flatMap(row => {
    if (row.status !== "accepted" || !me || (row.userAId !== me && row.userBId !== me)) return [];
    const memberId = row.userAId === me ? row.userBId : row.userAId;
    return [{ connectionId: row.id, memberId, name: row.displayName, label: [row.displayName, memberId, row.locationLabel].filter(Boolean).join(" · ") }];
  }), [page.items, me]);
  return { people, page, pager };
}

export function contactAccessChanged(error: unknown): boolean {
  return error instanceof ApiRequestError && [403, 404, 409].includes(error.statusCode);
}

// A profile response may include shared details. Job cards must never retain them.
export function profileSummary({ userId, displayName, city, area, serviceCategories }: SummaryProfile): SummaryProfile {
  return { userId, displayName, city, area, serviceCategories };
}

export function watchContactVisibility(clear: () => void, refresh?: () => void) {
  const update = () => {
    if (document.visibilityState === "visible") refresh?.();
    else clear();
  };
  const restore = (event: PageTransitionEvent) => { if (event.persisted) update(); };
  window.addEventListener("pagehide", clear);
  window.addEventListener("pageshow", restore);
  document.addEventListener("visibilitychange", update);
  update();
  return () => {
    window.removeEventListener("pagehide", clear);
    window.removeEventListener("pageshow", restore);
    document.removeEventListener("visibilitychange", update);
    clear();
  };
}

export type ApplicantProfile = SummaryProfile & { phone: string };

export function useApplicantPreview(accessToken: string | null) {
  const [preview, setPreview] = useState<{ profile?: ApplicantProfile | null } | null>(null);
  const pending = useRef<AbortController | null>(null);
  const closePreview = useCallback(() => {
    pending.current?.abort();
    pending.current = null;
    setPreview(null);
  }, []);
  useEffect(() => watchContactVisibility(closePreview), [closePreview, accessToken]);

  async function openPreview(userId: string) {
    if (!accessToken || document.visibilityState !== "visible") return;
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    setPreview({});
    try {
      const profile = await getProfileByUserId(userId, accessToken, controller.signal);
      if (controller.signal.aborted) return;
      const phone = profile.visibility.phone
        ? profile.contact.phone ?? "Not provided"
        : profile.contact.phoneMasked ?? "Hidden";
      setPreview({ profile: { ...profileSummary(profile), phone } });
    } catch {
      if (!controller.signal.aborted) setPreview({ profile: null });
    } finally {
      if (pending.current === controller) pending.current = null;
    }
  }

  return { preview, openPreview, closePreview };
}

export function memberContact(profile: Pick<ProfileRecord, "contact" | "visibility" | "ratingAverage" | "ratingCount">) {
  const { contact, visibility, ratingAverage, ratingCount } = profile;
  return {
    email: (visibility.email && contact.email) || contact.emailMasked || "Not shared",
    phone: (visibility.phone && contact.phone) || contact.phoneMasked || "Not shared",
    alternatePhone: visibility.alternatePhone && contact.alternatePhone,
    address: (visibility.fullAddress && contact.fullAddress) || "Not shared",
    rating: ratingCount > 0 && ratingAverage != null ? `${ratingAverage.toFixed(1)} (${ratingCount})` : "No rating yet"
  };
}
