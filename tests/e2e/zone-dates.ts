import { addDays, todayInZone } from "../../src/domain/dates/date-only";

/** The zone `createWedding` (tests/integration/helpers.ts) gives a wedding unless a spec says otherwise. */
export const WEDDING_ZONE = "America/Chicago";

/**
 * The date-only string `days` from *today in the wedding's time zone*, which is the "today" the
 * app uses for overdue and countdown text. Plain UTC arithmetic is a day ahead for several hours
 * every evening, so "10 days overdue" became 9 in the app and failed the spec.
 */
export function daysFromToday(
  days: number,
  now: Date = new Date(),
  timeZone: string = WEDDING_ZONE,
): string {
  return addDays(todayInZone(timeZone, now), days);
}
