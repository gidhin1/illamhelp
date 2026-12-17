import { expect, it, vi } from "vitest";
import { buildProfileEdit } from "@illamhelp/shared-types";
import { ApiRequestError, getProfileSharingImpact } from "./api";
import { prepareProfileEdit, profileEditRecovery } from "./profile-edit";

vi.mock("./api", () => ({
  getProfileSharingImpact: vi.fn(),
  ApiRequestError: class extends Error {
    constructor(message: string, readonly status: number, readonly code: string) { super(message); }
  }
}));

const fetchImpact = vi.mocked(getProfileSharingImpact);
const details = { firstName: "Test", lastName: "", city: "Pune", area: "", serviceCategories: ["plumber"] };
const contact = { email: "member@example.test", phone: "+919800000011", alternatePhone: "", fullAddress: "" };
const saved = { ...details, editToken: "saved", contact };
const change = (fields: Partial<typeof details & typeof contact>) =>
  buildProfileEdit(saved, { ...details, ...contact, ...fields });

it("requires a fresh profile for an uncertain write, but allows a failed read to retry", () => {
  for (const error of [new Error("Connection lost"), new ApiRequestError("Timeout", 408), new ApiRequestError("Unavailable", 503)]) {
    expect(profileEditRecovery(error, "save")).toBe("uncertain");
    expect(profileEditRecovery(error, "preview")).toBe("retry");
    expect(profileEditRecovery(error, "reload")).toBe("retry");
  }
  expect(profileEditRecovery(new ApiRequestError("Invalid", 400), "save")).toBe("retry");
  expect(profileEditRecovery(new ApiRequestError("Unauthorized", 401), "save")).toBe("sign-out");
});

it("restarts expired reviews and requires a reload for a stale draft", () => {
  const expired = new ApiRequestError("Expired", 400, "PAGE_RESTART_REQUIRED");
  const review = new ApiRequestError("Changed", 409, "SHARING_REVIEW_REQUIRED");
  const stale = new ApiRequestError("Changed", 409, "PROFILE_CHANGED");
  expect(profileEditRecovery(expired, "preview")).toBe("review");
  expect(profileEditRecovery(review, "save")).toBe("review");
  expect(profileEditRecovery(stale, "save")).toBe("stale");
});

it("saves city without looking up contacts or sending back private values", async () => {
  await expect(prepareProfileEdit(change({ city: "Kochi" }), null, "auth")).resolves.toEqual({
    patch: { editToken: "saved", city: "Kochi" }
  });
  expect(fetchImpact).not.toHaveBeenCalled();
});

it("saves an unshared replacement directly but confirms removal even without an affected person", async () => {
  const page = { items: [], editToken: "saved", sharingToken: "reviewed", nextCursor: null };
  fetchImpact.mockResolvedValueOnce(page).mockResolvedValueOnce(page);
  await expect(prepareProfileEdit(change({ phone: "+919800000012" }), null, "auth")).resolves.toEqual({
    patch: { editToken: "saved", sharingToken: "reviewed", phone: "+919800000012" }
  });
  const edit = change({ phone: "" });
  const result = await prepareProfileEdit(edit, null, "auth");
  if (!("review" in result)) throw new Error("Missing removal confirmation");
  expect(result.review.edit.removed).toEqual(["phone"]);
  await expect(prepareProfileEdit(edit, result.review, "auth")).resolves.toEqual({
    patch: { editToken: "saved", sharingToken: "reviewed", clearFields: ["phone"] }
  });
});

it("replaces each sharing page and requires explicit confirmation after the final person", async () => {
  fetchImpact.mockClear()
    .mockResolvedValueOnce({ items: [{ userId: "first", fields: ["phone"] }], editToken: "saved",
      sharingToken: null, nextCursor: "page2" })
    .mockResolvedValueOnce({ items: [{ userId: "second", fields: ["email"] }], editToken: "saved",
      sharingToken: "reviewed", nextCursor: null });
  const edit = change({ phone: "", email: "new@example.test", city: "Mumbai" });
  const first = await prepareProfileEdit(edit, null, "auth");
  if (!("review" in first)) throw new Error("Missing first review");
  const last = await prepareProfileEdit(edit, first.review, "auth");
  if (!("review" in last)) throw new Error("Missing final review");
  expect(last.review.number).toBe(2);
  expect(last.review.page?.items).toEqual([{ userId: "second", fields: ["email"] }]);
  expect(fetchImpact).toHaveBeenLastCalledWith(["email", "phone"], "auth", "page2");
  await expect(prepareProfileEdit(edit, last.review, "auth")).resolves.toEqual({
    patch: { editToken: "saved", sharingToken: "reviewed", email: "new@example.test", clearFields: ["phone"], city: "Mumbai" }
  });
  expect(fetchImpact).toHaveBeenCalledTimes(2);
});

it("does not prepare a write after an intervening edit or an incomplete sharing check", async () => {
  const edit = change({ phone: "" });
  fetchImpact.mockResolvedValueOnce({ editToken: "new", sharingToken: "other", items: [], nextCursor: null })
    .mockResolvedValueOnce({ editToken: "saved", sharingToken: null, items: [], nextCursor: null });
  await expect(prepareProfileEdit(edit, null, "auth")).rejects.toMatchObject({ status: 409, code: "PROFILE_CHANGED" });
  await expect(prepareProfileEdit(edit, null, "auth")).rejects.toThrow("Couldn’t check sharing");
});
