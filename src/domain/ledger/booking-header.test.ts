import { describe, expect, it } from "vitest";
import { bookingHeader, type BookingHeaderInput } from "./booking-header";
import { cancellationOutcome } from "./cancellation";

const money = (minor: number) => `$${(minor / 100).toFixed(2)}`;
const base: BookingHeaderInput = {
  status: "active",
  canEdit: true,
  contractMinor: 1_000_000,
  netPaidMinor: 0,
  overdueMinor: 0,
  cancellation: null,
  hasReplacement: false,
  format: money,
};
const cancelled = (owedMinor: number | null, paidMinor: number) => ({
  ...base,
  status: "cancelled" as const,
  netPaidMinor: paidMinor,
  cancellation: cancellationOutcome({ contractMinor: 1_000_000, paidMinor, owedMinor }),
});
const texts = (h: ReturnType<typeof bookingHeader>) => h.alerts.map((a) => a.text);

describe("bookingHeader", () => {
  it("leads an active booking with Record a payment and keeps the rest in the menu", () => {
    const h = bookingHeader(base);
    expect(h.status).toEqual({ label: "Booked", tone: "confirmed" });
    expect(h.alerts).toEqual([]);
    expect(h.next).toBe("pay");
    expect(h.menu).toEqual([
      ["invoice", "refund", "amend"],
      ["cancel", "void"],
    ]);
  });

  it("names a past-due amount, paid in full and overpaid", () => {
    expect(texts(bookingHeader({ ...base, overdueMinor: 200_000, netPaidMinor: 100_000 }))).toEqual(
      ["Past due: $2000.00"],
    );
    expect(texts(bookingHeader({ ...base, netPaidMinor: 1_000_000 }))).toEqual(["Paid in full"]);
    expect(texts(bookingHeader({ ...base, netPaidMinor: 1_050_000 }))).toEqual([
      "Overpaid by $500.00",
    ]);
    // A zero contract is not "paid in full".
    expect(texts(bookingHeader({ ...base, contractMinor: 0 }))).toEqual([]);
  });

  it("gives a member without budget access no action and no menu", () => {
    for (const input of [
      { ...base, canEdit: false },
      { ...cancelled(null, 0), canEdit: false },
      { ...cancelled(100_000, 400_000), canEdit: false },
    ]) {
      const h = bookingHeader(input);
      expect(h.next).toBeNull();
      expect(h.menu).toEqual([]);
    }
    // The warnings stay visible to them.
    expect(texts(bookingHeader({ ...cancelled(null, 0), canEdit: false }))).toEqual([
      "Cancellation amount not confirmed",
    ]);
  });

  it("promotes Review cancellation while the amount is unknown, with no bill or refund", () => {
    for (const paid of [0, 400_000]) {
      const h = bookingHeader(cancelled(null, paid));
      expect(h.status.label).toBe("Cancelled");
      expect(texts(h)).toEqual(["Cancellation amount not confirmed"]);
      expect(h.next).toBe("review-cancellation");
      expect(h.menu).toEqual([["pay", "refund"]]);
      expect(texts(h).join(" ")).not.toMatch(/past due|paid in full|expected back|still to pay/i);
    }
  });

  it("leads a confirmed cancellation with the money still moving", () => {
    // Owed $1,000, paid $4,000: $3,000 expected back.
    const back = bookingHeader(cancelled(100_000, 400_000));
    expect(texts(back)).toEqual(["Expected back: $3000.00"]);
    expect(back.next).toBe("refund");
    expect(back.menu).toEqual([["review-cancellation", "pay"]]);
    // Owed $2,000, paid $500: pay the rest.
    const owe = bookingHeader(cancelled(200_000, 50_000));
    expect(texts(owe)).toEqual([]);
    expect(owe.next).toBe("pay");
    // Confirmed zero with nothing paid: settled, nothing promoted.
    const settled = bookingHeader(cancelled(0, 0));
    expect(settled.next).toBeNull();
    expect(settled.menu).toEqual([["review-cancellation", "pay", "refund"]]);
    // Confirmed zero with $4,000 paid: only then is a refund expected.
    expect(bookingHeader(cancelled(0, 400_000)).next).toBe("refund");
  });

  it("offers a replaced version only the way to the current one, and a mistake nothing", () => {
    const replaced = bookingHeader({ ...base, status: "superseded", hasReplacement: true });
    expect(replaced.status.label).toBe("Replaced by an amendment");
    expect(replaced.next).toBe("current");
    expect(replaced.menu).toEqual([]);
    expect(bookingHeader({ ...base, status: "superseded" }).next).toBeNull();

    const mistake = bookingHeader({ ...base, status: "voided", overdueMinor: 100 });
    expect(mistake.status.label).toBe("Entered by mistake");
    expect(mistake.alerts).toEqual([]);
    expect(mistake.next).toBeNull();
    expect(mistake.menu).toEqual([]);
  });
});
