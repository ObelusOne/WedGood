import { reservePercentText } from "./input";
import type { BudgetSummary } from "./summary";

/**
 * "Where you stand" in words (RD-06C): forecast, reserve, paid, confirmed outstanding and what is
 * still unknown, kept apart. Pure: Money, Budget and Bookings render these same lines from the same
 * summary, so the figures cannot disagree between pages. Nothing here changes forecast math.
 *
 * - The forecast is a lower bound while any cost has no amount ("At least").
 * - The reserve is a plan inside the forecast, never money owed.
 * - Paid is what was recorded, payments minus refunds. A record is not a transfer.
 * - Confirmed outstanding never includes an unconfirmed cancellation (RD-01A): that allowance is
 *   listed under unknowns as held in the forecast, not owed.
 */

export type StandingKey = "forecast" | "reserve" | "paid" | "outstanding";
export type StandingFigure = { key: StandingKey; label: string; value: string; note: string };
export type StandingUnknown = { key: "costs" | "cancellations"; text: string };

export type Standing = {
  figures: StandingFigure[];
  unknowns: StandingUnknown[];
};

type Input = Pick<
  BudgetSummary,
  | "targetMinor"
  | "forecastMinor"
  | "headroomMinor"
  | "incomplete"
  | "unknownItemCount"
  | "reserveBp"
  | "reserveMinor"
  | "committedMinor"
  | "netPaidMinor"
  | "outstandingMinor"
  | "overpaidMinor"
  | "invoicedUnpaidMinor"
  | "unconfirmedCancellationMinor"
  | "unconfirmedCancellationCount"
>;

export function moneyStanding(s: Input, money: (minor: number) => string): Standing {
  const atLeast = s.incomplete ? "At least " : "";
  const target =
    s.headroomMinor === null
      ? "No budget target set."
      : s.headroomMinor >= 0
        ? `${s.incomplete ? "At most " : ""}${money(s.headroomMinor)} below your ${money(s.targetMinor ?? 0)} target.`
        : `Over your ${money(s.targetMinor ?? 0)} target by ${s.incomplete ? "at least " : ""}${money(-s.headroomMinor)}.`;

  const owedNotes = [
    s.invoicedUnpaidMinor > 0 ? `${money(s.invoicedUnpaidMinor)} of it invoiced.` : null,
    s.overpaidMinor > 0 ? `Overpaid by ${money(s.overpaidMinor)} on a booking.` : null,
  ].filter((n): n is string => n !== null);

  const unknowns: StandingUnknown[] = [];
  if (s.unknownItemCount > 0) {
    unknowns.push({
      key: "costs",
      text: `${s.unknownItemCount} ${s.unknownItemCount === 1 ? "cost has" : "costs have"} no amount yet, so the forecast is a lower bound.`,
    });
  }
  if (s.unconfirmedCancellationCount > 0) {
    unknowns.push({
      key: "cancellations",
      text: `Cancellation amount not confirmed: ${money(s.unconfirmedCancellationMinor)} is held in the forecast, not owed.`,
    });
  }

  return {
    figures: [
      {
        key: "forecast",
        label: "Forecast",
        value: `${atLeast}${money(s.forecastMinor)}`,
        note: target,
      },
      {
        key: "reserve",
        label: "Reserve",
        value: money(s.reserveMinor),
        note:
          s.reserveBp === null
            ? "None planned."
            : `${reservePercentText(s.reserveBp)}% of planned costs, inside the forecast. Not money owed.`,
      },
      {
        key: "paid",
        label: "Paid so far",
        value: money(s.netPaidMinor),
        note: "Payments minus refunds, as recorded.",
      },
      {
        key: "outstanding",
        label: "Confirmed outstanding",
        value: money(s.outstandingMinor),
        note:
          owedNotes.length > 0
            ? owedNotes.join(" ")
            : s.committedMinor === 0 && s.netPaidMinor === 0
              ? "Nothing booked or paid yet."
              : "Still to pay on confirmed amounts.",
      },
    ],
    unknowns,
  };
}
