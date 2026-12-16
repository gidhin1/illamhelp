import type { ConsentGrantRecord, PeopleRelationship, ProfileRecord } from "./api";

export function contactPeople(rows: PeopleRelationship[], me: string) {
  return rows.flatMap(row => {
    if (row.status !== "accepted" || (row.userAId !== me && row.userBId !== me)) return [];
    const memberId = row.userAId === me ? row.userBId : row.userAId;
    const name = row.displayName?.trim();
    return [{ connectionId: row.id, memberId, label: name ? `${name} (@${memberId})` : `@${memberId}` }];
  });
}

export function ownerStopReason(
  grant: Pick<ConsentGrantRecord, "ownerUserId" | "status" | "revokeReason">,
  viewerId: string
) {
  return grant.ownerUserId === viewerId && grant.status === "revoked" ? grant.revokeReason?.trim() || null : null;
}

export function visibleContacts({ contact, visibility }: Pick<ProfileRecord, "contact" | "visibility">) {
  return {
    email: (visibility.email && contact.email) || contact.emailMasked || "Not shared",
    phone: (visibility.phone && contact.phone) || contact.phoneMasked || "Not shared",
    alternatePhone: (visibility.alternatePhone && contact.alternatePhone) || "Not shared",
    fullAddress: (visibility.fullAddress && contact.fullAddress) || "Not shared"
  };
}

export function profileRating({ ratingAverage, ratingCount }: Pick<ProfileRecord, "ratingAverage" | "ratingCount">) {
  return ratingCount > 0 && ratingAverage != null && Number.isFinite(ratingAverage)
    ? `${ratingAverage.toFixed(1)} (${ratingCount})` : "No rating yet";
}
