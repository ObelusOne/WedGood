/**
 * Pricing from a read file, mapped to the existing cost types (INTAKE-5, ADR-082).
 *
 * Fixed amounts, per-guest prices with a minimum, quantity × unit, included lines and percentages
 * of a stated base become the review screen's quote lines. Shapes the cost types can't hold are
 * flagged, never forced: seasonal tables, tiers, "starting at", ranges, other currencies and
 * conditions come from the reader; a percentage whose base differs from another percentage's, or
 * that is charged on another percentage (tax on the service charge), is flagged here. Package
 * options stay separate quotes; nothing here adds them together.
 */
import type { RawQuote, RawQuoteLine } from "./review";
import type { Extraction, ExtractedLine, ExtractedOption, PricingFlag } from "./extraction";
import { minorToMajorInput } from "@/domain/wedding/settings";

export type MappingFlag =
  PricingFlag | "percent_bases_differ" | "percent_of_percent" | "base_not_tagged";

export type PricingNote = { option: number | null; flag: MappingFlag; words: string };

export type MappedPricing = { quotes: RawQuote[]; notes: PricingNote[] };

const MAPPING_WORDS: Record<Exclude<MappingFlag, PricingFlag>, string> = {
  percent_bases_differ:
    "Two percentages are charged on different costs. The quote keeps one base for both; check them.",
  percent_of_percent:
    "A percentage is charged on another percentage (such as tax on the service charge). Enter that part by hand.",
  base_not_tagged:
    "A percentage is charged on food and drink, but no cost here is tagged as food or bar. Choose its base.",
};

/** The lines a percentage line is charged on, as positions in its option. */
function baseOf(line: ExtractedLine, lines: readonly ExtractedLine[]): number[] {
  const priced = (i: number) =>
    lines[i]!.costMode !== "percent" && lines[i]!.costMode !== "included";
  switch (line.percentOf) {
    case "subtotal":
      return lines.map((_, i) => i).filter((i) => priced(i) && lines[i]!.required);
    case "food_and_drink":
      return lines
        .map((_, i) => i)
        .filter((i) => priced(i) && (lines[i]!.need === "food" || lines[i]!.need === "bar"));
    case "lines":
      return [...line.baseLines];
    default:
      return [];
  }
}

function mapOption(
  option: ExtractedOption,
  index: number,
  currency: string,
  notes: PricingNote[],
): RawQuote {
  const lines = option.lines;
  const percents = lines.filter((l) => l.costMode === "percent");
  // The app has one base per quote: the lines flagged "counts toward percentages".
  const bases = percents.map((l) => baseOf(l, lines));
  const base = new Set(bases[0] ?? []);
  const key = (b: number[]) => [...b].sort((x, y) => x - y).join(",");
  if (bases.some((b) => key(b) !== key(bases[0]!)))
    notes.push({
      option: index,
      flag: "percent_bases_differ",
      words: MAPPING_WORDS.percent_bases_differ,
    });
  if (
    percents.some(
      (l) => l.percentOf === "lines" && l.baseLines.some((b) => lines[b]?.costMode === "percent"),
    )
  )
    notes.push({
      option: index,
      flag: "percent_of_percent",
      words: MAPPING_WORDS.percent_of_percent,
    });
  if (percents.some((l) => l.percentOf === "food_and_drink") && bases.some((b) => b.length === 0))
    notes.push({ option: index, flag: "base_not_tagged", words: MAPPING_WORDS.base_not_tagged });

  const raw = lines.map((l, i): RawQuoteLine => ({
    description: l.description,
    costMode: l.costMode,
    amount:
      l.costMode === "percent" || l.costMode === "included"
        ? ""
        : minorToMajorInput(l.amountMinor, currency),
    quantity: l.quantity === null ? "" : String(l.quantity),
    minQty: l.minQty === null ? "" : String(l.minQty),
    ratePercent: l.rateBp === null ? "" : String(l.rateBp / 100),
    includedIn: l.includedIn === null ? "" : String(l.includedIn),
    requirement: l.required ? "required" : "optional",
    percentBase: base.has(i) && lines[i]!.costMode !== "percent" ? "yes" : "no",
    need: l.need ?? "",
    evidence: l.source?.quote ?? "",
  }));
  return {
    title: option.title.value ?? `Option ${index + 1}`,
    validUntil: option.validUntil.value ?? "",
    notes: "",
    lines: raw,
  };
}

/** The quotes a read file proposes, in the review screen's shape, with what couldn't be mapped. */
export function mapPricing(e: Extraction, weddingCurrency: string): MappedPricing {
  const notes: PricingNote[] = e.pricingFlags.map((f) => ({
    option: null,
    flag: f.kind,
    words: f.words,
  }));
  const currency = e.currency ?? weddingCurrency;
  if (currency !== weddingCurrency && !notes.some((n) => n.flag === "other_currency"))
    notes.push({
      option: null,
      flag: "other_currency",
      words: `Prices are in ${currency}; your wedding uses ${weddingCurrency}. They aren't converted.`,
    });
  // A quote in another currency isn't mapped into amounts: the couple decides how to enter it.
  if (currency !== weddingCurrency) return { quotes: [], notes };
  return { quotes: e.options.map((o, i) => mapOption(o, i, currency, notes)), notes };
}
