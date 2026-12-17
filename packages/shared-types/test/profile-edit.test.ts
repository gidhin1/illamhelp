import { expect, it } from "vitest";
import { buildProfileEdit, profileEditCount } from "../src/profile-edit";

const contact = { phone: "+910000001234", alternatePhone: null, fullAddress: "Private sample", email: "hello@example.test" };
const saved = { editToken: "profile-a", firstName: "Maya", lastName: null, city: "Pune", area: "Central", serviceCategories: ["plumbing"], contact };
const form = { ...saved, ...contact, alternatePhone: "", lastName: "" };

it("omits saved contacts and ignores casing and whitespace when editing an area", () => {
  const edit = buildProfileEdit(saved, { ...form, area: "  West ", email: " Hello@example.TEST " });
  expect(edit).toEqual({ patch: { editToken: "profile-a", area: "West" }, contacts: [], removed: [] });
  expect(profileEditCount(edit.patch)).toBe(1);
});

it("keeps replacement and removal separate and counts only changed fields", () => {
  const { patch, removed, contacts } = buildProfileEdit(saved, {
    ...form, city: " ", serviceCategories: [], email: "updated@example.test", phone: "", alternatePhone: "+910000005678"
  });
  expect(contacts).toEqual(["email", "phone", "alternatePhone"]);
  expect(removed).toEqual(["phone"]);
  expect(patch).toEqual({ editToken: "profile-a", clearFields: ["city", "phone"], email: "updated@example.test",
    alternatePhone: "+910000005678", serviceCategories: [] });
  expect(profileEditCount({ ...patch, sharingToken: "review" })).toBe(5);
});

it("does not invent changes for absent fields or allow editing another member", () => {
  expect(profileEditCount(buildProfileEdit(saved, form).patch)).toBe(0);
  expect(() => buildProfileEdit({ ...saved, editToken: null }, form)).toThrow(/reload/i);
});
