export interface CommandStorage {
  fingerprint: (text: string) => Promise<string>;
  read: (name: string) => Promise<string | null>;
  write: (name: string, key: string) => Promise<void>;
  remove: (name: string) => Promise<void>;
}

interface Attempt {
  key: Promise<string>;
  storageName: Promise<string | undefined>;
  clearing?: Promise<void>;
}

// The journal contains only a digest and a key. A retry always goes through the
// API with the caller's current credentials, even when another request is pending.
export class MemberCommands {
  private attempts = new Map<string, Attempt>();
  private login = 0;
  private actor?: string;
  private storage?: CommandStorage;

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

  async send<T>(path: string, body: string, uuid: () => string | Promise<string>, send: (key: string) => Promise<T>): Promise<T> {
    // Binding the same actor after sign-out is still a different login. A
    // credential refresh for the current actor keeps its outstanding work.
    const login = this.login;
    const requireLogin = () => {
      if (this.login !== login) throw new Error("Your sign-in changed. Check your account before trying again.");
    };
    const intent = JSON.stringify([path, body]);
    const actor = this.actor;
    const storage = this.storage;
    let attempt = this.attempts.get(intent);
    if (!attempt) {
      const storageName = actor && storage
        ? storage.fingerprint(JSON.stringify([actor, path, body])).then(hash => "illamhelp.command." + hash)
        : Promise.resolve(undefined);
      const key = storageName.then(async name => {
        requireLogin();
        if (name && storage) {
          const saved = await storage.read(name);
          requireLogin();
          if (saved) return saved;
        }
        const nextKey = Math.floor(Date.now() / 1000) + "." + await uuid();
        requireLogin();
        if (name && storage) await storage.write(name, nextKey);
        return nextKey;
      });
      attempt = { storageName, key };
      this.attempts.set(intent, attempt);
    }
    const current = attempt;
    const forget = async () => {
      if (this.attempts.get(intent) !== current) return;
      current.clearing ??= (async () => {
        const name = await current.storageName;
        requireLogin();
        if (name && storage) await storage.remove(name);
        if (this.attempts.get(intent) === current) this.attempts.delete(intent);
      })();
      try { await current.clearing; } finally { current.clearing = undefined; }
    };
    let key: string;
    try {
      key = await current.key;
    } catch {
      requireLogin();
      if (this.attempts.get(intent) === current) this.attempts.delete(intent);
      throw new Error("Couldn’t save this action for retry. Check device storage and try again.");
    }
    requireLogin();
    try {
      const result = await send(key);
      await forget();
      requireLogin();
      return result;
    } catch (error) {
      requireLogin();
      const response = error as { status?: number; statusCode?: number } | null;
      const status = response?.status ?? response?.statusCode ?? 0;
      if (status >= 400 && status < 500 && ![401, 408, 429].includes(status)) await forget();
      throw error;
    }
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
