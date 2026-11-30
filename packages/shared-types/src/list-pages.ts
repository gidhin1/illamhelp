// Rebuild only the pages the member had opened. Each continuation comes from the current response.
export async function readListPages<T, P extends { items: T[]; nextCursor: string | null }>(
  read: (cursor?: string) => Promise<P>, count: number, key: (item: T) => string, signal: AbortSignal
) {
  let page = await read();
  const items = new Map(page.items.map(item => [key(item), item]));
  let pages = 1;
  while (pages < count && page.nextCursor && !signal.aborted) {
    page = await read(page.nextCursor);
    for (const item of page.items) items.set(key(item), item);
    pages++;
  }
  return { ...page, items: Array.from(items.values()), pages };
}
