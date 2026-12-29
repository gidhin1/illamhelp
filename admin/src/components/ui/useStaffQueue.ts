"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createStaffQueue, type QueueLoader, type QueueResult } from "@/lib/staff-queue";

// RequireAdminSession remounts the workspace on login, operator or duty changes.
// Rotation alone must leave the queue, player and remaining preview lifetime intact.
export function useStaffReadToken(accessToken: string | null) {
  const current = useRef(accessToken);
  useEffect(() => { current.current = accessToken; }, [accessToken]);
  return useCallback(() => {
    if (!current.current) throw new Error("Missing staff session");
    return current.current;
  }, []);
}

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
