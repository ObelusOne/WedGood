/**
 * One event's agenda at a glance, for the Wedding day index (ADR-080 amendment, 2026-12-30): how
 * many items, when it runs, the first few items, and what needs a look (nobody in charge, two items
 * needing the same person or vendor at once). Pure; the same rules as the agenda itself: "in
 * charge" is a member, a vendor or a named person, and overlaps are `findResourceConflicts`.
 */
import { findResourceConflicts, sortAgenda, type AgendaItem } from "./timeline";

export type AgendaDigest<T extends AgendaItem> = {
  /** Scheduled items only; a cancelled item is kept on the agenda but isn't counted here. */
  count: number;
  cancelled: number;
  /** The first scheduled item's start and the latest scheduled end (or start), for "4 PM to 11 PM". */
  span: { startsAt: string; endsAt: string; timezone: string } | null;
  /** The first `limit` scheduled items, in agenda order. */
  first: T[];
  more: number;
  unassigned: number;
  overlaps: number;
};

export function agendaDigest<T extends AgendaItem>(
  items: readonly T[],
  limit = 3,
): AgendaDigest<T> {
  const scheduled = sortAgenda(items.filter((i) => i.status === "scheduled"));
  const first = scheduled.slice(0, Math.max(0, limit));
  const head = scheduled[0];
  const lastEnd = scheduled.reduce<string | null>((latest, i) => {
    const end = i.endsAt ?? i.startsAt;
    return latest === null || Date.parse(end) > Date.parse(latest) ? end : latest;
  }, null);
  return {
    count: scheduled.length,
    cancelled: items.length - scheduled.length,
    span:
      head && lastEnd
        ? { startsAt: head.startsAt, endsAt: lastEnd, timezone: head.timezone }
        : null,
    first,
    more: scheduled.length - first.length,
    unassigned: scheduled.filter(
      (i) => !i.assigneeUserId && !i.vendorId && !i.responsibleLabel?.trim(),
    ).length,
    overlaps: findResourceConflicts(scheduled).length,
  };
}

/** How long an item runs: "45 min", "1 hr", "2 hr 15 min". Null without an end, or a non-positive span. */
export function durationLabel(startsAt: string, endsAt: string | null): string | null {
  if (!endsAt) return null;
  const minutes = Math.round((Date.parse(endsAt) - Date.parse(startsAt)) / 60_000);
  if (!Number.isFinite(minutes) || minutes <= 0) return null;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return [h > 0 ? `${h} hr` : null, m > 0 ? `${m} min` : null].filter(Boolean).join(" ");
}

export type StripBlock = {
  id: string;
  /** Start along the day, 0 to 100. */
  left: number;
  /** Length along the day, 0 to 100; an item without an end is a moment (width 0). */
  width: number;
  /** Row, so overlapping items never sit on top of each other. */
  lane: number;
  unassigned: boolean;
};

/**
 * One day's scheduled items laid out along the day, for the agenda's day strip (ADR-080
 * amendment, 2026-12-30): the day runs from its first start to its last end, and an item takes the
 * first lane where it doesn't overlap the one before (touching items share a lane, as a handoff).
 * Presentational; the list under the strip carries every fact. Empty with nothing scheduled.
 */
export function dayStrip(items: readonly AgendaItem[]): { blocks: StripBlock[]; lanes: number } {
  const scheduled = sortAgenda(items.filter((i) => i.status === "scheduled"));
  if (scheduled.length === 0) return { blocks: [], lanes: 0 };
  const start = Date.parse(scheduled[0]!.startsAt);
  const end = Math.max(...scheduled.map((i) => Date.parse(i.endsAt ?? i.startsAt)));
  const span = Math.max(end - start, 1);
  const laneEnds: number[] = [];
  const blocks = scheduled.map((i) => {
    const s = Date.parse(i.startsAt);
    const e = Math.max(Date.parse(i.endsAt ?? i.startsAt), s);
    let lane = laneEnds.findIndex((laneEnd) => laneEnd <= s);
    if (lane === -1) lane = laneEnds.length;
    // A moment still needs a little room in its lane so the next moment beside it doesn't overlap.
    laneEnds[lane] = Math.max(e, s + span * 0.01);
    return {
      id: i.id,
      left: ((s - start) / span) * 100,
      width: ((e - s) / span) * 100,
      lane,
      unassigned: !i.assigneeUserId && !i.vendorId && !i.responsibleLabel?.trim(),
    };
  });
  return { blocks, lanes: laneEnds.length };
}
