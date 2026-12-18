import { describe, expect, it } from "vitest";
import { buildIcs } from "@/domain/calendar/ics";
import { paymentDueEntries, type DueRow } from "./calendar";

const row = (over: Partial<DueRow> = {}): DueRow => ({
  id: "r1",
  bookingTitle: "Garden House",
  label: "Deposit",
  dueOn: "2027-01-15",
  currency: "USD",
  outstandingMinor: 250_000,
  ...over,
});

describe("paymentDueEntries", () => {
  it("adds an all-day entry for each uncovered payment, with the amount for budget members", () => {
    const [entry] = paymentDueEntries([row(), row({ id: "r2", outstandingMinor: 0 })], {
      showAmounts: true,
    });
    expect(entry).toMatchObject({
      kind: "allDay",
      uid: "payment-r1@wedding-workspace",
      title: "Payment due: Deposit · Garden House",
      date: "2027-01-15",
    });
    expect(entry?.description).toContain("$2,500.00 still to pay");
    expect(paymentDueEntries([row({ outstandingMinor: 0 })], { showAmounts: true })).toEqual([]);
  });

  it("leaves amounts out for other members and still makes a valid calendar", () => {
    const entries = paymentDueEntries([row({ label: null })], { showAmounts: false });
    expect(entries[0]?.title).toBe("Payment due: Garden House");
    expect(entries[0]?.description).not.toMatch(/\$/);
    const ics = buildIcs(entries, { calendarName: "Test", now: new Date("2026-12-16T00:00:00Z") });
    expect(ics).toContain("DTSTART;VALUE=DATE:20270115");
    expect(ics).not.toContain("2,500");
  });
});
