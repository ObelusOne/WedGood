import { cancellationOutcome } from "./cancellation";

/**
 * What recording a payment or refund on a booking would change, read from the unsaved form (RD-06C).
 * Advisory only: the server checks every figure again (a refund above what was paid is refused by
 * the database). A payment is a record of money that already moved: nothing is sent and no money
 * moves (docs/18-UX-COPY-AND-DEMO.md "Payment").
 *
 * A cancellation whose final amount is not confirmed has no "still to pay" and no "expected back"
 * (ADR-051, RD-01A), before or after the payment.
 */

export type PaymentTarget =
  | { status: "active"; contractMinor: number; netPaidMinor: number }
  | { status: "cancelled"; contractMinor: number; netPaidMinor: number; owedMinor: number | null };

export type PaymentDraft = { kind: "charge" | "refund"; amountMinor: number | null };

export type PaymentImpactItem = { id: string; tone: "warning" | "info"; text: string };

export const RECORD_ONLY = "This only records money that already moved. Nothing is sent.";

export function paymentImpact(
  target: PaymentTarget,
  draft: PaymentDraft,
  money: (minor: number) => string,
): PaymentImpactItem[] {
  const items: PaymentImpactItem[] = [];
  const amount = draft.amountMinor;
  if (amount === null) {
    return [
      { id: "amount", tone: "info", text: "Enter the amount to see what it changes." },
      { id: "record", tone: "info", text: RECORD_ONLY },
    ];
  }
  const before = target.netPaidMinor;
  const after = draft.kind === "charge" ? before + amount : before - amount;
  if (draft.kind === "refund" && amount > before) {
    items.push({
      id: "refund-over",
      tone: "warning",
      text: `That's more than the ${money(before)} recorded as paid, so it can't be saved. Check the amount.`,
    });
    items.push({ id: "record", tone: "info", text: RECORD_ONLY });
    return items;
  }
  items.push({
    id: "paid",
    tone: "info",
    text: `Paid so far: ${money(before)} → ${money(after)}.`,
  });

  if (target.status === "active") {
    const still = (paid: number) => Math.max(target.contractMinor - paid, 0);
    items.push({
      id: "still",
      tone: "info",
      text: `Still to pay: ${money(still(before))} → ${money(still(after))}.`,
    });
    if (after > target.contractMinor) {
      items.push({
        id: "over",
        tone: "warning",
        text: `Paid so far would be ${money(after - target.contractMinor)} more than the ${money(target.contractMinor)} contract. Check the amount, or amend the booking if the total changed.`,
      });
    }
  } else if (target.owedMinor === null) {
    items.push({
      id: "unconfirmed",
      tone: "info",
      text: "The cancellation amount isn't confirmed, so nothing is owed or expected back yet. Review the cancellation once you know it.",
    });
  } else {
    const was = cancellationOutcome({ ...target, paidMinor: before });
    const now = cancellationOutcome({ ...target, paidMinor: after });
    if (was.expectedBackMinor > 0 || now.expectedBackMinor > 0) {
      items.push({
        id: "back",
        tone: "info",
        text: `Expected back: ${money(was.expectedBackMinor)} → ${money(now.expectedBackMinor)}.`,
      });
    }
    if (was.stillToPayMinor > 0 || now.stillToPayMinor > 0) {
      items.push({
        id: "still",
        tone: "info",
        text: `Still to pay: ${money(was.stillToPayMinor)} → ${money(now.stillToPayMinor)}.`,
      });
    }
    if (draft.kind === "refund" && now.expectedBackMinor === 0 && now.stillToPayMinor > 0) {
      items.push({
        id: "refund-owed",
        tone: "warning",
        text: `After this refund you'd owe ${money(now.stillToPayMinor)} under the cancellation. Check the amount.`,
      });
    }
  }
  items.push({ id: "record", tone: "info", text: RECORD_ONLY });
  return items;
}
