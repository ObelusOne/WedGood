/**
 * The Guests dashboard's charts (ADR-077, GC-11). Pure: the figures each chart draws, so the
 * pictures and their text alternatives always agree. Paths open the guest list filtered to exactly
 * those people and are given only to members who manage guests.
 */
import { addDays, daysBetween, type DateOnly } from "@/domain/dates/date-only";
import type { MealCount } from "@/domain/events/demand";
import { instantToLocal } from "@/domain/timeline/zoned";
import { PRIORITIES, PRIORITY_LABELS, type Priority } from "./priority";

/** What the charts need to know about one guest still on the wedding. */
export type GuestFact = {
  householdId: string | null;
  ageGroup: "adult" | "child" | null;
  sideId: string | null;
  weddingParty: boolean;
  priority: Priority | null;
};

/** One bar of a single-series chart: a name, a count and where it leads. */
export type Bar = { key: string; label: string; count: number; path: string | null };

export type GuestTotals = {
  onList: number;
  adults: number;
  children: number;
  households: number;
  weddingParty: number;
};

export function guestTotals(guests: readonly GuestFact[]): GuestTotals {
  return {
    onList: guests.length,
    adults: guests.filter((g) => g.ageGroup === "adult").length,
    children: guests.filter((g) => g.ageGroup === "child").length,
    households: new Set(guests.flatMap((g) => (g.householdId ? [g.householdId] : []))).size,
    weddingParty: guests.filter((g) => g.weddingParty).length,
  };
}

/**
 * Guests by side, in the wedding's order of sides, then "No side" when anyone has none. Every
 * side shows, at zero too, so the split reads the same as the list fills up.
 */
export function sideBars(
  guests: readonly GuestFact[],
  sides: readonly { id: string; name: string }[],
  canLink: boolean,
): Bar[] {
  const counts = new Map<string, number>();
  for (const g of guests) counts.set(g.sideId ?? "", (counts.get(g.sideId ?? "") ?? 0) + 1);
  const known = new Set(sides.map((s) => s.id));
  // A side removed since the guest was read counts as no side.
  const orphans = [...counts].reduce((n, [k, c]) => (k !== "" && !known.has(k) ? n + c : n), 0);
  const none = (counts.get("") ?? 0) + orphans;
  return [
    ...sides.map((s) => ({
      key: s.id,
      label: s.name,
      count: counts.get(s.id) ?? 0,
      path: canLink ? `guests?side=${s.id}` : null,
    })),
    ...(none > 0
      ? [{ key: "none", label: "No side", count: none, path: canLink ? "guests?side=none" : null }]
      : []),
  ];
}

/** Guests by priority, in the tiers' order, then "Not set". */
export function priorityBars(guests: readonly GuestFact[], canLink: boolean): Bar[] {
  const link = (tier: string) => (canLink ? `guests?priority=${tier}` : null);
  return [
    ...PRIORITIES.map((p) => ({
      key: p,
      label: PRIORITY_LABELS[p],
      count: guests.filter((g) => g.priority === p).length,
      path: link(p),
    })),
    {
      key: "none",
      label: "Not set",
      count: guests.filter((g) => g.priority === null).length,
      path: link("none"),
    },
  ];
}

export const REPLY_PARTS = ["attending", "waiting", "notSent", "declined", "noLink"] as const;
export type ReplyPart = (typeof REPLY_PARTS)[number];
export const REPLY_PART_LABELS: Record<ReplyPart, string> = {
  attending: "Attending",
  waiting: "Waiting",
  notSent: "Not sent yet",
  declined: "Declined",
  noLink: "No link yet",
};

export type ReplySplit = {
  parts: { key: ReplyPart; count: number }[];
  /** Everyone the bar counts. */
  total: number;
  /** Room at the event when known (guest managers only). */
  capacity: number | null;
  /** The bar's full length: the larger of the total and the room, so both fit one scale. */
  scale: number;
};

/**
 * One event's replies as parts of one bar: attending, waiting, declined, and (for guest managers)
 * people on the event's guest list with no link yet. Null when the counts are private.
 */
export function replySplit(
  counts: { attending: number; waiting: number; notSent: number; declined: number } | null,
  noLink: number | null,
  capacity: number | null,
): ReplySplit | null {
  if (!counts) return null;
  const parts = [
    { key: "attending" as const, count: counts.attending },
    { key: "waiting" as const, count: counts.waiting },
    // Prepared, not sent (ADR-078): only when there are some, so older bars are unchanged.
    ...(counts.notSent > 0 ? [{ key: "notSent" as const, count: counts.notSent }] : []),
    { key: "declined" as const, count: counts.declined },
    ...(noLink !== null ? [{ key: "noLink" as const, count: noLink }] : []),
  ];
  const total = parts.reduce((n, p) => n + p.count, 0);
  return { parts, total, capacity, scale: Math.max(total, capacity ?? 0) };
}

/**
 * Meal choices at one event: each meal still offered or already chosen, then attending guests
 * without one. Empty when the event offers no meals.
 */
export function mealBars(meals: readonly MealCount[], withoutMeal: number | null): Bar[] {
  if (withoutMeal === null) return [];
  return [
    ...meals
      .filter((m) => m.active || m.count > 0)
      .map((m) => ({
        key: m.id,
        label: m.active ? m.name : `${m.name} (no longer offered)`,
        count: m.count,
        path: null,
      })),
    { key: "none", label: "Not chosen yet", count: withoutMeal, path: null },
  ];
}

export type TrendPoint = { date: DateOnly; replied: number };

export type ReplyTrend = {
  /** Cumulative answers at the end of each step, from the first answer to today. */
  points: TrendPoint[];
  /** The last date the axis shows: the reply date when it is still ahead, else today. */
  end: DateOnly;
  /** The reply date, when there is one in reach of the axis. */
  replyBy: DateOnly | null;
  /** Days between points: 1, or 7 over a long stretch. */
  step: 1 | 7;
};

/**
 * Answers over time for one event, up to the reply date: each current answer counted on the day
 * (in the event's time zone) it was last given. Null when nobody has answered yet, or when every
 * answer came today and no reply date is ahead (a single point is not a trend).
 */
export function replyTrend(input: {
  answeredAt: readonly string[];
  timeZone: string;
  today: DateOnly;
  replyBy: string | null;
}): ReplyTrend | null {
  const days = input.answeredAt
    .map((iso) => new Date(iso))
    .filter((d) => !Number.isNaN(d.getTime()))
    .map((d) => instantToLocal(d, input.timeZone).date as DateOnly)
    .sort();
  const first = days[0];
  if (!first) return null;
  const replyBy = input.replyBy
    ? (instantToLocal(new Date(input.replyBy), input.timeZone).date as DateOnly)
    : null;
  const last = days[days.length - 1] ?? first;
  const today = input.today < last ? last : input.today;
  const end = replyBy && replyBy > today ? replyBy : today;
  const span = daysBetween(first, today);
  const step: 1 | 7 = span > 90 ? 7 : 1;
  const points: TrendPoint[] = [];
  let i = 0;
  for (let d = first; d <= today; d = addDays(d, step)) {
    while (i < days.length && (days[i] ?? "") <= d) i++;
    points.push({ date: d, replied: i });
  }
  // The last point is always today, with every answer counted.
  if (points[points.length - 1]?.date !== today) points.push({ date: today, replied: days.length });
  // One day of answers and nothing ahead is a dot, not a trend: the figures say it better.
  if (points.length < 2 && !(replyBy && replyBy > today)) return null;
  return { points, end, replyBy: replyBy && replyBy >= first ? replyBy : null, step };
}

/** Dietary and access needs, as counts of guests only, for members who may read them. */
export type NeedCounts = { dietary: number; access: number };
