import { formatEventDateMedium } from "./event";

/**
 * The Events page's one-line summary (ADR-080 amendment, 2026-12-30): how many events, the days
 * they run across and how many have no date yet. Dates are date-only (YYYY-MM-DD), compared as text.
 */
export function eventsSummary(localDates: readonly (string | null)[]): string {
  const n = localDates.length;
  const dated = localDates
    .map((d) => (d ? formatEventDateMedium(d) && d : null))
    .filter((d): d is string => d !== null)
    .sort();
  const first = dated[0];
  const last = dated[dated.length - 1];
  const undated = n - dated.length;
  return [
    `${n} ${n === 1 ? "event" : "events"}`,
    first && last
      ? first === last
        ? formatEventDateMedium(first)
        : `${formatEventDateMedium(first)} to ${formatEventDateMedium(last)}`
      : null,
    undated > 0 && dated.length > 0 ? `${undated} without a date` : null,
    undated > 0 && dated.length === 0 ? (n === 1 ? "no date yet" : "no dates yet") : null,
  ]
    .filter(Boolean)
    .join(" · ");
}
