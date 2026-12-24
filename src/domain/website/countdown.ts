/**
 * The guest website's countdown (RF-04A). Pure: whole calendar days from "today" to the date the
 * couple chose to show. The public projection carries no time zone, so the caller passes the
 * visitor's own calendar date. Nothing is guessed: no date, a bad date or a past date is no text.
 */
import { daysBetween, isDateOnly } from "@/domain/dates/date-only";

/** "0 days" is the day itself; null when there is nothing honest to say. */
export function siteCountdownText(date: string | undefined, today: string | null): string | null {
  if (!date || !today || !isDateOnly(date) || !isDateOnly(today)) return null;
  const days = daysBetween(today, date);
  if (days < 0) return null;
  if (days === 0) return "Today is the day";
  return days === 1 ? "1 day to go" : `${days} days to go`;
}

/** A visitor's calendar date from their own clock, as YYYY-MM-DD. */
export function localDateOnly(now: Date): string {
  const y = String(now.getFullYear()).padStart(4, "0");
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}
