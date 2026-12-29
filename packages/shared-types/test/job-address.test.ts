import { expect, it, vi } from "vitest";
import { checkedAddressReceipt, jobAddressReview, memberCommands, type JobAddress, type JobDto } from "../src";

const address = "Flat 3, Example Street";
const job: JobDto = {
  id: "visit", seekerUserId: "owner", assignedProviderUserId: "worker", acceptedApplicationId: "application",
  locationText: address, title: "Tap repair", category: "plumber", status: "accepted", description: "Repair the tap",
  createdAt: "", updatedAt: "", locationLatitude: null, locationLongitude: null, seekerRating: null,
  visibility: "public", assignmentRevokeUntil: null, serverNow: null
};
const record = { id: "visit", applicationId: "application", shared: true, address, canShare: false, revision: "granted" };
const privateRecord = { ...record, shared: false, canShare: true, revision: "private" };

async function startGrant() {
  let finish!: (value: JobAddress) => void;
  let fail!: (error: Error) => void;
  const result = new Promise<JobAddress>((resolve, reject) => { finish = resolve; fail = reject; });
  const write = vi.fn(() => result);
  const original = jobAddressReview(job, "owner", { read: async () => privateRecord, write });
  await original.read();
  const pending = original.update();
  expect(write).toHaveBeenCalledExactlyOnceWith({ applicationId: "application", shared: true, revision: "private" });
  original.close();
  expect(original.snapshot()).toEqual({});
  return { original, pending, finish, fail };
}

it.each(["committed", "failed"])("TC-JOB-004-A waits for a hidden grant to settle (%s) before a remounted review reads", async outcome => {
  const { original, pending, finish, fail } = await startGrant();
  const read = vi.fn(async () => outcome === "committed" ? record : privateRecord);
  const reopened = jobAddressReview({ ...job }, "owner", { read, write: vi.fn() });
  const fresh = reopened.read();
  await Promise.resolve();
  expect(read).not.toHaveBeenCalled();
  expect(reopened.snapshot()).toEqual({ busy: true });
  if (outcome === "committed") finish({ ...record, canShare: true });
  else fail(new Error("private failure"));
  await Promise.all([pending, fresh]);
  expect(read).toHaveBeenCalledOnce();
  expect(reopened.snapshot().record).toEqual(outcome === "committed" ? record : privateRecord);
  expect(original.snapshot()).toEqual({});
});

it("TC-JOB-004-A cancels an explicit read queued behind a hidden write when the reopened view closes", async () => {
  const { original, pending, finish } = await startGrant();
  const read = vi.fn(async () => record);
  const reopened = jobAddressReview(job, "owner", { read, write: vi.fn() });
  const queued = reopened.read();
  reopened.close();
  finish(record);
  await Promise.all([pending, queued]);
  expect(read).not.toHaveBeenCalled();
  expect(reopened.snapshot()).toEqual({});
  expect(original.snapshot()).toEqual({});
  await reopened.read();
  expect(read).toHaveBeenCalledOnce();
});

it("TC-JOB-004-A never holds other assignments or a new login behind a previous login’s grant", async () => {
  const { pending, finish } = await startGrant();
  const stale = vi.fn(async () => record);
  const old = jobAddressReview(job, "owner", { read: stale, write: vi.fn() });
  const queued = old.read();
  const next = jobAddressReview({ ...job, acceptedApplicationId: "next" }, "owner", {
    read: async () => ({ ...privateRecord, applicationId: "next" }), write: vi.fn()
  });
  await next.read();
  expect(next.snapshot().record?.applicationId).toBe("next");
  memberCommands.clear();
  const current = jobAddressReview(job, "owner", { read: async () => privateRecord, write: vi.fn() });
  await current.read();
  expect(current.snapshot().record).toEqual(privateRecord);
  finish(record);
  await Promise.all([pending, queued]);
  expect(stale).not.toHaveBeenCalled();
  expect(old.snapshot()).toEqual({});
  expect(current.snapshot().record).toEqual(privateRecord);
});

it("TC-JOB-004-A requires both an active assignment and party membership", async () => {
  const transport = { read: vi.fn(), write: vi.fn() };
  for (const [viewer, override] of [
    ["third", {}], ["worker", { bookingPaused: true }], ["owner", { status: "posted" }],
    ["owner", { acceptedApplicationId: null }], ["owner", { assignedProviderUserId: null }],
    ["worker", { status: "completed" }], ["owner", { status: "cancelled" }]
  ] as const) {
    const review = jobAddressReview({ ...job, ...override }, viewer, transport);
    expect(review.available).toBe(false);
    await review.read();
    await review.update();
  }
  expect(transport.read).not.toHaveBeenCalled();
  expect(transport.write).not.toHaveBeenCalled();
});

it("TC-JOB-004-A withholds denied, malformed and misdirected worker responses and prohibits worker writes", async () => {
  const write = vi.fn();
  for (const override of [
    { id: "other" }, { applicationId: "prior" }, { shared: false }, { revision: "" },
    { canShare: true }, { address: " " }, { shared: false, address: null }
  ]) {
    const review = jobAddressReview(job, "worker", { read: async () => ({ ...record, ...override }), write });
    await review.read();
    expect(review.snapshot().record?.address).toBeFalsy();
    await review.update();
  }
  expect(write).not.toHaveBeenCalled();
});

it("TC-JOB-004-A serializes decisions and discards a late result after hiding the address", async () => {
  let finish!: (result: JobAddress) => void;
  const write = vi.fn(() => new Promise<JobAddress>(resolve => { finish = resolve; }));
  const review = jobAddressReview({ ...job, bookingPaused: true }, "owner", { read: async () => record, write });
  await review.update();
  expect(write).not.toHaveBeenCalled();
  await review.read();
  const pending = review.update();
  await review.update();
  expect(write).toHaveBeenCalledExactlyOnceWith({ applicationId: "application", revision: "granted", shared: false });
  review.close();
  finish({ ...record, shared: false, revision: "stopped" });
  await pending;
  expect(review.snapshot()).toEqual({});
});

it("TC-JOB-004-A rejects misdirected, stale or unconfirmed permission receipts", () => {
  const choice = { applicationId: "application", revision: "requested", shared: true };
  expect(checkedAddressReceipt("visit", choice, record)).toBe(record);
  for (const override of [
    { id: "other" }, { applicationId: "older" }, { shared: false }, { revision: "" }, { revision: "requested" }
  ]) expect(() => checkedAddressReceipt("visit", choice, { ...record, ...override })).toThrow();
});

it.each([401, 403, 404, 409, 503])("TC-JOB-004-A removes sensitive data on %i without echoing server text", async status => {
  const review = jobAddressReview(job, "owner", {
    read: async () => record,
    write: async () => { throw Object.assign(new Error("private detail"), { status }); }
  });
  await review.read();
  expect(await review.update()).toBe(status === 401 ? "expired" : status === 503 ? undefined : "changed");
  expect(review.snapshot()).toEqual({ failed: true });
});
