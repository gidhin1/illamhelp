package com.illamhelp.api.common;

import java.time.Instant;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/** Isolate the page contract in the default build. Database-backed tests use real Redis. */
public class TestRankedWindows extends RankedWindows {
  final Map<UUID,List<UUID>> orders = new HashMap<>();

  public TestRankedWindows(ScopedListCursor cursors) { super(cursors, null); }

  @Override void save(UUID id, List<UUID> order, Instant expiry) { orders.put(id, order); }
  @Override List<UUID> load(UUID id) {
    if (!orders.containsKey(id)) throw ScopedListCursor.invalid();
    return orders.get(id);
  }
}
