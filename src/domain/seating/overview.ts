/**
 * The seating chart's working summary (RD-05F): the counts in one line above the queue and tables,
 * and how today's meal choices relate to a locked caterer count. Pure; the numbers come from
 * `buildSeatingPlan` and the locked guarantee, so every surface states the same facts.
 */
import type { SeatingPlan } from "./plan";

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * "4 of 5 attending seated · 1 to seat · 1 open seat · 1 held for a guest who hasn't answered".
 * Tentative and declined seats are named apart and never counted as seated. Zero optional parts are left out;
 * "to seat" and open seats are always shown, because a shortage is the comparison that matters.
 */
export function seatingCountsLine(
  totals: Pick<
    SeatingPlan["totals"],
    | "accepted"
    | "confirmedSeated"
    | "unassignedAccepted"
    | "openSeats"
    | "tentativeSeated"
    | "declinedSeated"
    | "dietary"
    | "accessibility"
  >,
): string {
  const t = totals;
  return [
    `${t.confirmedSeated} of ${t.accepted} attending seated`,
    `${t.unassignedAccepted} to seat`,
    plural(t.openSeats, "open seat", "open seats"),
    t.tentativeSeated > 0
      ? t.tentativeSeated === 1
        ? "1 held for a guest who hasn't answered"
        : `${t.tentativeSeated} held for guests who haven't answered`
      : null,
    t.declinedSeated > 0
      ? t.declinedSeated === 1
        ? "1 seat still held by a guest who declined"
        : `${t.declinedSeated} seats still held by guests who declined`
      : null,
    t.dietary > 0 ? plural(t.dietary, "dietary note", "dietary notes") : null,
    t.accessibility > 0 ? plural(t.accessibility, "access note", "access notes") : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

/**
 * Says that the meal counts are live and how they stand against the caterer count: a locked count
 * stays as it was when replies change; with none locked, the counts are all there is.
 */
export function liveMealNote(locked: number | null): string {
  return locked === null
    ? "These counts change as guests reply. No caterer count is locked yet."
    : `These counts change as guests reply. The caterer count stays locked at ${locked} until you revise it.`;
}
