import type { DateOnly } from "@/domain/dates/date-only";

/**
 * What is due next across the active bookings (RD-06C, docs/04-UX-FLOWS.md "Money: next due item").
 * Pure. Only confirmed obligations appear: schedule rows of active bookings with an uncovered part.
 * A cancelled booking has no schedule here, so an unconfirmed cancellation amount is never "due"
 * (ADR-051, RD-01A). A schedule is a plan, never proof of payment, and nothing here moves money.
 */

export type DueRow = {
  id: string;
  commitmentId: string;
  bookingTitle: string;
  dueOn: DateOnly;
  label: string | null;
  /** What recorded payments leave uncovered on this row. */
  outstandingMinor: number;
  /** Past its due date and not covered. */
  overdue: boolean;
};

export type PaymentsDue = {
  /** The one payment to lead with: the earliest past-due one, else the earliest upcoming one. */
  next: DueRow | null;
  /** The following rows in the same order, up to the limit. */
  following: DueRow[];
  /** Every uncovered row. */
  count: number;
  overdueCount: number;
  overdueMinor: number;
};

/** Earliest due first (past due comes first by date); ties by booking name, then id, for stability. */
const order = (a: DueRow, b: DueRow) =>
  a.dueOn.localeCompare(b.dueOn) ||
  a.bookingTitle.localeCompare(b.bookingTitle) ||
  a.id.localeCompare(b.id);

export function paymentsDue(rows: readonly DueRow[], following = 2): PaymentsDue {
  const open = rows.filter((r) => r.outstandingMinor > 0).sort(order);
  const overdue = open.filter((r) => r.overdue);
  const [next = null, ...rest] = [...overdue, ...open.filter((r) => !r.overdue)];
  return {
    next,
    following: rest.slice(0, Math.max(following, 0)),
    count: open.length,
    overdueCount: overdue.length,
    overdueMinor: overdue.reduce((sum, r) => sum + r.outstandingMinor, 0),
  };
}
