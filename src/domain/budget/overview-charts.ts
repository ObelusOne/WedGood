/**
 * Money overview's pictures (ADR-080 amendment, 2026-12-30). Pure: every amount is a field of
 * `summarizeBudget`, split only along lines the summary already draws, so a picture can never
 * disagree with "Where you stand" or count anything twice.
 *
 * - The forecast is signed bookings + not booked yet + the reserve, exactly.
 * - While a cost has no amount, "not booked yet" (and so the forecast) is a lower bound.
 * - Paid is what was recorded; still to pay is the confirmed outstanding amount. Neither is a
 *   transfer, and an unconfirmed cancellation is never counted as owed.
 */
import type { BudgetSummary, CategoryRow } from "./summary";

export type ForecastPartKey = "booked" | "planned" | "reserve";
export type ForecastPart = { key: ForecastPartKey; label: string; minor: number };

export type ForecastPicture = {
  /** In order; a part with nothing in it is left out, the reserve when none is planned. */
  parts: ForecastPart[];
  forecastMinor: number;
  targetMinor: number | null;
  /** The bar's full length: the larger of the forecast and the target, so both fit one scale. */
  scaleMinor: number;
  over: boolean;
  incomplete: boolean;
};

export const FORECAST_PART_LABELS: Record<ForecastPartKey, string> = {
  booked: "Signed bookings",
  planned: "Not booked yet",
  reserve: "Reserve",
};

type ForecastInput = Pick<
  BudgetSummary,
  | "committedMinor"
  | "uncommittedMinor"
  | "reserveMinor"
  | "reserveBp"
  | "forecastMinor"
  | "targetMinor"
  | "incomplete"
>;

/** Null when there is nothing to draw: no costs, nothing booked and no target. */
export function forecastPicture(s: ForecastInput): ForecastPicture | null {
  const target = s.targetMinor !== null && s.targetMinor > 0 ? s.targetMinor : null;
  const scale = Math.max(s.forecastMinor, target ?? 0);
  if (scale <= 0) return null;
  const parts: ForecastPart[] = [
    { key: "booked" as const, minor: s.committedMinor },
    { key: "planned" as const, minor: s.uncommittedMinor },
    ...(s.reserveBp !== null ? [{ key: "reserve" as const, minor: s.reserveMinor }] : []),
  ]
    .filter((p) => p.minor > 0)
    .map((p) => ({ ...p, label: FORECAST_PART_LABELS[p.key] }));
  return {
    parts,
    forecastMinor: s.forecastMinor,
    targetMinor: target,
    scaleMinor: scale,
    over: target !== null && s.forecastMinor > target,
    incomplete: s.incomplete,
  };
}

export type PaymentPicture = { paidMinor: number; owedMinor: number; percent: number };

/**
 * How far through paying: recorded payments against what is still confirmed to pay. Null when
 * nothing is paid or owed, so an empty bar never suggests a figure.
 */
export function paymentPicture(
  s: Pick<BudgetSummary, "netPaidMinor" | "outstandingMinor">,
): PaymentPicture | null {
  const paid = Math.max(0, s.netPaidMinor);
  const owed = Math.max(0, s.outstandingMinor);
  if (paid + owed === 0) return null;
  return { paidMinor: paid, owedMinor: owed, percent: (paid / (paid + owed)) * 100 };
}

export type CategoryBar = {
  id: string;
  name: string;
  bookedMinor: number;
  plannedMinor: number;
  /** Known part only while `unknown` > 0. */
  forecastMinor: number;
  unknown: number;
  /** How far the known forecast is past the category's own target; 0 when not. */
  overMinor: number;
};

/**
 * Where the money goes: categories with anything in them, largest first (ties by name), at most
 * `limit`, with how many more there are. A category of only unknown costs is kept, never $0.
 */
export function categoryBars(
  categories: readonly CategoryRow[],
  limit = 6,
): { bars: CategoryBar[]; more: number; maxMinor: number } {
  const shown = categories
    .filter((c) => c.forecastMinor > 0 || c.unknownItemCount > 0)
    .map((c) => ({
      id: c.id,
      name: c.name,
      bookedMinor: c.committedMinor,
      plannedMinor: c.expectedMinor,
      forecastMinor: c.forecastMinor,
      unknown: c.unknownItemCount,
      overMinor: c.overAllocationMinor,
    }))
    .sort((a, b) => b.forecastMinor - a.forecastMinor || a.name.localeCompare(b.name));
  const bars = shown.slice(0, Math.max(0, limit));
  return {
    bars,
    more: shown.length - bars.length,
    maxMinor: Math.max(0, ...bars.map((b) => b.forecastMinor)),
  };
}
