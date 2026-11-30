import { readListPages } from "./list-pages";
import { needsPageRestart } from "./ui-errors";

export type PeopleMode = "members" | "workers";
export type RelationshipSection = "incoming" | "sent" | "accepted";
export const relationshipSections: ReadonlyArray<{ key: RelationshipSection; title: string }> = [
  { key: "incoming", title: "Requests to you" },
  { key: "sent", title: "Requests you sent" },
  { key: "accepted", title: "Connected people" }
];

export interface DirectoryMember {
  userId: string;
  displayName: string;
  locationLabel: string | null;
  serviceCategories: string[];
  action: "connect" | "requested" | "respond" | "connected";
  invitationId: string | null;
}

export interface PeopleQuery {
  q: string;
  area?: string;
  widerArea?: string;
}

export function peoplePath(section: PeopleMode | RelationshipSection, query: Partial<PeopleQuery> = {}, cursor?: string) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value?.trim()) params.set(key, value.trim());
  }
  if (cursor) params.set("cursor", cursor);
  const encoded = params.toString();
  return "/people/" + section + (encoded ? "?" + encoded : "");
}

interface PeoplePage<T> { items: T[]; nextCursor: string | null }

// One instance per actor, section and submitted search. A refresh supersedes an in-flight page.
export class PeoplePager<T> {
  private revision = 0;
  private pending?: AbortController;
  private refreshing = false;
  cancel() { this.revision++; this.pending?.abort(); this.pending = undefined; this.refreshing = false; }
  private listeners = new Set<() => void>();
  private state = { items: [] as T[], nextCursor: null as string | null, loading: false, loaded: false, error: null as Error | null };

  constructor(private read: (cursor?: string, signal?: AbortSignal) => Promise<PeoplePage<T>>, private key: (item: T) => string, public pages = 1) {}
  snapshot = () => this.state;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  private publish(state: typeof this.state) {
    this.state = state;
    this.listeners.forEach(listener => listener());
  }

  async load(more = false, depth = 1) {
    const before = this.state;
    if ((more && (before.loading || !before.nextCursor)) || (!more && this.refreshing)) return;
    this.cancel();
    const revision = this.revision;
    const controller = new AbortController();
    this.pending = controller;
    this.refreshing = !more;
    this.publish({ ...before, ...(more ? {} : { items: [], nextCursor: null, loaded: false }), loading: true, error: null });
    try {
      const page = more ? await this.read(before.nextCursor!, controller.signal)
        : await readListPages<T,PeoplePage<T>>(cursor => this.read(cursor, controller.signal), depth, this.key, controller.signal);
      if (revision !== this.revision) return;
      this.pages = more ? this.pages + 1 : ("pages" in page ? Number(page.pages) : 1);
      const merged = new Map((more ? before.items : []).map(item => [this.key(item), item]));
      page.items.forEach(item => merged.set(this.key(item), item));
      this.publish({ items: Array.from(merged.values()), nextCursor: page.nextCursor, loading: false, loaded: true, error: null });
    } catch (error) {
      if (revision !== this.revision) return;
      this.publish({ ...this.state, ...(needsPageRestart(error) ? { items: [], loaded: false, nextCursor: null } : {}),
        loading: false, error: error instanceof Error ? error : new Error("Couldn’t load people.") });
    } finally {
      if (revision === this.revision) { this.pending = undefined; this.refreshing = false; }
    }
  }
}
