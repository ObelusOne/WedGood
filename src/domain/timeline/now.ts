/**
 * Where the day is right now (RD-05G). Pure, so the agenda and check-in pages say the same thing.
 * Only scheduled items count: a cancelled item is never "happening". An item without an end time
 * is a moment, not a span, so it is only ever "up next" or past; the page never claims it is still
 * going. The answer is a snapshot of the moment the page was built, and the sentence says so.
 */
import type { AgendaItem } from "./timeline";

type Item = Pick<AgendaItem, "id" | "title" | "startsAt" | "endsAt" | "status">;

export type AgendaPosition<T extends Item = Item> =
  | { kind: "empty" }
  /** Nothing has started yet. */
  | { kind: "before"; next: T }
  /** One or more items with an end time are underway. `next` is the first item still to start. */
  | { kind: "during"; current: T[]; next: T | null }
  /** Between items: something has started before and something is still to come. */
  | { kind: "between"; next: T }
  /** Every scheduled item has started and none is underway. */
  | { kind: "done"; last: T };

export function agendaPosition<T extends Item>(items: readonly T[], now: Date): AgendaPosition<T> {
  const t = now.getTime();
  const scheduled = items
    .filter((i) => i.status === "scheduled")
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt) || a.id.localeCompare(b.id));
  if (scheduled.length === 0) return { kind: "empty" };
  const current = scheduled.filter(
    (i) => i.endsAt !== null && Date.parse(i.startsAt) <= t && t < Date.parse(i.endsAt),
  );
  const next = scheduled.find((i) => Date.parse(i.startsAt) > t) ?? null;
  if (current.length > 0) return { kind: "during", current, next };
  if (next) {
    const started = scheduled.some((i) => Date.parse(i.startsAt) <= t);
    return started ? { kind: "between", next } : { kind: "before", next };
  }
  return { kind: "done", last: scheduled[scheduled.length - 1] as T };
}

/** "in 15 minutes", "in 2 hours 5 minutes", "in 1 day". Never negative. */
export function untilLabel(from: Date, to: Date): string {
  const minutes = Math.max(0, Math.round((to.getTime() - from.getTime()) / 60_000));
  if (minutes < 1) return "now";
  if (minutes < 60) return `in ${minutes} ${minutes === 1 ? "minute" : "minutes"}`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    const rest = minutes % 60;
    const h = `${hours} ${hours === 1 ? "hour" : "hours"}`;
    return rest === 0 ? `in ${h}` : `in ${h} ${rest} ${rest === 1 ? "minute" : "minutes"}`;
  }
  const days = Math.floor(hours / 24);
  return `in ${days} ${days === 1 ? "day" : "days"}`;
}

export type PositionText = { headline: string; detail: string | null };

/**
 * Plain wording for a position. `time` formats an instant in the event's zone ("9:27 PM"), `day`
 * names its date ("Saturday, June 12") and `sameDay` says whether it is today in that zone. They
 * are injected so this stays framework-free.
 */
export function describeAgendaPosition(
  position: AgendaPosition,
  now: Date,
  fmt: {
    time: (iso: string) => string;
    day: (iso: string) => string;
    sameDay: (iso: string) => boolean;
  },
): PositionText {
  const when = (iso: string) =>
    fmt.sameDay(iso) ? fmt.time(iso) : `${fmt.day(iso)}, ${fmt.time(iso)}`;
  switch (position.kind) {
    case "empty":
      return { headline: "No agenda yet", detail: null };
    case "before":
      return {
        headline: `Up next: ${position.next.title} at ${when(position.next.startsAt)}`,
        detail: `${untilLabel(now, new Date(position.next.startsAt))}.`,
      };
    case "between":
      return {
        headline: `Up next: ${position.next.title} at ${when(position.next.startsAt)}`,
        detail: `${untilLabel(now, new Date(position.next.startsAt))}. Nothing is underway right now.`,
      };
    case "during": {
      const names = position.current.map((i) => i.title).join(" and ");
      const ends = Math.min(...position.current.map((i) => Date.parse(i.endsAt as string)));
      const next = position.next
        ? ` Then ${position.next.title} at ${when(position.next.startsAt)}.`
        : "";
      return {
        headline: `Now: ${names}`,
        detail: `Until ${when(new Date(ends).toISOString())}.${next}`,
      };
    }
    case "done":
      return {
        headline: "Nothing more is scheduled",
        detail: `The last item, ${position.last.title}, began at ${when(position.last.startsAt)}.`,
      };
  }
}
