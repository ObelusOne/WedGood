/**
 * What the Venues and Vendors selection says and offers for a given number of picks (ADR-039,
 * ADR-040, RD-02B). Pure, so every count from zero to the bulk limit can be checked directly.
 *
 * Zero picks: no bar, only a short hint beside the tick boxes. One: the count and the minimum.
 * Two to four: Compare. More: bulk actions stay (for people who may change records) and the bar
 * says why Compare is not offered. Every hint is one short line, so the bar keeps its height as
 * picks come and go. Picks hidden by the current filters are always counted.
 */
import type { CandidateKind } from "./categories";
import { BULK_MAX } from "./bulk";
import { SIDE_BY_SIDE_MAX, SIDE_BY_SIDE_MIN } from "./side-by-side";

export type SelectionSummary = {
  /** Show the selection bar at all. */
  showBar: boolean;
  /** Compare is a working link (2 to 4 picks). */
  canCompare: boolean;
  /** Bulk changes are offered (someone who may manage records, with at least one pick). */
  showBulk: boolean;
  /** "3 venues selected, 1 hidden by filters." Null with nothing picked. */
  status: string | null;
  /** What to do next, or why Compare is not offered. Null when Compare simply works. */
  hint: string | null;
};

export function noun(kind: CandidateKind, count: number): string {
  return `${count} ${kind}${count === 1 ? "" : "s"}`;
}

export function summarizeSelection({
  kind,
  picked,
  hidden,
  saved,
  canManage,
}: {
  kind: CandidateKind;
  /** Current picks (already limited to saved records of this kind). */
  picked: number;
  /** How many of the picks the current filters hide. */
  hidden: number;
  /** Every saved record of this kind, filtered or not. */
  saved: number;
  canManage: boolean;
}): SelectionSummary {
  const canCompare = picked >= SIDE_BY_SIDE_MIN && picked <= SIDE_BY_SIDE_MAX;
  const range = `${SIDE_BY_SIDE_MIN} to ${SIDE_BY_SIDE_MAX}`;

  if (picked === 0) {
    return {
      showBar: false,
      canCompare: false,
      showBulk: false,
      status: null,
      hint:
        saved < SIDE_BY_SIDE_MIN
          ? `Save another ${kind} to compare them side by side.`
          : `Tick ${range} ${kind}s to compare them side by side${canManage ? ", or several to change at once" : ""}.`,
    };
  }

  const status = `${noun(kind, picked)} selected${hidden > 0 ? `, ${hidden} hidden by filters` : ""}.`;
  let hint: string | null = null;
  if (picked < SIDE_BY_SIDE_MIN) {
    hint =
      saved < SIDE_BY_SIDE_MIN
        ? `Save another ${kind} to compare.`
        : `Pick ${SIDE_BY_SIDE_MIN - picked} more to compare.`;
  } else if (picked > SIDE_BY_SIDE_MAX) {
    // Short enough for one line beside Compare on a phone; the Change menu names the count.
    hint = `Compare takes ${range}.`;
    if (canManage && picked >= BULK_MAX) hint += ` ${BULK_MAX} is the most one change can include.`;
  }

  return { showBar: true, canCompare, showBulk: canManage, status, hint };
}
