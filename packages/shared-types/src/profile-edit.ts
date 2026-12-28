export const profileContactLabels = {
  email: "Contact email",
  phone: "Phone",
  alternatePhone: "Alternate phone",
  fullAddress: "Full address"
} as const;

export type ProfileContactKey = keyof typeof profileContactLabels;
const contactKeys = Object.keys(profileContactLabels) as ProfileContactKey[];
const optionalDetails = ["lastName", "city", "area"] as const;
type Detail = typeof optionalDetails[number];
type ProfileForm = Record<"firstName" | Detail | ProfileContactKey, string> & { serviceCategories: string[] };
type SavedProfile = Record<Detail, string | null> & {
  firstName: string;
  editToken?: string | null;
  serviceCategories: string[];
  contact: Record<ProfileContactKey, string | null>;
};

export type ProfilePatch = Partial<ProfileForm> & {
  editToken: string;
  clearFields?: (Detail | ProfileContactKey)[];
  sharingToken?: string;
};

export interface ProfileSharingPage {
  editToken: string;
  items: { userId: string; fields: ProfileContactKey[] }[];
  nextCursor: string | null;
  sharingToken: string | null;
}

// Quoting preserves a service such as "Heating, ventilation" when a different
// offering is added or removed. Doubled quotes represent one literal quote.
export function formatServiceCategories(services: string[]): string {
  return services.map(value => /[",]/.test(value) ? '"' + value.replaceAll('"', '""') + '"' : value).join(", ");
}

export const serviceFormatError = 'Check the quotation marks. Put quotes around any service name that contains a comma.';

export function parseServiceCategories(value: string, saved: string[]): string[] | null {
  if (value === formatServiceCategories(saved)) return saved;
  const services: string[] = [];
  const field = /\s*(?:"((?:[^"]|"")*)"\s*|([^",]*))(?:,|$)/y;
  while (field.lastIndex < value.length) {
    const match = field.exec(value);
    if (!match) return null;
    const name = (match[1]?.replaceAll('""', '"') ?? match[2]).trim();
    if (name) services.push(name);
  }
  return services;
}

// Never send saved private values back with an unrelated change. Only the
// explicit clear list removes a value. Omitted fields retain their ciphertext.
export function buildProfileEdit(profile: SavedProfile, form: ProfileForm) {
  if (!profile.editToken) throw new Error("Reload your profile before saving changes.");
  const patch: ProfilePatch = { editToken: profile.editToken };
  const contacts: ProfileContactKey[] = [];
  const removed: ProfileContactKey[] = [];
  const clear: NonNullable<ProfilePatch["clearFields"]> = [];
  const firstName = form.firstName.trim();
  if (firstName !== profile.firstName) patch.firstName = firstName;
  for (const field of optionalDetails) {
    const value = form[field].trim();
    if (value === (profile[field] ?? "")) continue;
    if (value) patch[field] = value;
    else clear.push(field);
  }
  if (profile.serviceCategories.length !== form.serviceCategories.length ||
      profile.serviceCategories.some((category, i) => category !== form.serviceCategories[i])) {
    patch.serviceCategories = [...form.serviceCategories];
  }
  for (const field of contactKeys) {
    const normalize = (value: string) => field === "email" ? value.trim().toLowerCase() : value.trim();
    const value = normalize(form[field]);
    if (value === normalize(profile.contact[field] ?? "")) continue;
    contacts.push(field);
    if (value) patch[field] = value;
    else {
      clear.push(field);
      removed.push(field);
    }
  }
  if (clear.length) patch.clearFields = clear;
  return { patch, contacts, removed };
}

export function profileEditCount(patch: ProfilePatch): number {
  return Object.keys(patch).filter(key => !["editToken", "sharingToken", "clearFields"].includes(key)).length
    + (patch.clearFields?.length ?? 0);
}
