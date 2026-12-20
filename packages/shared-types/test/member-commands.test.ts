import { describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { MemberCommands, type CommandStorage } from "../src/member-commands";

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
});
