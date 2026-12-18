import { describe, expect, it } from "vitest";
import { apportion, summarizeBudget } from "@/domain/budget/summary";
import {
  cancellationOutcome,
  parseCancelInput,
  parseVoidReason,
  voidBlocker,
} from "./cancellation";

describe("parseCancelInput", () => {
  const allowed = new Set(["cost-1"]);
  it("takes a known amount, zero included, or 'not known yet', never a blank as zero", () => {
    expect(parseCancelInput({ owedMode: "known", owed: "2,500" }, "USD", allowed)).toEqual({
      ok: true,
      value: { owedMinor: 250_000, reason: "", archiveCostIds: [] },
    });
    expect(parseCancelInput({ owedMode: "known", owed: "0" }, "USD", allowed)).toMatchObject({
      ok: true,
      value: { owedMinor: 0 },
    });
    expect(parseCancelInput({ owedMode: "unknown", owed: "" }, "USD", allowed)).toMatchObject({
      ok: true,
      value: { owedMinor: null },
    });
    for (const raw of [{ owedMode: "known", owed: "" }, { owedMode: "known", owed: "-5" }, {}]) {
      expect(parseCancelInput(raw, "USD", allowed).ok, JSON.stringify(raw)).toBe(false);
    }
  });

  it("only archives costs it was offered", () => {
    expect(
      parseCancelInput({ owedMode: "unknown", archive: ["cost-1"] }, "USD", allowed),
    ).toMatchObject({ ok: true, value: { archiveCostIds: ["cost-1"] } });
    expect(parseCancelInput({ owedMode: "unknown", archive: ["other"] }, "USD", allowed).ok).toBe(
      false,
    );
  });
});

describe("parseVoidReason", () => {
  it("needs a short reason", () => {
    expect(parseVoidReason("  Wrong  vendor ")).toEqual({ ok: true, reason: "Wrong vendor" });
    expect(parseVoidReason(" ").ok).toBe(false);
    expect(parseVoidReason("x".repeat(201)).ok).toBe(false);
  });
});

describe("cancellationOutcome", () => {
  it("splits what is kept into still to pay and expected back", () => {
    expect(
      cancellationOutcome({ contractMinor: 10_000, paidMinor: 2_500, owedMinor: 2_500 }),
    ).toEqual({
      keptMinor: 2_500,
      known: true,
      unconfirmedMinor: 0,
      stillToPayMinor: 0,
      expectedBackMinor: 0,
    });
    expect(
      cancellationOutcome({ contractMinor: 10_000, paidMinor: 4_000, owedMinor: 1_000 }),
    ).toEqual({
      keptMinor: 1_000,
      known: true,
      unconfirmedMinor: 0,
      stillToPayMinor: 0,
      expectedBackMinor: 3_000,
    });
    expect(cancellationOutcome({ contractMinor: 10_000, paidMinor: 0, owedMinor: 500 })).toEqual({
      keptMinor: 500,
      known: true,
      unconfirmedMinor: 0,
      stillToPayMinor: 500,
      expectedBackMinor: 0,
    });
  });

  it("holds the whole contract while the amount isn't known, and invents no bill or refund (RD-01A)", () => {
    for (const paidMinor of [0, 400_000]) {
      expect(cancellationOutcome({ contractMinor: 1_000_000, paidMinor, owedMinor: null })).toEqual(
        {
          keptMinor: 1_000_000,
          known: false,
          unconfirmedMinor: 1_000_000,
          stillToPayMinor: 0,
          expectedBackMinor: 0,
        },
      );
    }
  });

  it("tells a confirmed zero from unknown: only the paid case expects money back", () => {
    expect(cancellationOutcome({ contractMinor: 1_000_000, paidMinor: 0, owedMinor: 0 })).toEqual({
      keptMinor: 0,
      known: true,
      unconfirmedMinor: 0,
      stillToPayMinor: 0,
      expectedBackMinor: 0,
    });
    expect(
      cancellationOutcome({ contractMinor: 1_000_000, paidMinor: 400_000, owedMinor: 0 }),
    ).toMatchObject({ known: true, expectedBackMinor: 400_000, stillToPayMinor: 0 });
  });
});

describe("voidBlocker", () => {
  it("allows undo only when nothing on the booking still counts", () => {
    expect(voidBlocker({ livePayments: 0, liveInvoices: 0 })).toBeNull();
    expect(voidBlocker({ livePayments: 1, liveInvoices: 0 })).toMatch(/payments/);
    expect(voidBlocker({ livePayments: 0, liveInvoices: 2 })).toMatch(/invoices/);
  });
});

describe("cancelled bookings in the budget", () => {
  const base = {
    targetMinor: null,
    reserveBp: null,
    guestCount: null,
    categories: [{ id: "cat", name: "Venue", allocationMinor: null }],
    items: [
      {
        id: "item",
        categoryId: "cat",
        name: "Venue fee",
        costMode: "fixed" as const,
        amountMinor: 900_000,
        quantity: null,
        minQty: null,
      },
    ],
  };

  it("keeps the kept amount and every payment, and frees the cost for a new booking", () => {
    const s = summarizeBudget({
      ...base,
      commitments: [{ id: "c1", amountMinor: 1_000_000, status: "cancelled" }],
      allocations: [],
      payments: [
        { id: "p", commitmentId: "c1", budgetItemId: null, kind: "charge", amountMinor: 250_000 },
      ],
      cancelled: [
        {
          id: "c1",
          keptMinor: 250_000,
          known: true,
          categoryShares: [{ categoryId: "cat", amountMinor: 250_000 }],
        },
      ],
    });
    expect(s.committedMinor).toBe(250_000);
    expect(s.cancelledKeptMinor).toBe(250_000);
    expect(s.netPaidMinor).toBe(250_000);
    expect(s.outstandingMinor).toBe(0);
    // The planned cost counts again, for the replacement.
    expect(s.uncommittedMinor).toBe(900_000);
    expect(s.forecastMinor).toBe(1_150_000);
    expect(s.categories[0]?.committedMinor).toBe(250_000);
  });

  it("shows money expected back as overpaid when the vendor keeps less than was paid", () => {
    const s = summarizeBudget({
      ...base,
      commitments: [],
      payments: [
        { id: "p", commitmentId: "c1", budgetItemId: null, kind: "charge", amountMinor: 400_000 },
      ],
      cancelled: [{ id: "c1", keptMinor: 100_000, known: true, categoryShares: [] }],
    });
    expect(s.overpaidMinor).toBe(300_000);
    expect(s.unconfirmedCancellationCount).toBe(0);
  });

  // The RD-01A table in docs/20-UX-IMPLEMENTATION-PLAN.md.
  const charge = (id: string, commitmentId: string, amountMinor: number) => ({
    id,
    commitmentId,
    budgetItemId: null,
    kind: "charge" as const,
    amountMinor,
  });
  const unknown10k = {
    id: "u",
    keptMinor: 1_000_000,
    known: false,
    categoryShares: [{ categoryId: "cat", amountMinor: 1_000_000 }],
  };

  it.each([0, 400_000])(
    "an unknown $10,000 cancellation with %i paid: forecast once, actual paid, no bill",
    (paid) => {
      const s = summarizeBudget({
        ...base,
        items: [],
        commitments: [],
        payments: paid > 0 ? [charge("p", "u", paid)] : [],
        cancelled: [unknown10k],
      });
      expect(s.committedMinor).toBe(1_000_000);
      expect(s.forecastMinor).toBe(1_000_000);
      expect(s.categories[0]?.committedMinor).toBe(1_000_000);
      expect(s.netPaidMinor).toBe(paid);
      expect(s.outstandingMinor).toBe(0);
      expect(s.overpaidMinor).toBe(0);
      expect(s.unconfirmedCancellationMinor).toBe(1_000_000);
      expect(s.unconfirmedCancellationCount).toBe(1);
    },
  );

  it("a confirmed $1,000 with $4,000 paid expects $3,000 back until a refund is recorded", () => {
    const one = { id: "k", keptMinor: 100_000, known: true, categoryShares: [] };
    const before = summarizeBudget({
      ...base,
      items: [],
      payments: [charge("p", "k", 400_000)],
      cancelled: [one],
    });
    expect(before.overpaidMinor).toBe(300_000);
    expect(before.outstandingMinor).toBe(0);
    const after = summarizeBudget({
      ...base,
      items: [],
      payments: [
        charge("p", "k", 400_000),
        { id: "r", commitmentId: "k", budgetItemId: null, kind: "refund", amountMinor: 300_000 },
      ],
      cancelled: [one],
    });
    expect(after.overpaidMinor).toBe(0);
    expect(after.netPaidMinor).toBe(100_000);
  });

  it("mixed: keeps $2,300 confirmed outstanding apart from an unresolved amount, no netting", () => {
    const s = summarizeBudget({
      ...base,
      items: [],
      commitments: [{ id: "a", amountMinor: 80_000, status: "active" }],
      payments: [
        charge("p1", "k", 50_000),
        charge("p2", "u", 400_000),
        // Overpaid on another confirmed cancellation: money back is not netted against what is owed.
        charge("p3", "z", 50_000),
      ],
      cancelled: [
        { id: "k", keptMinor: 200_000, known: true, categoryShares: [] },
        { id: "z", keptMinor: 0, known: true, categoryShares: [] },
        unknown10k,
      ],
    });
    expect(s.outstandingMinor).toBe(230_000);
    expect(s.overpaidMinor).toBe(50_000);
    expect(s.unconfirmedCancellationMinor).toBe(1_000_000);
    expect(s.committedMinor).toBe(80_000 + 200_000 + 1_000_000);
    expect(s.netPaidMinor).toBe(500_000);
  });

  it("leaves mistaken and superseded bookings out of current totals", () => {
    const s = summarizeBudget({
      ...base,
      items: [],
      commitments: [
        { id: "old", amountMinor: 500_000, status: "superseded" },
        { id: "oops", amountMinor: 700_000, status: "voided" },
        { id: "new", amountMinor: 600_000, status: "active" },
      ],
      payments: [charge("p", "old", 100_000)],
    });
    expect(s.committedMinor).toBe(600_000);
    expect(s.outstandingMinor).toBe(600_000);
    expect(s.unconfirmedCancellationCount).toBe(0);
  });
});

describe("apportion", () => {
  it("splits exactly, giving remainders to the largest fractions", () => {
    expect(apportion(100, [1, 1, 1])).toEqual([34, 33, 33]);
    expect(apportion(250_000, [600_000, 400_000])).toEqual([150_000, 100_000]);
    expect(apportion(5, [])).toEqual([]);
    expect(apportion(5, [0, 0])).toEqual([0, 0]);
  });
});
