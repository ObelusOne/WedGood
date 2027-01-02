/**
 * My team's "Every need" as parts of one bar (ADR-080 amendment, 2026-12-30): how many of the
 * wedding's needs are booked, chosen, handled by the couple, not needed or still open. Pure and
 * presentational: the counts come straight from coverage, and the list under the bar names every
 * need, so nothing is only in the picture.
 */
import type { NeedCoverage } from "./coverage";

export type NeedState = NeedCoverage["state"];

/** Bar order: most settled first, still open last. */
export const NEED_STATES: readonly NeedState[] = ["booked", "chosen", "diy", "not_needed", "open"];

export const NEED_STATE_LABELS: Record<NeedState, string> = {
  booked: "Booked",
  chosen: "Chosen, not booked",
  diy: "You’re handling it",
  not_needed: "Not needed",
  open: "Still open",
};

export type NeedsBreakdown = {
  /** Every state with at least one need, in bar order. */
  parts: { state: NeedState; count: number }[];
  total: number;
  /** Everything but still open. */
  settled: number;
};

export function needsBreakdown(needs: readonly Pick<NeedCoverage, "state">[]): NeedsBreakdown {
  const count = (s: NeedState) => needs.filter((n) => n.state === s).length;
  const parts = NEED_STATES.map((state) => ({ state, count: count(state) })).filter(
    (p) => p.count > 0,
  );
  return { parts, total: needs.length, settled: needs.length - count("open") };
}
