import { describe, expect, test } from "vitest";
import type { FilterableCandidate } from "./filter";
import { planningFit } from "./planning-fit";

const venue: FilterableCandidate = {
  kind: "venue",
  category: "venue",
  name: "Garden venue",
  location: "Baie-Saint-Paul, Québec",
  notes: null,
  pricingDisplay: null,
  priceMinor: 700_000,
  priceBasis: "total",
  priceCurrency: "CAD",
  seatedCapacity: 100,
  isFavorite: false,
};

const targets = {
  regions: "Québec\nSan José",
  targetGuestCount: 100,
  targetBudgetMinor: 1_000_000,
  baseCurrency: "CAD",
};

describe("planning fit", () => {
  test("matches saved evidence with region accents, exact capacity and price", () => {
    const fit = planningFit(venue, targets);
    expect(fit).toMatchObject({ known: 3, score: 100, capacityShort: false });
    expect(fit.checks.map(({ state }) => state)).toEqual(["match", "match", "match"]);
  });

  test("a capacity shortfall prevents a numeric score", () => {
    expect(planningFit({ ...venue, seatedCapacity: 99 }, targets)).toMatchObject({
      known: 3,
      score: null,
      capacityShort: true,
    });
  });

  test("vendor capacity is irrelevant and unmatched currency or price basis stays unknown", () => {
    const vendor = { ...venue, kind: "vendor" as const, location: null };
    expect(planningFit({ ...vendor, priceCurrency: "USD" }, targets)).toMatchObject({
      known: 0,
      score: null,
    });
    expect(
      planningFit({ ...vendor, priceBasis: "per_guest", location: "San José, CA" }, targets),
    ).toMatchObject({ known: 1, score: 100 });
  });

  test("does not match a region inside another word or claim fit with no targets", () => {
    expect(
      planningFit({ ...venue, location: "New Yorkshire" }, { ...targets, regions: "York" })
        .checks[0],
    ).toMatchObject({ state: "miss" });
    expect(
      planningFit(venue, { targetGuestCount: null, targetBudgetMinor: null, baseCurrency: "CAD" }),
    ).toMatchObject({ checks: [], known: 0, score: null });
  });

  describe("airport travel", () => {
    const airport = (minutes: number | null, limit = 60) =>
      planningFit(
        { ...venue, airportMinutes: minutes },
        {
          targetGuestCount: null,
          targetBudgetMinor: null,
          baseCurrency: "CAD",
          airportMinutes: limit,
        },
      );

    test("a trip within the limit matches, including exactly at it", () => {
      expect(airport(45).checks).toEqual([
        expect.objectContaining({ label: "Airport", state: "match" }),
      ]);
      expect(airport(60).checks[0]).toMatchObject({ state: "match" });
      expect(airport(45)).toMatchObject({ known: 1, score: 100 });
    });

    test("a longer trip misses, and an unentered one stays unknown rather than zero", () => {
      expect(airport(61).checks[0]).toMatchObject({ state: "miss" });
      expect(airport(61)).toMatchObject({ known: 1, score: 0 });
      expect(airport(null).checks[0]).toMatchObject({ state: "unknown" });
      expect(airport(null)).toMatchObject({ known: 0, score: null });
      // Zero minutes is a real answer, not "unknown".
      expect(airport(0).checks[0]).toMatchObject({ state: "match" });
    });

    test("is not checked without a limit, and never for vendors", () => {
      const noLimit = planningFit(
        { ...venue, airportMinutes: 500 },
        { targetGuestCount: null, targetBudgetMinor: null, baseCurrency: "CAD" },
      );
      expect(noLimit.checks).toEqual([]);
      const vendor = planningFit(
        { ...venue, kind: "vendor", airportMinutes: 500 },
        {
          targetGuestCount: null,
          targetBudgetMinor: null,
          baseCurrency: "CAD",
          airportMinutes: 60,
        },
      );
      expect(vendor.checks).toEqual([]);
    });
  });
});
