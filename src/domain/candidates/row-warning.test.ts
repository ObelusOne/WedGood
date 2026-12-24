import { describe, expect, it } from "vitest";
import { planningFit, type PlanningFitTargets } from "./planning-fit";
import { rowWarning } from "./row-warning";

const targets: PlanningFitTargets = {
  targetGuestCount: 120,
  targetBudgetMinor: 3_000_000,
  baseCurrency: "USD",
};
type Venue = {
  kind: "venue";
  location: string;
  placeText: string | null;
  seatedCapacity: number | null;
  maxGuests: number | null;
  airportMinutes: number | null;
  priceMinor: number | null;
  priceBasis: "total";
  priceCurrency: string;
  availability: "available" | "limited" | "unavailable" | null;
};
const venue: Venue = {
  kind: "venue",
  location: "Napa",
  placeText: null,
  seatedCapacity: 150,
  maxGuests: null,
  airportMinutes: null,
  priceMinor: 2_000_000,
  priceBasis: "total",
  priceCurrency: "USD",
  availability: "available",
};
const fitOf = (over: Partial<Venue> = {}, t: PlanningFitTargets = targets) =>
  planningFit({ ...venue, ...over } as never, t);

describe("rowWarning", () => {
  it("is empty when everything known is fine", () => {
    expect(rowWarning(venue, fitOf())).toBeNull();
  });

  it("names a capacity shortfall first, ahead of availability and price", () => {
    const over = {
      seatedCapacity: 80,
      availability: "unavailable" as const,
      priceMinor: 9_000_000,
    };
    expect(rowWarning({ ...venue, ...over }, fitOf(over))).toBe("Below guest target");
  });

  it("names an unavailable date before a price miss", () => {
    const over = { availability: "unavailable" as const, priceMinor: 9_000_000 };
    expect(rowWarning({ ...venue, ...over }, fitOf(over))).toBe("Not available");
  });

  it("names a price over the budget", () => {
    const over = { priceMinor: 9_000_000 };
    expect(rowWarning({ ...venue, ...over }, fitOf(over))).toBe("Over your budget");
  });

  it("names an airport trip over the limit", () => {
    const t = { ...targets, airportMinutes: 30 };
    const over = { airportMinutes: 75 };
    expect(rowWarning({ ...venue, ...over }, fitOf(over, t))).toBe("Far from the airport");
  });

  it("names a region that does not match", () => {
    const t = { ...targets, regions: "Sonoma" };
    expect(rowWarning(venue, fitOf({}, t))).toBe("Outside your regions");
  });

  it("reports limited availability only when nothing worse is known", () => {
    const over = { availability: "limited" as const };
    expect(rowWarning({ ...venue, ...over }, fitOf(over))).toBe("Limited availability");
    const worse = { availability: "limited" as const, priceMinor: 9_000_000 };
    expect(rowWarning({ ...venue, ...worse }, fitOf(worse))).toBe("Over your budget");
  });

  it("never turns an unknown into a warning", () => {
    const over = { seatedCapacity: null, priceMinor: null, availability: null };
    expect(rowWarning({ ...venue, ...over }, fitOf(over))).toBeNull();
  });
});
