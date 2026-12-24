import { describe, expect, it } from "vitest";
import { parseDateOnly as d, type DateOnly } from "@/domain/dates/date-only";
import { formatMinor } from "@/domain/money/money";
import { reviewBooking, type BookingDraft } from "./booking-review";

const fmt = { money: (n: number) => formatMinor(n, "USD"), date: (x: DateOnly) => String(x) };
const ctx = { today: d("2026-12-17"), quoteMinor: null };
const venueFee = { label: "Venue · Venue fee", amountMinor: null, paidMinor: 0 };
const base: BookingDraft = {
  amountMinor: 1_000_000,
  cover: { mode: "existing", costs: [venueFee] },
  installments: [],
  scheduleIncomplete: false,
  depositMinor: null,
  depositOn: null,
};
const ids = (r: ReturnType<typeof reviewBooking>, tone: "warning" | "info") =>
  r.checks.filter((c) => c.tone === tone).map((c) => c.id);

describe("reviewBooking", () => {
  it("one planned cost with a blank amount covers the whole total", () => {
    const r = reviewBooking(base, ctx, fmt);
    expect(r.warnings).toBe(0);
    expect(r.lines).toEqual({
      agreement: "$10,000.00 total",
      budget: "Replaces Venue · Venue fee",
      schedule: "No due dates",
    });
    expect(r.paidMinor).toBe(0);
    expect(r.stillToPayMinor).toBe(1_000_000);
    expect(ids(r, "info")).toEqual(["cover", "schedule"]);
  });

  it("flags a missing total, no chosen cost and a split that doesn't add up", () => {
    expect(
      ids(
        reviewBooking(
          { ...base, amountMinor: null, cover: { mode: "existing", costs: [] } },
          ctx,
          fmt,
        ),
        "warning",
      ),
    ).toEqual(["total", "cover"]);
    const split = reviewBooking(
      {
        ...base,
        cover: {
          mode: "existing",
          costs: [
            { ...venueFee, amountMinor: 600_000 },
            { label: "Venue · Bar", amountMinor: 300_000, paidMinor: 0 },
          ],
        },
      },
      ctx,
      fmt,
    );
    expect(split.lines.budget).toBe("Split across 2 costs");
    expect(split.checks.find((c) => c.id === "cover-sum")?.text).toBe(
      "The costs you chose add up to $9,000.00, but the total is $10,000.00.",
    );
    const blank = reviewBooking(
      {
        ...base,
        cover: {
          mode: "existing",
          costs: [venueFee, { label: "Venue · Bar", amountMinor: 300_000, paidMinor: 0 }],
        },
      },
      ctx,
      fmt,
    );
    expect(ids(blank, "warning")).toEqual(["cover-blank"]);
  });

  it("names the difference from a quote's total", () => {
    const r = reviewBooking(
      { ...base, amountMinor: 1_050_000 },
      { ...ctx, quoteMinor: 1_000_000 },
      fmt,
    );
    expect(r.checks[0]).toEqual({
      id: "quote",
      tone: "info",
      text: "That's $500.00 more than the quote's $10,000.00. Use the figure in your contract.",
    });
    expect(reviewBooking(base, { ...ctx, quoteMinor: 1_000_000 }, fmt).checks[0]?.id).not.toBe(
      "quote",
    );
  });

  it("counts payments that move from the planned cost and a deposit, and warns of a double entry", () => {
    const r = reviewBooking(
      {
        ...base,
        cover: { mode: "existing", costs: [{ ...venueFee, paidMinor: 100_000 }] },
        installments: [
          { dueOn: d("2027-01-15"), amountMinor: 250_000, label: "Deposit" },
          { dueOn: d("2027-05-08"), amountMinor: 750_000, label: null },
        ],
        depositMinor: 100_000,
        depositOn: d("2026-12-17"),
      },
      ctx,
      fmt,
    );
    expect(r.movedMinor).toBe(100_000);
    expect(r.depositMinor).toBe(100_000);
    expect(r.paidMinor).toBe(200_000);
    expect(r.stillToPayMinor).toBe(800_000);
    // Paid amounts apply to the earliest due date first, as on the booking page.
    expect(r.nextDue).toEqual({ dueOn: d("2027-01-15"), amountMinor: 50_000, label: "Deposit" });
    expect(r.lines.schedule).toBe("2 due dates · $10,000.00 · $2,000.00 paid");
    expect(ids(r, "warning")).toEqual(["double"]);
    expect(r.checks.find((c) => c.id === "applied")?.text).toBe(
      "What you've paid counts toward the first due date.",
    );
    expect(r.checks.find((c) => c.id === "moved-Venue · Venue fee")?.text).toBe(
      "$1,000.00 already recorded on Venue · Venue fee moves to this booking.",
    );
  });

  it("a new cost, a paid deposit covering the first due date, and an overpayment", () => {
    const r = reviewBooking(
      {
        ...base,
        amountMinor: 400_000,
        cover: { mode: "new", name: "Lens & Light", category: "Photography and video" },
        installments: [
          { dueOn: d("2027-03-01"), amountMinor: 50_000, label: null },
          { dueOn: d("2027-06-01"), amountMinor: 350_000, label: null },
        ],
        depositMinor: 50_000,
        depositOn: d("2026-12-10"),
      },
      ctx,
      fmt,
    );
    expect(r.lines.budget).toBe("New cost in Photography and video");
    expect(r.warnings).toBe(0);
    expect(r.checks.find((c) => c.id === "applied")?.text).toBe(
      "What you've paid covers the first due date.",
    );
    expect(r.nextDue).toEqual({ dueOn: d("2027-06-01"), amountMinor: 350_000, label: null });

    const over = reviewBooking({ ...base, amountMinor: 400_000, depositMinor: 500_000 }, ctx, fmt);
    expect(ids(over, "warning")).toContain("overpaid");
    expect(over.stillToPayMinor).toBe(0);
  });

  it("schedule: under, over, incomplete, and a past due date nothing covers", () => {
    const under = reviewBooking(
      { ...base, installments: [{ dueOn: d("2027-01-15"), amountMinor: 250_000, label: null }] },
      ctx,
      fmt,
    );
    expect(under.checks.find((c) => c.id === "schedule")?.text).toBe(
      "$7,500.00 of the total has no due date yet.",
    );
    const over = reviewBooking(
      { ...base, installments: [{ dueOn: d("2027-01-15"), amountMinor: 1_200_000, label: null }] },
      ctx,
      fmt,
    );
    expect(ids(over, "warning")).toEqual(["schedule"]);
    expect(ids(reviewBooking({ ...base, scheduleIncomplete: true }, ctx, fmt), "warning")).toEqual([
      "schedule-row",
    ]);
    const past = reviewBooking(
      {
        ...base,
        installments: [
          { dueOn: d("2026-12-01"), amountMinor: 250_000, label: "Deposit" },
          { dueOn: d("2026-12-17"), amountMinor: 750_000, label: null },
        ],
      },
      ctx,
      fmt,
    );
    // Due today isn't late; only the earlier date is.
    expect(ids(past, "warning")).toEqual(["overdue-0"]);
    expect(past.checks.find((c) => c.id === "overdue-0")?.text).toMatch(
      /^Deposit was due 2026-12-01/,
    );
  });

  describe("amending (RD-06C)", () => {
    const current = { contractMinor: 1_000_000, paidMinor: 250_000 };
    const amend = { ...ctx, current };

    it("reviews the change from the current version and keeps recorded payments", () => {
      const r = reviewBooking({ ...base, amountMinor: 1_100_000 }, amend, fmt);
      expect(r.currentMinor).toBe(1_000_000);
      expect(r.keptPaidMinor).toBe(250_000);
      expect(r.paidMinor).toBe(250_000);
      expect(r.stillToPayMinor).toBe(850_000);
      expect(r.warnings).toBe(0);
      const text = Object.fromEntries(r.checks.map((c) => [c.id, c.text]));
      expect(text.change).toBe("The total changes from $10,000.00 to $11,000.00, $1,000.00 more.");
      expect(text.kept).toBe(
        "The $2,500.00 you've recorded as paid moves to the new version. No payment is changed.",
      );
      expect(text.still).toBe("Still to pay: $7,500.00 → $8,500.00.");
      expect(text.history).toMatch(/stays in the history/);
    });

    it("says when the total stays, and skips an unchanged still-to-pay", () => {
      const r = reviewBooking(base, amend, fmt);
      expect(r.checks.find((c) => c.id === "change")?.text).toBe("The total stays at $10,000.00.");
      expect(r.checks.some((c) => c.id === "still")).toBe(false);
    });

    it("warns when recorded payments would exceed a lower total", () => {
      const r = reviewBooking({ ...base, amountMinor: 200_000 }, amend, fmt);
      expect(ids(r, "warning")).toContain("overpaid");
      expect(r.stillToPayMinor).toBe(0);
    });

    it("applies recorded payments to the earliest due date and names a past-due one", () => {
      const r = reviewBooking(
        {
          ...base,
          installments: [
            { dueOn: d("2026-11-01"), amountMinor: 200_000, label: "Deposit" },
            { dueOn: d("2026-12-01"), amountMinor: 300_000, label: "Second" },
          ],
        },
        amend,
        fmt,
      );
      const overdue = r.checks.find((c) => c.id.startsWith("overdue-"));
      expect(overdue?.text).toMatch(/^Second was due .*Record the payment on the booking/);
      expect(r.nextDue).toEqual({ dueOn: "2026-12-01", amountMinor: 250_000, label: "Second" });
    });

    it("a new booking has no current version", () => {
      const r = reviewBooking(base, ctx, fmt);
      expect(r.currentMinor).toBeNull();
      expect(r.keptPaidMinor).toBe(0);
      expect(r.checks.some((c) => c.id === "history")).toBe(false);
    });
  });

  it("does not repeat the form's own note that nothing is sent and no money moves", () => {
    // The booking form says it once, under its fields (RF-08A); the review lines stay about figures.
    const r = reviewBooking(
      { ...base, depositMinor: 100_000, depositOn: d("2026-12-17") },
      ctx,
      fmt,
    );
    const current = { contractMinor: 900_000, paidMinor: 0 };
    const amended = reviewBooking(base, { ...ctx, current }, fmt);
    for (const check of [...r.checks, ...amended.checks]) {
      expect(check.text).not.toMatch(/nothing is sent|no money moves/i);
    }
    expect(r.checks.some((c) => c.id === "deposit")).toBe(true);
    expect(amended.checks.some((c) => c.id === "history")).toBe(true);
  });
});
