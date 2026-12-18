import type { IcsEntry } from "@/domain/calendar/ics";
import { formatMinor } from "@/domain/money/money";

export type DueRow = {
  id: string;
  bookingTitle: string;
  label: string | null;
  dueOn: string;
  currency: string;
  /** What recorded payments haven't covered yet; rows already covered are left out. */
  outstandingMinor: number;
};

/**
 * Payment due dates for the calendar download (FLOW-3): one all-day entry per scheduled payment not
 * yet covered. Amounts only for members who manage the budget; nothing else about the booking.
 */
export function paymentDueEntries(
  rows: readonly DueRow[],
  options: { showAmounts: boolean },
): IcsEntry[] {
  return rows
    .filter((r) => r.outstandingMinor > 0)
    .map((r) => ({
      kind: "allDay",
      uid: `payment-${r.id}@wedding-workspace`,
      title: `Payment due: ${r.label ? `${r.label} · ` : ""}${r.bookingTitle}`,
      date: r.dueOn,
      description: options.showAmounts
        ? `${formatMinor(r.outstandingMinor, r.currency)} still to pay. Recording a payment in the app doesn't move money.`
        : "From your payment schedule.",
      sequence: 0,
    }));
}
