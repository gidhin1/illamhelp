import { staffTools } from "@illamhelp/shared-types/messages/staffTools";
import { formatUiError, type CursorPageResponse } from "./api";
import { appendRows, mustClearRows } from "./review";

export type QueueLoader<T> = (cursor?: string) => Promise<CursorPageResponse<T>>;
export type QueueResult<T> = {
  page?: CursorPageResponse<T>;
  error?: string;
  loadingMore?: boolean;
};

// Each queue owns its debounce and sequence. A changed filter must invalidate
// the current response immediately, before the next debounced request starts.
export function createStaffQueue<T>(rowKey: (item: T) => string) {
  let generation = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function cancel() {
    generation++;
    clearTimeout(timer);
  }

  function request(
    load: QueueLoader<T>,
    receive: (result: QueueResult<T>) => void,
    search: string,
    previous?: CursorPageResponse<T>
  ) {
    cancel();
    const id = generation;
    if (previous) receive({ page: previous, loadingMore: true });
    timer = setTimeout(async () => {
      try {
        const next = await load(previous?.nextCursor ?? undefined);
        if (id !== generation) return;
        const items = appendRows(previous?.items ?? [], next.items, rowKey);
        receive({ page: { ...next, items } });
      } catch (err) {
        if (id !== generation) return;
        receive({
          page: mustClearRows(err) ? undefined : previous,
          error: formatUiError(err, staffTools.queueFailed)
        });
      }
    }, search && !previous ? 250 : 0);
  }

  return { request, cancel };
}
