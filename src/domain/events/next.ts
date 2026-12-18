import { isDateOnly, type DateOnly } from "@/domain/dates/date-only";

/**
 * The next wedding event on or after today: the earliest dated event, ties broken by name and then
 * id so the answer never flickers. Undated events and past ones are left out. Pure; `today` is
 * today in the wedding's time zone.
 */
export function nextEvent<T extends { id: string; name: string; localDate: string | null }>(
  events: readonly T[],
  today: DateOnly,
): T | null {
  let next: { event: T; date: string } | null = null;
  for (const event of events) {
    const date = event.localDate;
    if (!date || !isDateOnly(date) || date < today) continue;
    if (
      !next ||
      date < next.date ||
      (date === next.date &&
        (event.name < next.event.name ||
          (event.name === next.event.name && event.id < next.event.id)))
    ) {
      next = { event, date };
    }
  }
  return next?.event ?? null;
}
