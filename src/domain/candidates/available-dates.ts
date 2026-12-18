import {
  addDays,
  daysBetween,
  formatDateOnly,
  isDateOnly,
  parseDateOnly,
  type DateOnly,
} from "@/domain/dates/date-only";

/** The most dates one range may add; the database enforces the same limit per request. */
export const MAX_RANGE_DATES = 366;
/** The most dates one venue or vendor can hold. */
export const MAX_AVAILABLE_DATES = 1000;

const FIRST_DATE = "2000-01-01";
const LAST_DATE = "2100-12-31";

export type DateRangeResult =
  { ok: true; dates: DateOnly[] } | { ok: false; field: "from" | "to"; error: string };

/**
 * The individual calendar dates from `from` to `to`, both included. A blank `to` means just the one
 * date. Date-only values throughout: no time zone is involved, so no date can shift.
 */
export function expandDateRange(fromRaw: string, toRaw: string): DateRangeResult {
  const from = fromRaw.trim();
  const to = toRaw.trim();
  if (from === "") return { ok: false, field: "from", error: "Choose the first date." };
  if (!isDateOnly(from) || from < FIRST_DATE || from > LAST_DATE)
    return { ok: false, field: "from", error: "Enter a valid date." };
  if (to === "") return { ok: true, dates: [from] };
  if (!isDateOnly(to) || to < FIRST_DATE || to > LAST_DATE)
    return { ok: false, field: "to", error: "Enter a valid date." };
  if (to < from)
    return { ok: false, field: "to", error: "The last date can't be before the first." };
  const count = daysBetween(from, to) + 1;
  if (count > MAX_RANGE_DATES)
    return {
      ok: false,
      field: "to",
      error: `Add up to ${MAX_RANGE_DATES} days at a time. Choose an earlier last date.`,
    };
  return { ok: true, dates: Array.from({ length: count }, (_, i) => addDays(from, i)) };
}

export type MonthGroup = { key: string; label: string; dates: DateOnly[] };

/** Saved dates in date order, grouped by calendar month, with duplicates dropped. */
export function groupByMonth(dates: readonly string[]): MonthGroup[] {
  const groups: MonthGroup[] = [];
  for (const d of [...new Set(dates)].sort()) {
    if (!isDateOnly(d)) continue;
    const key = d.slice(0, 7);
    let group = groups.at(-1);
    if (!group || group.key !== key) {
      group = {
        key,
        label: formatDateOnly(parseDateOnly(d), "en-US", { month: "long", year: "numeric" }),
        dates: [],
      };
      groups.push(group);
    }
    group.dates.push(d);
  }
  return groups;
}
