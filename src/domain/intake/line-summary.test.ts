import { describe, expect, it } from "vitest";
import { lineSummary } from "./line-summary";
import type { RawQuoteLine } from "./review";

const line = (over: RawQuoteLine): RawQuoteLine => ({
  description: "",
  costMode: "fixed",
  amount: "",
  quantity: "",
  minQty: "",
  ratePercent: "",
  includedIn: "",
  requirement: "required",
  percentBase: "no",
  need: "",
  evidence: "",
  ...over,
});

describe("a cost as one line", () => {
  it("says each way of pricing in words, with the figure formatted", () => {
    expect(
      lineSummary(
        line({ description: "Dinner", costMode: "per_guest", amount: "145", minQty: "120" }),
        0,
        [],
        "USD",
      ),
    ).toEqual({
      title: "Dinner",
      figure: "$145 per guest, minimum 120 guests",
      tags: [],
      blank: false,
    });
    expect(
      lineSummary(line({ description: "Venue fee", amount: "4000" }), 1, [], "USD").figure,
    ).toBe("$4,000");
    expect(lineSummary(line({ description: "Fee", amount: "4000.50" }), 1, [], "USD").figure).toBe(
      "$4,000.50",
    );
    expect(
      lineSummary(
        line({ description: "Centerpieces", costMode: "quantity", amount: "85", quantity: "12" }),
        0,
        [],
        "USD",
      ).figure,
    ).toBe("$85 × 12");
    expect(
      lineSummary(line({ description: "Hours", costMode: "quantity", amount: "300" }), 0, [], "USD")
        .figure,
    ).toBe("$300 each");
    expect(lineSummary(line({ description: "Fee", amount: "4000" }), 0, [], "EUR").figure).toBe(
      "€4,000",
    );
  });

  it("says a blank figure is not given, never zero", () => {
    expect(lineSummary(line({ description: "Fee" }), 0, [], "USD").figure).toBe("Amount not given");
    expect(
      lineSummary(line({ description: "Dinner", costMode: "per_guest" }), 0, [], "USD").figure,
    ).toBe("Per guest, amount not given");
    expect(
      lineSummary(line({ description: "Tax", costMode: "percent" }), 0, [], "USD").figure,
    ).toBe("Percentage not given, with no cost marked for percentages to apply to");
  });

  it("names the costs a percentage is charged on, and says when there are none", () => {
    const lines = [
      line({ description: "Dinner", costMode: "per_guest", amount: "145", percentBase: "yes" }),
      line({ description: "Venue fee", amount: "4000" }),
      line({ description: "Bar", amount: "2000", percentBase: "yes" }),
      // An optional cost isn't a base, as in the comparison.
      line({ description: "Late bar", amount: "500", percentBase: "yes", requirement: "optional" }),
      line({ description: "Service charge", costMode: "percent", ratePercent: "22" }),
    ];
    expect(lineSummary(lines[4]!, 4, lines, "USD").figure).toBe("22% of Dinner and Bar");
    const three = [line({ amount: "10", percentBase: "yes" }), ...lines];
    expect(lineSummary(lines[4]!, 5, three, "USD").figure).toBe("22% of Cost 1, Dinner and Bar");
    const none = [line({ description: "Fee", amount: "4000" }), lines[4]!];
    expect(lineSummary(lines[4]!, 1, none, "USD").figure).toBe(
      "22%, with no cost marked for percentages to apply to",
    );
  });

  it("names the cost an included one is covered by", () => {
    const dinner = line({ description: "Dinner", costMode: "per_guest", amount: "145" });
    const cake = line({ description: "Cake cutting", costMode: "included", includedIn: "0" });
    expect(lineSummary(cake, 1, [dinner, cake], "USD").figure).toBe("Included in Dinner");
    const loose = line({ description: "Cake", costMode: "included" });
    expect(lineSummary(loose, 1, [dinner, loose], "USD").figure).toBe("Included in another cost");
    // Only a cost above it can cover it.
    const early = line({ description: "Cake", costMode: "included", includedIn: "1" });
    expect(lineSummary(early, 0, [early, dinner], "USD").figure).toBe("Included in another cost");
  });

  it("tags only what differs from a plain required cost", () => {
    expect(
      lineSummary(
        line({
          description: "Dinner",
          amount: "145",
          requirement: "optional",
          percentBase: "yes",
          need: "food",
        }),
        0,
        [],
        "USD",
      ).tags,
    ).toEqual(["Optional add-on", "Percentages apply", "Covers food"]);
    // Percentages never apply to a percentage itself.
    expect(
      lineSummary(
        line({ description: "Tax", costMode: "percent", ratePercent: "8", percentBase: "yes" }),
        0,
        [],
        "USD",
      ).tags,
    ).toEqual([]);
  });

  it("shows an amount that doesn't read as money as typed, and knows a new cost", () => {
    expect(lineSummary(line({ description: "Fee", amount: "about 4k" }), 0, [], "USD").figure).toBe(
      "about 4k",
    );
    expect(lineSummary(line({}), 2, [], "USD")).toEqual({
      title: "Cost 3",
      figure: "Amount not given",
      tags: [],
      blank: true,
    });
    expect(lineSummary(line({ amount: "50" }), 0, [], "USD").blank).toBe(false);
  });
});
