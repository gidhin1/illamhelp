import { PeoplePager } from "@illamhelp/shared-types";
import { useEffect, useMemo, useSyncExternalStore } from "react";
import { ApiRequestError, relationshipPage, type PeopleRelationship, type ProfileRecord } from "./api";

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
