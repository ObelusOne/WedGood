import { describe, expect, it } from "vitest";
import { estimateHeadline, estimateQuote } from "./estimate";
import type { QuoteLinePlan } from "./review";

const line = (over: Partial<QuoteLinePlan>): QuoteLinePlan => ({
  description: "Cost",
  costMode: "fixed",
  amountMinor: null,
  quantity: null,
  minQty: null,
  maxQty: null,
  rateBp: null,
  percentBase: false,
  required: true,
  certainty: "quoted",
  evidence: null,
  need: null,
  includedIn: null,
  ...over,
});

const quote = [
  line({
    description: "Dinner",
    costMode: "per_guest",
    amountMinor: 14_500,
    minQty: 120,
    percentBase: true,
  }),
  line({ description: "Venue fee", amountMinor: 400_000 }),
  line({ description: "Service charge", costMode: "percent", rateBp: 2_200 }),
  line({ description: "Sales tax", costMode: "percent", rateBp: 800 }),
];

describe("a quote's estimate for the review card", () => {
  it("adds up the quote for the wedding's guests as the comparison would, saying how", () => {
    const e = estimateQuote(quote, 120, "USD");
    expect(e.complete).toBe(true);
    expect(estimateHeadline(e, "USD")).toBe("About $26,620");
    expect(e.lines.map((l) => [l.description, l.how, l.amountMinor])).toEqual([
      ["Dinner", "$145 × 120 guests", 1_740_000],
      ["Venue fee", "", 400_000],
      ["Service charge", "22% of Dinner", 382_800],
      ["Sales tax", "8% of Dinner", 139_200],
    ]);
  });

  it("charges the minimum for fewer guests, and says “at least” without a guest count", () => {
    expect(estimateQuote(quote, 90, "USD").lines[0]).toMatchObject({
      how: "$145 × 120 guests",
      amountMinor: 1_740_000,
    });
    const noCount = estimateQuote(quote, null, "USD");
    expect(noCount.complete).toBe(false);
    expect(estimateHeadline(noCount, "USD")).toBe("At least $4,000");
    expect(noCount.lines[0]).toMatchObject({ how: "$145 per guest", amountMinor: null });
  });

  it("never counts an unknown amount as zero, keeps add-ons apart, and names what covers a cost", () => {
    const e = estimateQuote(
      [
        line({ description: "Fee", amountMinor: 100_000 }),
        line({ description: "Cake", costMode: "included", includedIn: 0 }),
        line({ description: "Late bar", amountMinor: 50_000, required: false }),
        line({ description: "Lighting" }),
      ],
      120,
      "USD",
    );
    expect(e.complete).toBe(false);
    expect(e.totalMinor).toBe(100_000);
    expect(e.optionalMinor).toBe(50_000);
    expect(e.lines[1]).toMatchObject({ how: "Included in Fee" });
    expect(e.lines[3]).toMatchObject({ amountMinor: null });
  });
});
