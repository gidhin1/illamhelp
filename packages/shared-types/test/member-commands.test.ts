import { describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { MemberCommands, type CommandStorage } from "../src/member-commands";
import { checkedJobPost, jobPostConfirmation } from "../src/booking-ui";
import { formatUiError } from "../src/ui-errors";

describe("member command retries", () => {
  it.each(["read", "write", "send"])("TC-SES-007-A invalidates an old command during %s even if the same member signs back in", async stage => {
    const commands = new MemberCommands();
    let release!: () => void;
    let started!: () => void;
    const paused = new Promise<void>(resolve => { started = resolve; });
    const wait = new Promise<void>(resolve => { release = resolve; });
    const pause = async (at: string) => {
      if (stage === at) { started(); await wait; }
    };
    const storage = {
      fingerprint: async () => "digest",
      read: async () => { await pause("read"); return null; },
      write: vi.fn(() => pause("write")), remove: vi.fn(async () => {})
    };
    commands.bind("first", storage);
    const send = vi.fn(() => pause("send"));
    const pending = commands.send("/jobs", "draft", () => "intent", send);
    await paused;
    commands.clear();
    commands.bind("first", storage);
    release();
    await expect(pending).rejects.toThrow("sign-in changed");
    expect(send).toHaveBeenCalledTimes(stage === "send" ? 1 : 0);
    expect(storage.write).toHaveBeenCalledTimes(stage === "read" ? 0 : 1);
    expect(storage.remove).not.toHaveBeenCalled();
  });

  it("keeps the key through a lost reply and starts a new intent after success", async () => {
    const commands = new MemberCommands();
    const uuid = vi.fn().mockReturnValueOnce("first").mockReturnValueOnce("second");
    const send = vi.fn<(key: string) => Promise<string>>()
      .mockRejectedValueOnce(new Error("connection lost"))
      .mockRejectedValueOnce({ status: 503 })
      .mockResolvedValue("created");
    const submit = () => commands.send("/jobs", "same draft", uuid, send);
    await expect(submit()).rejects.toThrow();
    await expect(submit()).rejects.toMatchObject({ status: 503 });
    await submit();
    await submit();
    const keys = send.mock.calls.map(([key]) => key);
    expect(new Set(keys.slice(0, 3)).size).toBe(1);
    expect(keys[3]).not.toBe(keys[0]);
  });

  it("separates edited payloads, definitive conflicts, and signed-out sessions", async () => {
    const commands = new MemberCommands();
    let counter = 0;
    const uuid = () => String(++counter);
    const keys: string[] = [];
    async function attempt(body: string, error: unknown) {
      await expect(commands.send("/jobs", body, uuid, async key => { keys.push(key); throw error; })).rejects.toBe(error);
    }
    await attempt("original", new Error());
    await attempt("edited", { statusCode: 409 });
    await attempt("edited", new Error());
    commands.clear();
    await attempt("original", new Error());
    expect(new Set(keys).size).toBe(4);
  });

  it("resumes an interrupted command after restart only for its authenticated member", async () => {
    const journal = new Map<string, string>();
    const storage: CommandStorage = {
      fingerprint: async text => createHash("sha256").update(text).digest("hex"),
      read: async name => journal.get(name) ?? null,
      write: async (name, key) => { journal.set(name, key); },
      remove: async name => { journal.delete(name); }
    };
    const uuid = vi.fn().mockReturnValueOnce("original").mockReturnValueOnce("different");
    const offline = vi.fn(async (_key: string) => { throw new Error("lost response"); });
    const draft = "Private street address";
    const first = new MemberCommands();
    first.bind("owner", storage);
    await Promise.allSettled([first.send("/jobs", draft, uuid, offline), first.send("/jobs", draft, uuid, offline)]);
    expect(uuid).toHaveBeenCalledTimes(1);
    const original = offline.mock.calls[0][0];
    expect(offline.mock.calls[1][0]).toBe(original);
    expect([...journal.keys()]).toEqual([expect.stringMatching(/^illamhelp\.command\.[a-f0-9]{64}$/)]);
    first.clear();
    const restarted = new MemberCommands();
    const reply = vi.fn(async (key: string) => key);
    restarted.bind("another member", storage);
    expect(await restarted.send("/jobs", draft, uuid, reply)).not.toBe(original);
    restarted.bind("owner", storage);
    expect(await restarted.send("/jobs", draft, uuid, reply)).toBe(original);
    expect(uuid).toHaveBeenCalledTimes(2);
    expect(journal.size).toBe(0);
  });

  it("does not dispatch a mutation until its key has been saved", async () => {
    const commands = new MemberCommands();
    const write = vi.fn().mockRejectedValueOnce(new Error("storage full")).mockResolvedValue(undefined);
    commands.bind("owner", {
      fingerprint: async () => "digest", read: async () => null, write, remove: async () => {}
    });
    const send = vi.fn().mockResolvedValue("posted");
    await expect(commands.send("/jobs", "draft", () => "uuid", send)).rejects.toThrow("storage");
    expect(send).not.toHaveBeenCalled();
    await expect(commands.send("/jobs", "draft", () => "retry", send)).resolves.toBe("posted");
  });

  it.each([403, 404])("TC-REL-004-A retains a persisted key when a restarted client gets %i", async status => {
    const remove = vi.fn(async () => {});
    const write = vi.fn(async () => {});
    const commands = new MemberCommands();
    commands.bind("owner", { fingerprint: async () => "hash", read: async () => "original", write, remove });
    const send = vi.fn().mockRejectedValueOnce({ status }).mockResolvedValue("authorized");
    const post = () => commands.send("/jobs", "draft", () => "unexpected", send);
    await expect(post()).rejects.toEqual({ status });
    expect(remove).not.toHaveBeenCalled();
    await expect(post()).resolves.toBe("authorized");
    expect(send.mock.calls).toEqual([["original"], ["original"]]);
    expect(write).not.toHaveBeenCalled();
    expect(remove).toHaveBeenCalledTimes(1);
  });

  it("TC-REL-004-A a concurrent refusal cannot retire a still pending command", async () => {
    const commands = new MemberCommands();
    const uuid = vi.fn(() => "intent");
    let lose!: () => void;
    const lost = new Promise<never>((_, reject) => { lose = () => reject(new Error("lost")); });
    const dispatch = vi.fn().mockReturnValueOnce(lost).mockRejectedValueOnce({ statusCode: 403 })
      .mockResolvedValueOnce("receipt");
    const submit = () => commands.send("/safety/reports", "report", uuid, dispatch);
    const first = submit();
    await expect(submit()).rejects.toEqual({ statusCode: 403 });
    lose();
    await expect(first).rejects.toThrow("lost");
    await expect(submit()).resolves.toBe("receipt");
    expect(uuid).toHaveBeenCalledTimes(1);
    expect(new Set(dispatch.mock.calls.map(([key]) => key)).size).toBe(1);
  });

  it.each([403, 404])("TC-REL-004-A keeps the key when a retry starts in the same turn as a %i", async statusCode => {
    const commands = new MemberCommands();
    let deny!: (error: unknown) => void;
    let started!: () => void;
    const ready = new Promise<void>(resolve => { started = resolve; });
    const first = new Promise<never>((_, reject) => { deny = reject; });
    const uuid = vi.fn().mockReturnValueOnce("first").mockReturnValueOnce("second");
    const send = vi.fn().mockImplementationOnce(() => { started(); return first; })
      .mockRejectedValueOnce(new Error("lost")).mockResolvedValueOnce("posted");
    const post = () => commands.send("/jobs", "same", uuid, send);
    const original = post();
    await ready;
    deny({ statusCode });
    const retry = post();
    await Promise.all([
      expect(original).rejects.toEqual({ statusCode }),
      expect(retry).rejects.toThrow("lost")
    ]);
    await expect(post()).resolves.toBe("posted");
    expect(uuid).toHaveBeenCalledTimes(1);
    expect(send.mock.calls).toEqual(Array(3).fill(send.mock.calls[0]));
  });

  it("TC-REL-003-P02 blocks another dispatch during cleanup and hides storage errors", async () => {
    const commands = new MemberCommands();
    let fail!: () => void;
    let cleaning!: () => void;
    const started = new Promise<void>(resolve => { cleaning = resolve; });
    const pending = new Promise<void>((_, reject) => { fail = () => reject(new Error("sensitive path")); });
    const remove = vi.fn().mockImplementationOnce(() => { cleaning(); return pending; }).mockResolvedValue(undefined);
    commands.bind("owner", { fingerprint: async () => "hash", read: async () => null, write: async () => {}, remove });
    const send = vi.fn().mockResolvedValue("posted");
    const post = () => commands.send("/jobs", "draft", () => "intent", send);
    const original = post();
    await started;
    await expect(post()).rejects.toThrow("finishing");
    expect(send).toHaveBeenCalledTimes(1);
    fail();
    await expect(original).rejects.toThrow("Couldn’t clear the saved action");
    await expect(post()).resolves.toBe("posted");
    expect(send.mock.calls[0]).toEqual(send.mock.calls[1]);
    expect(remove).toHaveBeenCalledTimes(2);
  });

  it("TC-REL-004-A confirms the original job even if its booking status changed", () => {
    const draft = { title: "Fix the tap", category: "Plumbing", description: "Repair leak",
      locationText: "Pune", visibility: "connections_only" as const };
    const job = { ...draft, id: "73f45ed9-7021-493e-8c49-7e6fb90e9a55", status: "closed" as const,
      createdAt: "2026-12-22T10:00:00Z", updatedAt: "2026-12-22T11:00:00Z", seekerUserId: "owner",
      locationLatitude: null, locationLongitude: null, seekerRating: null, assignedProviderUserId: null,
      acceptedApplicationId: null, assignmentRevokeUntil: null, serverNow: null };
    expect(checkedJobPost(job, draft)).toBe(job);
    expect(jobPostConfirmation(job.status)).toEqual({ message: "Booking closed", action: "View job" });
    expect(jobPostConfirmation("posted")).toEqual({ message: "Job posted.", action: "Review applicants" });
    for (const change of [{ id: "unsafe/path" }, { visibility: "public" }, { status: "toString" },
      { description: "sensitive" }, { locationText: "Delhi" }, { title: "Another job" }, { category: "Other" }]) {
      const check = () => checkedJobPost({ ...job, ...change } as typeof job, draft);
      expect(check).toThrow("Check your posted jobs");
      try { check(); } catch (error) {
        expect(formatUiError(error, "fallback")).toBe("Couldn’t confirm the job post. Check your posted jobs before trying again.");
      }
    }
  });
});
