import type { CancellationOutcome } from "./cancellation";

/**
 * The head of a booking's page (RD-06A, docs/04-UX-FLOWS.md "Four reference screens" §4 and
 * "Action placement"): its status, the warnings that belong beside it, the one next action and the
 * commands kept in "More actions". Pure: the page renders it and the server re-checks every command.
 *
 * Nothing here invents money. A cancellation whose amount is not confirmed raises no "past due",
 * "paid in full", "still to pay" or "expected back" (RD-01A); only a confirmed amount does.
 */

export type BookingStatus = "active" | "cancelled" | "voided" | "superseded";
type Tone = "confirmed" | "pending" | "neutral";

export type BookingAlert = { key: string; text: string; tone: Tone };

export type BookingCommand =
  "pay" | "refund" | "invoice" | "review-cancellation" | "amend" | "cancel" | "void" | "current";

export type BookingHeader = {
  status: { label: string; tone: Tone };
  alerts: BookingAlert[];
  /** The one action shown beside the name, or null (a viewer, or nothing left to do). */
  next: BookingCommand | null;
  /** "More actions" groups: everyday commands, then the hard-to-reverse ones set apart. */
  menu: BookingCommand[][];
};

export type BookingHeaderInput = {
  status: BookingStatus;
  /** budget.manage: may record payments, invoices and change the booking. */
  canEdit: boolean;
  contractMinor: number;
  netPaidMinor: number;
  /** Uncovered part of installments past their due date (active bookings only). */
  overdueMinor: number;
  /** Set for a cancelled booking. */
  cancellation: CancellationOutcome | null;
  /** The amendment that replaced this version, if any. */
  hasReplacement: boolean;
  format: (minor: number) => string;
};

const STATUS: Record<BookingStatus, { label: string; tone: Tone }> = {
  active: { label: "Booked", tone: "confirmed" },
  cancelled: { label: "Cancelled", tone: "pending" },
  voided: { label: "Entered by mistake", tone: "neutral" },
  superseded: { label: "Replaced by an amendment", tone: "neutral" },
};

export function bookingHeader(input: BookingHeaderInput): BookingHeader {
  const { format: money } = input;
  const status = STATUS[input.status];

  if (input.status === "active") {
    const alerts: BookingAlert[] = [];
    if (input.overdueMinor > 0) {
      alerts.push({
        key: "overdue",
        text: `Past due: ${money(input.overdueMinor)}`,
        tone: "pending",
      });
    }
    const over = input.netPaidMinor - input.contractMinor;
    if (over > 0) {
      alerts.push({ key: "overpaid", text: `Overpaid by ${money(over)}`, tone: "pending" });
    } else if (over === 0 && input.contractMinor > 0) {
      alerts.push({ key: "paid", text: "Paid in full", tone: "confirmed" });
    }
    return {
      status,
      alerts,
      next: input.canEdit ? "pay" : null,
      menu: input.canEdit
        ? [
            ["invoice", "refund", "amend"],
            ["cancel", "void"],
          ]
        : [],
    };
  }

  if (input.status === "cancelled" && input.cancellation) {
    const c = input.cancellation;
    const alerts: BookingAlert[] = c.known
      ? c.expectedBackMinor > 0
        ? [{ key: "back", text: `Expected back: ${money(c.expectedBackMinor)}`, tone: "neutral" }]
        : []
      : [{ key: "unconfirmed", text: "Cancellation amount not confirmed", tone: "pending" }];
    // An unknown amount leads to reviewing the terms; a known one to the money still moving.
    const next: BookingCommand | null = !input.canEdit
      ? null
      : !c.known
        ? "review-cancellation"
        : c.expectedBackMinor > 0
          ? "refund"
          : c.stillToPayMinor > 0
            ? "pay"
            : null;
    const everyday: BookingCommand[] = ["review-cancellation", "pay", "refund"];
    return {
      status,
      alerts,
      next,
      menu: input.canEdit ? [everyday.filter((cmd) => cmd !== next)] : [],
    };
  }

  if (input.status === "superseded") {
    return {
      status,
      alerts: [],
      next: input.hasReplacement ? "current" : null,
      menu: [],
    };
  }

  // Entered by mistake: the page explains it in place of an action.
  return { status, alerts: [], next: null, menu: [] };
}
