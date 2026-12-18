/**
 * Needs in a comparison (VEN-2 part 3, ADR-049): for each option, which needs it covers and, for
 * the ones it leaves to someone else, what the couple's own budget estimates say they cost.
 *
 * Money rules: estimates come only from budget items the couple tagged with the need ("covers"),
 * never from matching names. An estimate is never folded into a quote's total; it is shown beside
 * it. Unknown stays unknown, and a sum with an unknown part says so.
 */
import {
  estimateItem,
  resolveItemCount,
  type BudgetItem,
  type ItemCounts,
} from "@/domain/budget/summary";
import type { IncludedRow, NeedPrice } from "./inclusions";
import { CATEGORY_NEED, NEEDS, type InclusionStatus, type NeedKey } from "./needs";

export type NeedEstimate = {
  /** known: every tagged item has a figure. partial: some do (amountMinor is a lower bound). */
  state: "known" | "partial" | "unknown";
  amountMinor: number | null;
  /** Names of the budget items it rests on. */
  sources: string[];
};

/** The couple's estimate per need, from budget items tagged with it. Needs with none are absent. */
export function needEstimates(
  items: readonly (BudgetItem & { need: NeedKey | null })[],
  guestTarget: number | null,
  counts?: ReadonlyMap<string, ItemCounts>,
): Map<NeedKey, NeedEstimate> {
  const out = new Map<NeedKey, NeedEstimate>();
  for (const item of items) {
    if (!item.need) continue;
    const figure = estimateItem(item, resolveItemCount(item, guestTarget, counts));
    const prev = out.get(item.need) ?? { state: "known", amountMinor: null, sources: [] };
    const known = figure.state === "known";
    const amount = known ? (prev.amountMinor ?? 0) + figure.amountMinor : prev.amountMinor;
    const anyKnown = amount !== null;
    const allKnown = prev.state === "known" && known;
    out.set(item.need, {
      state: allKnown ? "known" : anyKnown ? "partial" : "unknown",
      amountMinor: amount,
      sources: [...prev.sources, item.name],
    });
  }
  return out;
}

export type NeedCell = {
  /** What the record says; null when it says nothing. */
  status: InclusionStatus | null;
  /** Covered because of the kind of vendor it is (a caterer and food), with nothing said. */
  byKind: boolean;
  covered: boolean;
  /** Extra-cost or must-use price from the record's quote. */
  price: NeedPrice | null;
  /** For a need it leaves uncovered: the couple's estimate, or null when there is none. */
  estimate: NeedEstimate | null;
};

export type UncoveredTotal = {
  needs: NeedKey[];
  /** Sum of the known estimates for the uncovered needs. */
  knownMinor: number;
  /** Uncovered needs with no estimate, or only part of one. */
  unknownCount: number;
};

export type CompareOptionNeeds = {
  id: string;
  category: string;
  /** The record's What's included rows (status and price from its current quote). */
  rows: readonly IncludedRow[];
};

export type NeedsComparison = {
  /** Needs worth a row: something an option says, a kind's own need, or an estimate; settled ones left out. */
  needs: NeedKey[];
  cells: Map<string, Map<NeedKey, NeedCell>>;
  uncovered: Map<string, UncoveredTotal>;
};

const COVERING = new Set<InclusionStatus>(["included", "extra", "must_use"]);

/**
 * `settled`: needs the wedding has already settled outside this comparison (another chosen or booked
 * record of a different kind, or the couple handles it or doesn't need it). They get no row.
 */
export function compareNeeds(input: {
  options: readonly CompareOptionNeeds[];
  settled: ReadonlySet<NeedKey>;
  estimates: ReadonlyMap<NeedKey, NeedEstimate>;
}): NeedsComparison {
  const relevant = new Set<NeedKey>();
  for (const o of input.options) {
    for (const r of o.rows) if (r.status !== null) relevant.add(r.need.key);
    const own = CATEGORY_NEED[o.category];
    if (own) relevant.add(own);
  }
  for (const key of input.estimates.keys()) relevant.add(key);
  const needs = NEEDS.map((n) => n.key).filter((k) => relevant.has(k) && !input.settled.has(k));

  const cells = new Map<string, Map<NeedKey, NeedCell>>();
  const uncovered = new Map<string, UncoveredTotal>();
  for (const o of input.options) {
    const byNeed = new Map(o.rows.map((r) => [r.need.key, r]));
    const row = new Map<NeedKey, NeedCell>();
    const total: UncoveredTotal = { needs: [], knownMinor: 0, unknownCount: 0 };
    for (const key of needs) {
      const r = byNeed.get(key);
      const status = r?.status ?? null;
      const byKind = status === null && CATEGORY_NEED[o.category] === key;
      const covered = byKind || (status !== null && COVERING.has(status));
      const estimate = covered ? null : (input.estimates.get(key) ?? null);
      row.set(key, { status, byKind, covered, price: r?.price ?? null, estimate });
      if (!covered) {
        total.needs.push(key);
        if (estimate?.amountMinor != null) total.knownMinor += estimate.amountMinor;
        if (!estimate || estimate.state !== "known") total.unknownCount += 1;
      }
    }
    cells.set(o.id, row);
    uncovered.set(o.id, total);
  }
  return { needs, cells, uncovered };
}
