import type { ConsentGrantRecord, PeopleRelationship, ProfileRecord } from "./api";

// Numeric components mean device-local time on both Hermes and web. Reject
// dates that roll into a different month or skip a nonexistent local hour.
export function localShareExpiry(value: string): string | undefined {
  const match = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})$/.exec(value.trim());
  if (!match) return undefined;
  const [, year, month, day, hour, minute] = match.map(Number);
  const date = new Date(year, month - 1, day, hour, minute);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day ||
      date.getHours() !== hour || date.getMinutes() !== minute) return undefined;
  return date.toISOString();
}

export function applicantPreview({
  userId, displayName, area, city, serviceCategories, visibility, contact
}: Pick<ProfileRecord, "userId" | "displayName" | "area" | "city" | "serviceCategories" | "visibility" | "contact">) {
  return {
    userId, displayName, area, city, serviceCategories,
    phone: visibility.phone ? contact.phone ?? "Not provided" : contact.phoneMasked ?? "Hidden"
  };
}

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
