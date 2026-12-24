import { sortAgenda, type AgendaItem } from "./timeline";
import { instantToLocal } from "./zoned";

/**
 * Print agendas (agenda batch 2): one event's agenda, or every event's scheduled items merged in
 * time order for the master agenda. Pure: no formatting, no data access.
 */

export type AgendaDay<T> = {
  /** The local calendar date (YYYY-MM-DD) in each item's own zone. */
  key: string;
  items: T[];
};

/**
 * Groups items by the local date they start on, in each item's own zone. Days run in date order and
 * items within a day in chronological order (`sortAgenda`). Grouping by key rather than by run
 * keeps one section per date even when events in different zones interleave.
 */
export function groupAgendaByDay<T extends AgendaItem>(items: readonly T[]): AgendaDay<T>[] {
  const byKey = new Map<string, T[]>();
  for (const item of sortAgenda(items)) {
    const key = instantToLocal(new Date(item.startsAt), item.timezone).date;
    const day = byKey.get(key);
    if (day) day.push(item);
    else byKey.set(key, [item]);
  }
  return [...byKey.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, dayItems]) => ({ key, items: dayItems }));
}

export type MasterEvent = { id: string; name: string };

export type MasterItem<T> = T & { eventName: string };

export type MasterAgenda<T> = {
  days: AgendaDay<MasterItem<T>>[];
  /** Distinct zones among the listed items, in order of first appearance. */
  zones: string[];
  /** Events with no scheduled item, in the order given, so a gap is named rather than hidden. */
  emptyEvents: MasterEvent[];
  /** Cancelled items left out, so the page can say so. */
  cancelledCount: number;
};

/**
 * Every event's scheduled items, merged and grouped by day. Cancelled items are left out (a print
 * agenda is what will happen) and counted. Items for an event not in `events` are dropped: the
 * caller passes the events the member can see.
 */
export function buildMasterAgenda<T extends AgendaItem & { eventId: string }>(
  events: readonly MasterEvent[],
  items: readonly T[],
): MasterAgenda<T> {
  const names = new Map(events.map((e) => [e.id, e.name]));
  const listed: MasterItem<T>[] = [];
  let cancelledCount = 0;
  for (const item of items) {
    const eventName = names.get(item.eventId);
    if (eventName === undefined) continue;
    if (item.status !== "scheduled") {
      cancelledCount++;
      continue;
    }
    listed.push({ ...item, eventName });
  }
  const days = groupAgendaByDay(listed);
  const zones: string[] = [];
  for (const day of days)
    for (const item of day.items) if (!zones.includes(item.timezone)) zones.push(item.timezone);
  const withItems = new Set(listed.map((i) => i.eventId));
  return {
    days,
    zones,
    emptyEvents: events.filter((e) => !withItems.has(e.id)),
    cancelledCount,
  };
}
