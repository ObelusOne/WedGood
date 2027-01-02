import { formatMinorDisplay } from "@/domain/money/money";
import { normalizeProposal, type ProposalLine } from "@/domain/proposals/normalize";
import type { SampleCost } from "./samples";

/**
 * The prototype's estimate: the sample's costs through the comparison's own `normalizeProposal`,
 * so the figure is the one a comparison would show (integer minor units, unknown never zero), with
 * each cost said in words for "How it adds up".
 */
export type EstimateLine = {
  id: string;
  description: string;
  /** "$145 × 120 guests", "22% of Dinner", "$85 × 12"; empty for a single amount. */
  how: string;
  /** Null when the file doesn't give enough to work it out. */
  amountMinor: number | null;
};

export type Estimate = {
  /** The known required costs added up: the whole figure only when `complete`. */
  totalMinor: number;
  complete: boolean;
  lines: EstimateLine[];
};

const money = (minor: number, currency: string) => formatMinorDisplay(minor, currency);

export function estimate(costs: readonly SampleCost[], guests: number, currency: string): Estimate {
  const lines: ProposalLine[] = costs.map((c) => ({
    id: c.id,
    description: c.description,
    costMode: c.mode,
    amountMinor: c.amountMinor,
    quantity: c.quantity ?? null,
    minQty: c.minQty ?? null,
    maxQty: null,
    rateBp: c.rateBp ?? null,
    percentBase: c.percentBase ?? false,
    required: !c.optional,
    certainty: "quoted",
    includedInLineId: null,
  }));
  const result = normalizeProposal(lines, guests);
  const bases = costs
    .filter((c) => c.percentBase && !c.optional && c.mode !== "percent")
    .map((c) => c.description);
  return {
    totalMinor: result.requiredKnownMinor,
    complete: result.complete,
    lines: result.lines.map((n, i) => {
      const c = costs[i]!;
      let how = "";
      if (c.mode === "per_guest" && c.amountMinor !== null && n.billedQuantity !== null)
        how = `${money(c.amountMinor, currency)} × ${n.billedQuantity} guests`;
      else if (c.mode === "quantity" && c.amountMinor !== null && c.quantity)
        how = `${money(c.amountMinor, currency)} × ${c.quantity}`;
      else if (c.mode === "percent" && c.rateBp !== undefined)
        how = `${c.rateBp / 100}% of ${bases.length > 0 ? bases.join(" and ") : "nothing yet"}`;
      return {
        id: n.id,
        description: n.description,
        how,
        amountMinor: n.state === "known" ? n.amountMinor : null,
      };
    }),
  };
}

/** "About $26,620", or "At least $4,000" while something is missing. */
export function estimateHeadline(e: Estimate, currency: string): string {
  return `${e.complete ? "About" : "At least"} ${money(e.totalMinor, currency)}`;
}
