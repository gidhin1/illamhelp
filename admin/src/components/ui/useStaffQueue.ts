"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { createStaffQueue, type QueueLoader, type QueueResult } from "@/lib/staff-queue";

export function useStaffQueue<T>(load: QueueLoader<T>, search: string, rowKey: (item: T) => string) {
  const queue = useMemo(() => createStaffQueue(rowKey), [rowKey]);
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState<QueueResult<T> & { load: QueueLoader<T>; revision: number }>();
  const current = result?.load === load && result.revision === revision ? result : undefined;
  const page = current?.page;

  const receive = useCallback((value: QueueResult<T>) => setResult({ load, revision, ...value }), [load, revision]);
  useEffect(() => {
    queue.request(load, receive, search);
    return queue.cancel;
  }, [queue, load, receive, search]);

  return {
    items: page?.items ?? [],
    total: page?.total,
    nextCursor: page?.nextCursor,
    loading: !current,
    loadingMore: Boolean(current?.loadingMore),
    error: current?.error,
    loadMore() {
      if (!current?.loadingMore && page?.nextCursor) queue.request(load, receive, search, page);
    },
    refresh() {
      queue.cancel();
      setRevision((value) => value + 1);
    }
  };
}
