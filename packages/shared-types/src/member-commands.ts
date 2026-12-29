export interface CommandStorage {
  fingerprint: (text: string) => Promise<string>;
  read: (name: string) => Promise<string | null>;
  write: (name: string, key: string) => Promise<void>;
  remove: (name: string) => Promise<void>;
}

interface Attempt {
  key: Promise<{ value: string; restored: boolean }>;
  storageName: Promise<string | undefined>;
  dispatches: number;
  clearing?: Promise<void>;
}

// The journal contains only a digest and a key. A retry always goes through the
// API with the caller's current credentials, even when another request is pending.
export class MemberCommands {
  private attempts = new Map<string, Attempt>();
  private login = 0;
  private actor?: string;
  private storage?: CommandStorage;

  get loginGeneration(): number {
    return this.login;
  }

  bind(actor: string, storage: CommandStorage) {
    if (actor !== this.actor) this.clear();
    this.actor = actor;
    this.storage = storage;
  }

  clear() {
    ++this.login;
    this.attempts.clear();
    this.actor = undefined;
    this.storage = undefined;
  }

  // Capture before any asynchronous setup, including loading feature resources.
  // Signing in again as the same actor still starts a new login.
  captureLogin(): () => void {
    const login = this.login;
    return () => {
      if (this.login !== login) throw new Error("Your sign-in changed. Check your account before trying again.");
    };
  }

  async send<T>(path: string, body: string, uuid: () => string | Promise<string>, send: (key: string) => Promise<T>): Promise<T> {
    const requireLogin = this.captureLogin();
    const intent = JSON.stringify([path, body]);
    const actor = this.actor;
    const storage = this.storage;
    let attempt = this.attempts.get(intent);
    if (attempt?.clearing) {
      // Do not dispatch against a journal entry being removed by a prior reply.
      throw new Error("This action is finishing. Refresh to check its status.");
    }
    if (!attempt) {
      const storageName = actor && storage
        ? storage.fingerprint(JSON.stringify([actor, path, body])).then(hash => "illamhelp.command." + hash)
        : Promise.resolve(undefined);
      const key = storageName.then(async name => {
        requireLogin();
        if (name && storage) {
          const saved = await storage.read(name);
          requireLogin();
          if (saved) return { value: saved, restored: true };
        }
        const nextKey = Math.floor(Date.now() / 1000) + "." + await uuid();
        requireLogin();
        if (name && storage) await storage.write(name, nextKey);
        return { value: nextKey, restored: false };
      });
      attempt = { storageName, key, dispatches: 0 };
      this.attempts.set(intent, attempt);
    }
    const current = attempt;
    // Count a competing submission before yielding, even on a resolved key.
    // An earlier denial may already be queued to run on the next microtask.
    current.dispatches++;
    const forget = async () => {
      if (this.attempts.get(intent) !== current) return;
      current.clearing ??= (async () => {
        const name = await current.storageName;
        requireLogin();
        if (name && storage) {
          try {
            await storage.remove(name);
          } catch {
            requireLogin();
            throw new Error("Couldn’t clear the saved action. Refresh to check its status.");
          }
        }
        if (this.attempts.get(intent) === current) this.attempts.delete(intent);
      })();
      try { await current.clearing; } finally { current.clearing = undefined; }
    };
    let key: Awaited<Attempt["key"]>;
    try {
      key = await current.key;
    } catch {
      requireLogin();
      if (this.attempts.get(intent) === current) this.attempts.delete(intent);
      throw new Error("Couldn’t save this action for retry. Check device storage and try again.");
    }
    requireLogin();
    if (current.clearing || this.attempts.get(intent) !== current) {
      throw new Error("This action is finishing. Refresh to check its status.");
    }
    let result: T;
    try {
      result = await send(key.value);
    } catch (error) {
      requireLogin();
      const response = error as { status?: number; statusCode?: number } | null;
      const status = response?.status ?? response?.statusCode ?? 0;
      // A denied replay says nothing about an earlier or concurrent commit.
      // A first, isolated rejection can still retire its unused key.
      const accessLost = (status === 403 || status === 404) && (key.restored || current.dispatches > 1);
      if (!accessLost && status >= 400 && status < 500 && ![401, 408, 429].includes(status)) await forget();
      requireLogin();
      throw error;
    }
    await forget();
    requireLogin();
    return result;
  }
}

export const memberCommands = new MemberCommands();

export const browserCommandStorage: CommandStorage = {
  async fingerprint(text) {
    const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
    return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, "0")).join("");
  },
  async read(name) { return sessionStorage.getItem(name); },
  async write(name, key) { sessionStorage.setItem(name, key); },
  async remove(name) { sessionStorage.removeItem(name); }
};
