import { describe, expect, test } from "vitest";
import type { FilterableCandidate } from "./filter";
import { capacityShortLabel, fitSummary, planningFit } from "./planning-fit";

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

  test("the most guests allowed limits capacity when it is lower than the seats", () => {
    const tooMany = planningFit({ ...venue, seatedCapacity: 1400, maxGuests: 36 }, targets);
    expect(tooMany).toMatchObject({ capacityShort: true, score: null });
    expect(tooMany.checks.find((c) => c.label === "Capacity")).toMatchObject({
      state: "miss",
      reason: "Allows up to 36 guests against a target of 100",
    });
    // A higher guest limit doesn't lift the seats, and a guest limit alone is still a figure.
    expect(planningFit({ ...venue, seatedCapacity: 99, maxGuests: 500 }, targets)).toMatchObject({
      capacityShort: true,
    });
    expect(
      planningFit({ ...venue, seatedCapacity: null, maxGuests: 120 }, targets).checks[1],
    ).toMatchObject({ label: "Capacity", state: "match" });
    expect(
      planningFit({ ...venue, seatedCapacity: null, maxGuests: null }, targets).checks[1],
    ).toMatchObject({ state: "unknown", reason: "No seated capacity or guest limit entered" });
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

describe("fit summary", () => {
  test("counts met checks against all of them and names the unknowns", () => {
    expect(fitSummary(planningFit(venue, targets))).toBe("Meets 3 of 3 checks");
    expect(fitSummary(planningFit({ ...venue, priceMinor: null }, targets))).toBe(
      "Meets 2 of 3 checks · 1 unknown",
    );
    expect(fitSummary(planningFit({ ...venue, priceMinor: 2_000_000 }, targets))).toBe(
      "Meets 2 of 3 checks",
    );
  });

  test("a capacity shortfall, nothing known and no targets each read plainly", () => {
    expect(fitSummary(planningFit({ ...venue, seatedCapacity: 50 }, targets))).toBe(
      "Below guest target",
    );
    expect(
      fitSummary(
        planningFit({ ...venue, location: null, seatedCapacity: null, priceMinor: null }, targets),
      ),
    ).toBe("Fit not known yet");
    expect(
      fitSummary(
        planningFit(venue, {
          targetGuestCount: null,
          targetBudgetMinor: null,
          baseCurrency: "CAD",
        }),
      ),
    ).toBeNull();
    expect(
      fitSummary(
        planningFit(venue, { targetGuestCount: 50, targetBudgetMinor: null, baseCurrency: "CAD" }),
      ),
    ).toBe("Meets 1 of 1 check");
  });
});

describe("an event's guest list as the headcount (ADR-076)", () => {
  const withFinal = { ...targets, targetGuestCount: 84, eventListName: "Reception" };

  test("names the event's list and its count in the capacity reason", () => {
    const fit = planningFit({ ...venue, seatedCapacity: 100 }, withFinal);
    expect(fit.headcountSource).toBe("event");
    expect(fit.checks.find((c) => c.label === "Capacity")).toMatchObject({
      state: "match",
      reason: "100 seats against the guest list for Reception: 84 guests",
    });
    const limited = planningFit({ ...venue, seatedCapacity: null, maxGuests: 80 }, withFinal);
    expect(limited.checks.find((c) => c.label === "Capacity")).toMatchObject({
      state: "miss",
      reason: "Allows up to 80 guests against the guest list for Reception: 84 guests",
    });
  });

  test("a shortfall against the event's list is named as such, not as the target", () => {
    const fit = planningFit({ ...venue, seatedCapacity: 83 }, withFinal);
    expect(fit).toMatchObject({ capacityShort: true, score: null });
    expect(capacityShortLabel(fit)).toBe("Below event's list");
    expect(fitSummary(fit)).toBe("Below event's list");
  });

  test("the guest target keeps its wording and its label", () => {
    const fit = planningFit({ ...venue, seatedCapacity: 99 }, targets);
    expect(fit.headcountSource).toBe("target");
    expect(capacityShortLabel(fit)).toBe("Below guest target");
    expect(fitSummary(fit)).toBe("Below guest target");
    expect(fit.checks.find((c) => c.label === "Capacity")?.reason).toBe(
      "99 seats against a target of 100 guests",
    );
  });

  test("a venue with no capacity entered is still unknown against an event's list", () => {
    const fit = planningFit({ ...venue, seatedCapacity: null, maxGuests: null }, withFinal);
    expect(fit.capacityShort).toBe(false);
    expect(fit.checks.find((c) => c.label === "Capacity")).toMatchObject({ state: "unknown" });
  });

  test("a list of one guest reads as one guest", () => {
    const fit = planningFit(venue, { ...withFinal, targetGuestCount: 1 });
    expect(fit.checks.find((c) => c.label === "Capacity")?.reason).toBe(
      "100 seats against the guest list for Reception: 1 guest",
    );
  });
});
