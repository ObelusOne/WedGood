import { formatMinorDisplay } from "@/domain/money/money";
import { normalizeProposal, type ProposalLine } from "@/domain/proposals/normalize";
import type { QuoteLinePlan } from "./review";

/**
 * A quote's estimate for the review card (ADR-082 amendment): the review's planned lines through the
 * comparison's own `normalizeProposal`, so the figure is the one a comparison would show (integer
 * minor units, unknown never zero), with each cost said in words for "How it adds up".
 */
export type EstimateLine = {
  description: string;
  /** "$145 × 120 guests", "22% of Dinner", "$85 × 12", "Included in Dinner"; empty for one amount. */
  how: string;
  /** Null when the file doesn't give enough to work it out. */
  amountMinor: number | null;
  required: boolean;
};

export type QuoteEstimate = {
  /** The known required costs added up: the whole figure only when `complete`. */
  totalMinor: number;
  complete: boolean;
  /** Known optional add-ons, kept apart from the total. */
  optionalMinor: number;
  lines: EstimateLine[];
};

const money = (minor: number, currency: string) => formatMinorDisplay(minor, currency);

export function estimateQuote(
  planned: readonly QuoteLinePlan[],
  guestCount: number | null,
  currency: string,
): QuoteEstimate {
  const id = (i: number) => `line-${i}`;
  const lines: ProposalLine[] = planned.map((l, i) => ({
    id: id(i),
    description: l.description,
    costMode: l.costMode,
    amountMinor: l.amountMinor,
    quantity: l.quantity,
    minQty: l.minQty,
    maxQty: l.maxQty,
    rateBp: l.rateBp,
    percentBase: l.percentBase,
    required: l.required,
    certainty: l.certainty,
    includedInLineId: l.includedIn === null ? null : id(l.includedIn),
  }));
  const result = normalizeProposal(lines, guestCount);
  const bases = planned
    .filter((l) => l.percentBase && l.required && l.costMode !== "percent")
    .map((l) => l.description);
  return {
    totalMinor: result.requiredKnownMinor,
    complete: result.complete,
    optionalMinor: result.optionalKnownMinor,
    lines: result.lines.map((n, i) => {
      const l = planned[i]!;
      let how = "";
      if (l.costMode === "per_guest" && l.amountMinor !== null && n.billedQuantity !== null)
        how = `${money(l.amountMinor, currency)} × ${n.billedQuantity} guests`;
      else if (l.costMode === "per_guest" && l.amountMinor !== null)
        how = `${money(l.amountMinor, currency)} per guest`;
      else if (l.costMode === "quantity" && l.amountMinor !== null && l.quantity !== null)
        how = `${money(l.amountMinor, currency)} × ${l.quantity}`;
      else if (l.costMode === "percent" && l.rateBp !== null)
        how = `${l.rateBp / 100}% of ${bases.length > 0 ? bases.join(" and ") : "no cost yet"}`;
      else if (l.costMode === "included" && l.includedIn !== null)
        how = `Included in ${planned[l.includedIn]?.description ?? "another cost"}`;
      return {
        description: l.description,
        how,
        amountMinor: n.state === "known" ? n.amountMinor : null,
        required: l.required,
      };
    }),
  };
}

/** "About $26,620", or "At least $4,000" while something is missing. */
export function estimateHeadline(e: QuoteEstimate, currency: string): string {
  return `${e.complete ? "About" : "At least"} ${money(e.totalMinor, currency)}`;
}
