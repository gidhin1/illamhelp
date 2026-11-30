import type { JobFilters, PeopleMode, PeopleQuery } from "@illamhelp/shared-types";

type ListState = { kind: "jobs"; filters: JobFilters; draft: Required<Pick<JobFilters,"q"|"category"|"area">>; pages: number }
  | { kind: "people"; mode: PeopleMode; search?: PeopleQuery; depths: Record<string, number> };

interface Bookmark {
  entry: string;
  actor: string;
  path: string;
  destination: string;
  anchor: string;
  offset: number;
  scroll: number;
  state: ListState;
}
// One in-memory return per tab. Browser history contains only the opaque entry key.
let bookmark: Bookmark | undefined;
export function clearListReturn() { bookmark = undefined; }

export function leaveListJourney(path: string) {
  if (bookmark && path !== bookmark.path && path !== bookmark.destination) clearListReturn();
}

export function rememberList(actor: string, destination: string, anchor: string, state: ListState) {
  const entry = crypto.randomUUID();
  bookmark = { entry, actor, path: location.pathname, destination, anchor, state,
    offset: document.getElementById(anchor)?.getBoundingClientRect().top ?? 0, scroll: window.scrollY };
  history.replaceState({ ...history.state, illamhelpList: entry }, "");
}

export function returningList(actor?: string) {
  if (typeof window !== "undefined" && bookmark?.actor === actor && bookmark?.path === location.pathname
      && bookmark?.entry === history.state?.illamhelpList) return bookmark;
}

export function backToList(actor?: string) {
  if (bookmark && bookmark.actor === actor && bookmark.destination === location.pathname) {
    history.back();
    return true;
  }
  return false;
}

export function restoreListPosition(mark: Bookmark) {
  if (returningList(mark.actor) !== mark) return;
  const anchor = document.getElementById(mark.anchor);
  window.scrollTo({ top: anchor ? window.scrollY + anchor.getBoundingClientRect().top - mark.offset : mark.scroll, behavior: "instant" });
}
