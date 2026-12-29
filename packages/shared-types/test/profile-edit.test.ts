import { expect, it } from "vitest";
import { buildProfileEdit, formatServiceCategories, parseServiceCategories, profileEditCount } from "../src/profile-edit";

const contact = { phone: "+910000001234", alternatePhone: null, fullAddress: "Private sample", email: "hello@example.test" };
const saved = { editToken: "profile-a", firstName: "Maya", lastName: null, city: "Pune", area: "Central", serviceCategories: ["plumbing"], contact };
const form = { ...saved, ...contact, alternatePhone: "", lastName: "" };

it("TC-PRF-008-A lists only selected services and explicitly clears the last offering", () => {
  const edit = (services: string[], text: string) => buildProfileEdit(
    { ...saved, serviceCategories: services },
    { ...form, serviceCategories: parseServiceCategories(text, services)! }
  ).patch;
  expect(edit([], "")).toEqual({ editToken: "profile-a" });
  expect(edit([], " , cooking, , ")).toEqual({ editToken: "profile-a", serviceCategories: ["cooking"] });
  expect(edit(["cooking", "cleaning"], "cleaning")).toEqual({ editToken: "profile-a", serviceCategories: ["cleaning"] });
  expect(edit(["cleaning"], "")).toEqual({ editToken: "profile-a", serviceCategories: [] });
});

it("TC-PRF-008-A leaves saved service names containing commas intact on an unrelated edit", () => {
  const services = ["Painting, interior", "Cooking"];
  const edit = buildProfileEdit({ ...saved, serviceCategories: services }, {
    ...form, city: "Kochi", serviceCategories: parseServiceCategories(formatServiceCategories(services), services)!
  });
  expect(edit.patch).toEqual({ editToken: "profile-a", city: "Kochi" });
});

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

it("TC-PRF-008-A adding or removing other offerings keeps quoted names intact", () => {
  const original = ["plumbing", "Heating, ventilation", 'Door "A"'];
  const labels = formatServiceCategories(original);
  expect(labels).toBe('plumbing, "Heating, ventilation", "Door ""A"""');
  expect(parseServiceCategories(labels.slice(10), original)).toEqual(original.slice(1));
  expect(parseServiceCategories(labels + ", cooking", original)).toEqual([...original, "cooking"]);
  expect(parseServiceCategories('"Heating, ventilation"', original)).toEqual(["Heating, ventilation"]);
  expect(parseServiceCategories('"Heating, ventilation', original)).toBeNull();
  expect(parseServiceCategories('"Heating" ventilation', original)).toBeNull();
});

it("TC-PRF-008-A trims separators and distinguishes escaped quotes from incomplete fields", () => {
  expect(parseServiceCategories('\u2003"Heating, ventilation"\u00a0, "",\t, """" ,', []))
    .toEqual(["Heating, ventilation", '"']);
  expect(parseServiceCategories('Cooking, """', [])).toBeNull();
  expect(parseServiceCategories('Cooking, Door "A"', [])).toBeNull();
  expect(parseServiceCategories('Cooking, "Door" x', [])).toBeNull();
});

it("TC-PRF-008-A rejects long malformed fields without returning a partial list", () => {
  expect(parseServiceCategories("Cooking," + " ".repeat(100_000) + 'Door"', [])).toBeNull();
  expect(parseServiceCategories('Cooking, "' + '""!'.repeat(25_000), [])).toBeNull();
});
