/**
 * The What's included tab of one venue or vendor (VEN-2, ADR-049), as pure data.
 *
 * Money rules: the quote is the only stored price. A need's price is read from the record's current
 * quote, from the lines tagged with that need, using the same normalisation as everywhere else, so
 * an unknown amount stays unknown (never zero) and a partly known one is a lower bound.
 * Coverage is "offered" while the record is not booked and "confirmed" once it is.
 */
import {
  normalizeProposal,
  type NormalizedLine,
  type ProposalLine,
} from "@/domain/proposals/normalize";
import { NEEDS, type InclusionStatus, type ItemKey, type Need, type NeedKey } from "./needs";

export type InclusionRecord = {
  need: NeedKey;
  status: InclusionStatus;
  quantity: number | null;
  note: string | null;
  /** The words a website finding, or a file's reading, rests on; never the couple's own note. */
  evidence: string | null;
  source: "manual" | "website" | "file";
  /** The file a need was saved from, for members who may open documents; null otherwise. */
  fileTitle?: string | null;
  confirmed: boolean;
  version: number;
};

export type InclusionItem = {
  id: string;
  need: NeedKey;
  itemKey: ItemKey | null;
  label: string;
  quantity: number | null;
  note: string | null;
};

export type QuoteLineWithNeed = ProposalLine & { need: NeedKey | null };

export type QuoteForInclusions = {
  id: string;
  title: string;
  version: number;
  lines: readonly QuoteLineWithNeed[];
};

export type QuoteChoiceInput = {
  id: string;
  status: "open" | "declined";
  archived: boolean;
};

/**
 * The quote a record's prices belong to: the booked quote when the record has an active booking,
 * otherwise the most recently added open quote (`quotes` oldest first, as loaded). Matches the
 * database's `app_private.current_quote`.
 */
export function currentQuoteId(
  quotes: readonly QuoteChoiceInput[],
  bookedProposalId: string | null,
): string | null {
  if (bookedProposalId && quotes.some((q) => q.id === bookedProposalId && !q.archived)) {
    return bookedProposalId;
  }
  const open = quotes.filter((q) => q.status === "open" && !q.archived);
  return open.length > 0 ? open[open.length - 1]!.id : null;
}

export type NeedPrice =
  /** Every tagged priced line has a full figure. */
  | { state: "known"; amountMinor: number }
  /** Some of it is known; amountMinor is a lower bound. */
  | { state: "partial"; amountMinor: number }
  /** No figure at all: no priced line, or none with an amount. */
  | { state: "unknown" };

/** Values to start the price form from, when the tab can edit the one priced line. */
export type PriceDefaults = {
  mode: "fixed" | "per_guest" | "quantity";
  amountMinor: number | null;
  quantity: number | null;
};

export type IncludedRow = {
  need: Need;
  /** Null: not set for this record. */
  status: InclusionStatus | null;
  /** Where the status came from: saved on this record, or read from tagged quote lines. */
  from: "record" | "quote" | null;
  /** The saved row's version; 0 when nothing is saved yet. */
  version: number;
  quantity: number | null;
  note: string | null;
  /** What their website or a file said, when the need came from it. Kept after it is confirmed. */
  evidence: string | null;
  /** Where the saved need came from: their website, a file's review, or typed (null). */
  sourceKind: "website" | "file" | null;
  /** The file's title, for a need saved from a file, when the member may open documents. */
  fileTitle: string | null;
  /** Read from their website and not checked by the couple yet. */
  unconfirmed: boolean;
  /** Offered (not booked yet) or confirmed (booked). Null when the need isn't covered here. */
  coverage: "offered" | "confirmed" | null;
  /** Price for an extra-cost or must-use need, from the current quote. Null for other statuses. */
  price: NeedPrice | null;
  /** Number of priced quote lines tagged with this need on the current quote. */
  pricedLines: number;
  /** Set when the tab can edit the price itself (one priced line, or none yet). */
  priceDefaults: PriceDefaults | null;
  /** Quote lines tagged with this need, for "From the quote: …". */
  quoteLines: { id: string; description: string; state: NormalizedLine["state"] }[];
  items: InclusionItem[];
};

const PRICED = new Set(["fixed", "per_guest", "quantity"]);
const COVERING = new Set<InclusionStatus>(["included", "extra", "must_use"]);

export function isCovering(status: InclusionStatus | null): boolean {
  return status !== null && COVERING.has(status);
}

export function needsPrice(status: InclusionStatus | null): boolean {
  return status === "extra" || status === "must_use";
}

function priceOf(lines: readonly NormalizedLine[]): NeedPrice {
  const priced = lines.filter((l) => PRICED.has(l.costMode));
  if (priced.length === 0) return { state: "unknown" };
  let sum = 0;
  let complete = true;
  for (const line of priced) {
    if (line.state === "known") sum += line.amountMinor ?? 0;
    else if (line.state === "partial") {
      sum += line.amountMinor ?? 0;
      complete = false;
    } else complete = false;
  }
  if (complete) return { state: "known", amountMinor: sum };
  return sum > 0 ? { state: "partial", amountMinor: sum } : { state: "unknown" };
}

export function buildIncludedRows(input: {
  inclusions: readonly InclusionRecord[];
  items: readonly InclusionItem[];
  quote: QuoteForInclusions | null;
  booked: boolean;
  guestCount: number | null;
}): IncludedRow[] {
  const saved = new Map(input.inclusions.map((i) => [i.need, i]));
  const normalized = input.quote
    ? new Map(
        normalizeProposal(input.quote.lines, input.guestCount).lines.map((l) => [l.id, l] as const),
      )
    : new Map<string, NormalizedLine>();
  const coverage = input.booked ? "confirmed" : "offered";

  return NEEDS.map((need) => {
    const tagged = (input.quote?.lines ?? []).filter((l) => l.need === need.key);
    const taggedNormalized = tagged
      .map((l) => normalized.get(l.id))
      .filter((l): l is NormalizedLine => l !== undefined);
    const pricedTagged = tagged.filter((l) => PRICED.has(l.costMode));
    const row = saved.get(need.key);

    let status: InclusionStatus | null = row?.status ?? null;
    let from: IncludedRow["from"] = row ? "record" : null;
    if (!row && tagged.length > 0) {
      // Lines tagged on the quote fill a need the couple hasn't set: a priced line is an extra
      // cost; a line "included in another item" means it comes with the package.
      status = pricedTagged.length > 0 ? "extra" : "included";
      from = "quote";
    }

    const only = pricedTagged.length === 1 ? pricedTagged[0]! : null;
    const priceDefaults: PriceDefaults | null =
      pricedTagged.length === 0
        ? { mode: "fixed", amountMinor: null, quantity: null }
        : only
          ? {
              mode: only.costMode as PriceDefaults["mode"],
              amountMinor: only.amountMinor,
              quantity: only.quantity,
            }
          : null;

    return {
      need,
      status,
      from,
      version: row?.version ?? 0,
      quantity: row?.quantity ?? null,
      note: row?.note ?? null,
      evidence: row?.evidence ?? null,
      sourceKind: row?.source === "website" || row?.source === "file" ? row.source : null,
      fileTitle: row?.source === "file" ? (row.fileTitle ?? null) : null,
      unconfirmed: row ? row.source === "website" && !row.confirmed : false,
      coverage: isCovering(status) ? coverage : null,
      price: needsPrice(status) ? priceOf(taggedNormalized) : null,
      pricedLines: pricedTagged.length,
      priceDefaults,
      quoteLines: taggedNormalized.map((l) => ({
        id: l.id,
        description: l.description,
        state: l.state,
      })),
      items: input.items.filter((i) => i.need === need.key),
    };
  });
}

/**
 * What the extra-cost and must-use needs add up to on the quote. An unknown price is counted, never
 * added as zero; a partly known one adds its known part and counts as unknown too, so the total is a
 * lower bound whenever `unknown` is above zero.
 */
export function summarizeExtras(rows: readonly IncludedRow[]): {
  count: number;
  knownMinor: number;
  unknown: number;
} {
  let count = 0;
  let knownMinor = 0;
  let unknown = 0;
  for (const r of rows) {
    if (!r.price) continue;
    count += 1;
    if (r.price.state !== "unknown") knownMinor += r.price.amountMinor;
    if (r.price.state !== "known") unknown += 1;
  }
  return { count, knownMinor, unknown };
}

/** Counts for the tab label and a one-line summary. */
export function summarizeIncluded(rows: readonly IncludedRow[]): {
  set: number;
  covered: number;
  unconfirmed: number;
} {
  return {
    set: rows.filter((r) => r.status !== null).length,
    covered: rows.filter((r) => isCovering(r.status)).length,
    unconfirmed: rows.filter((r) => r.unconfirmed).length,
  };
}
