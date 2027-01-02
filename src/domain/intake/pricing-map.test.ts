import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { Extraction } from "./extraction";
import { mapPricing } from "./pricing-map";
import { emptySavedState, planReview } from "./review";

const recorded = (name: string) =>
  structuredClone(
    (
      JSON.parse(
        readFileSync(
          join(process.cwd(), "tests", "fixtures", "intake", "recordings", `${name}.json`),
          "utf8",
        ),
      ) as { output: Extraction }
    ).output,
  );

describe("mapping pricing to the cost types", () => {
  it("maps fixed, quantity and included lines into the review screen's quote", () => {
    const { quotes, notes } = mapPricing(recorded("photographer-quote"), "USD");
    expect(quotes).toHaveLength(1);
    const lines = quotes[0]!.lines;
    expect(lines[0]).toMatchObject({
      costMode: "fixed",
      amount: "4200",
      requirement: "required",
      need: "photography",
    });
    expect(lines[1]).toMatchObject({ amount: "600", requirement: "optional" });
    expect(lines[2]).toMatchObject({ costMode: "quantity", amount: "350", quantity: "" });
    expect(lines[3]).toMatchObject({ amount: "0.70" });
    expect(lines[4]).toMatchObject({ costMode: "included", includedIn: "0", amount: "" });
    expect(notes.map((n) => n.flag)).toEqual(["conditional"]);
  });

  it("keeps package options separate, each with its per-guest price and minimum", () => {
    const { quotes } = mapPricing(recorded("package-menu-3"), "USD");
    expect(quotes.map((q) => [q.title, q.lines[0]!.amount, q.lines[0]!.minQty])).toEqual([
      ["Silver", "95", "80"],
      ["Gold", "125", "80"],
      ["Platinum", "160", "80"],
    ]);
    expect(quotes[0]!.validUntil).toBe("2027-12-31");
  });

  it("flags tax on the service charge and percentages on different bases, never forcing them", () => {
    const { quotes, notes } = mapPricing(recorded("quote-plusplus"), "USD");
    expect(notes.map((n) => n.flag).sort()).toEqual(["percent_bases_differ", "percent_of_percent"]);
    const lines = quotes[0]!.lines;
    // The first percentage's base (food and drink: the dinner line) is kept.
    expect(lines.map((l) => l.percentBase)).toEqual(["yes", "no", "no", "no"]);
    expect(lines[2]).toMatchObject({ costMode: "percent", ratePercent: "22", amount: "" });
  });

  it("uses every required priced line for a percentage of the subtotal", () => {
    const e = recorded("quote-plusplus");
    const lines = e.options[0]!.lines;
    lines[2]!.percentOf = "subtotal";
    lines.splice(3, 1);
    const { quotes, notes } = mapPricing(e, "USD");
    expect(notes).toEqual([]);
    expect(quotes[0]!.lines.map((l) => l.percentBase)).toEqual(["yes", "yes", "no"]);
  });

  it("says so when food and drink has no tagged line to be charged on", () => {
    const e = recorded("quote-plusplus");
    e.options[0]!.lines[0]!.need = null;
    e.options[0]!.lines.splice(3, 1);
    expect(mapPricing(e, "USD").notes.map((n) => n.flag)).toEqual(["base_not_tagged"]);
  });

  it("maps nothing from another currency and says why", () => {
    const { quotes, notes } = mapPricing(recorded("quote-eur"), "USD");
    expect(quotes).toEqual([]);
    expect(notes.map((n) => n.flag)).toEqual(["other_currency"]);
    const e = recorded("quote-eur");
    e.pricingFlags = [];
    expect(mapPricing(e, "USD").notes[0]!.words).toMatch(
      /Prices are in EUR; your wedding uses USD/,
    );
  });

  it("leaves an unknown price blank, never zero, and the review screen accepts the result", () => {
    const { quotes } = mapPricing(recorded("phone-photo"), "USD");
    expect(quotes[0]!.lines[0]!.amount).toBe("");
    for (const name of ["photographer-quote", "package-menu-3", "quote-email", "caterer-prices"]) {
      const mapped = mapPricing(recorded(name), "USD");
      const result = planReview(
        {
          type: mapped.quotes.length > 1 ? "package_menu" : "quote",
          record: { mode: "new", kind: "vendor", category: "caterer", name: "Example" },
          facts: {},
          spaces: [],
          inclusions: [],
          quotes: mapped.quotes,
          useFile: [],
        },
        emptySavedState("vendor", "Example", "caterer"),
        "USD",
      );
      expect(result.ok, name).toBe(true);
    }
  });
});
