/**
 * One seating plan's progress in words, for the Seating index card. Pure.
 *
 * The counts come from `buildSeatingPlan`, so this card and the plan page always agree. A finalized
 * chart that changed afterwards says so first: that is the state that needs action.
 */
import type { SeatingPlan, SnapshotState } from "./plan";

export type SeatingProgressTone = "confirmed" | "pending" | "info" | "neutral";

export type SeatingProgress = {
  tone: SeatingProgressTone;
  label: string;
  /** Plain facts for the card, such as "2 of 4 seated · 3 tables". */
  summary: string;
};

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function seatingProgress(input: {
  state: SnapshotState;
  totals: Pick<SeatingPlan["totals"], "accepted" | "confirmedSeated" | "unassignedAccepted">;
  tableCount: number;
}): SeatingProgress {
  const { state, totals, tableCount } = input;
  const summary =
    tableCount === 0
      ? `No tables yet · ${plural(totals.accepted, "guest", "guests")} attending`
      : `${totals.confirmedSeated} of ${totals.accepted} seated · ${plural(tableCount, "table", "tables")}`;

  if (state === "stale") return { tone: "pending", label: "Out of date", summary };
  if (state === "current") return { tone: "confirmed", label: "Finalized", summary };
  if (tableCount === 0) return { tone: "neutral", label: "Add tables", summary };
  if (totals.accepted === 0) return { tone: "neutral", label: "Waiting", summary };
  if (totals.unassignedAccepted > 0)
    return { tone: "pending", label: `${totals.unassignedAccepted} to seat`, summary };
  return { tone: "info", label: "Ready", summary };
}

export type SeatPart = "confirmed" | "tentative" | "declined" | "open";

/**
 * Every chair at the chart's tables as one bar (ADR-080 amendment, 2026-12-30): confirmed guests,
 * tentative ones (seated, no answer yet), declined guests still holding a chair (ADR-070) and open
 * seats, counted apart. Only confirmed counts as seated. The scale is the tables' capacity, or the
 * chairs in use if a table is somehow past it, so nothing is hidden. Null with no tables.
 */
export function seatShares(
  totals: Pick<
    SeatingPlan["totals"],
    "confirmedSeated" | "tentativeSeated" | "declinedSeated" | "openSeats" | "capacity"
  >,
  tableCount: number,
): { parts: { key: SeatPart; count: number }[]; scale: number } | null {
  if (tableCount === 0) return null;
  const parts: { key: SeatPart; count: number }[] = [
    { key: "confirmed", count: totals.confirmedSeated },
    { key: "tentative", count: totals.tentativeSeated },
    { key: "declined", count: totals.declinedSeated },
    { key: "open", count: totals.openSeats },
  ];
  const used = parts.reduce((n, p) => n + p.count, 0);
  return { parts, scale: Math.max(totals.capacity, used) };
}
