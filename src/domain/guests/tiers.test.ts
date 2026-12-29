import { describe, expect, it } from "vitest";
import type { BudgetItem } from "@/domain/budget/summary";
import { eventFit, hasPriorities, perGuestEstimate, tierLevels, type TierGuest } from "./tiers";

const g = (priority: TierGuest["priority"], ageGroup: TierGuest["ageGroup"] = null): TierGuest => ({
  priority,
  ageGroup,
});

describe("tierLevels", () => {
  it("adds each tier to the ones before it, in tier order", () => {
    const levels = tierLevels([
      g("maybe", "adult"),
      g("must", "adult"),
      g("must", "child"),
      g("want", "adult"),
      g(null),
      g("want"),
    ]);
    expect(levels.map((l) => [l.label, l.added, l.guests])).toEqual([
      ["Must invite", 2, 2],
      ["+ Would like", 2, 4],
      ["+ If there's room", 1, 5],
      ["+ Not set", 1, 6],
    ]);
    expect(levels[1]).toMatchObject({ adults: 2, children: 1, ageUnknown: 1 });
    expect(levels[3]).toMatchObject({ adults: 3, children: 1, ageUnknown: 2 });
    expect(hasPriorities(levels)).toBe(true);
  });

  it("skips empty tiers, so the first level found is named without a plus", () => {
    const levels = tierLevels([g("want"), g("want"), g(null)]);
    expect(levels.map((l) => [l.tier, l.label, l.guests])).toEqual([
      ["want", "Would like", 2],
      ["none", "+ Not set", 3],
    ]);
  });

  it("has one level when nobody has a priority yet", () => {
    const levels = tierLevels([g(null, "adult"), g(null, "child")]);
    expect(levels).toEqual([
      {
        tier: "none",
        label: "No priority set",
        added: 2,
        guests: 2,
        adults: 1,
        children: 1,
        ageUnknown: 0,
      },
    ]);
    expect(hasPriorities(levels)).toBe(false);
  });

  it("has no levels for nobody", () => {
    expect(tierLevels([])).toEqual([]);
    expect(hasPriorities([])).toBe(false);
  });

  it("ends with only the tiers a filter left, still added up", () => {
    const levels = tierLevels([g("must"), g("maybe"), g("maybe")]);
    expect(levels.map((l) => [l.label, l.guests])).toEqual([
      ["Must invite", 1],
      ["+ If there's room", 3],
    ]);
  });
});

describe("eventFit", () => {
  it("fits, falls short and stays unknown without a capacity", () => {
    const rooms = [
      {
        eventId: "e1",
        eventName: "Reception",
        placeName: "Hall",
        capacity: { value: 100, source: "venue" as const },
      },
      {
        eventId: "e2",
        eventName: "Ceremony",
        placeName: "Garden",
        capacity: { value: 80, source: "event" as const },
      },
      { eventId: "e3", eventName: "Brunch", placeName: null, capacity: null },
    ];
    const fits = eventFit(100, rooms).map((r) => r.fit);
    expect(fits[0]).toEqual({ state: "fits", capacity: 100, planning: 100, spare: 0 });
    expect(fits[1]).toEqual({ state: "short", capacity: 80, planning: 100, shortBy: 20 });
    expect(fits[2]).toEqual({ state: "unknown", reason: "no_capacity" });
  });
});

describe("perGuestEstimate", () => {
  const item = (id: string, extra: Partial<BudgetItem> = {}): BudgetItem => ({
    id,
    categoryId: "c",
    name: id,
    costMode: "per_guest",
    amountMinor: 10_000,
    quantity: null,
    minQty: null,
    ...extra,
  });

  it("prices guest-target costs at the headcount with their minimum", () => {
    const items = [
      item("catering"),
      item("bar", { amountMinor: 2_500, minQty: 120 }),
      item("rentals", { countSource: "guest_target" }),
    ];
    expect(perGuestEstimate(items, new Set(), 100)).toEqual({
      totalMinor: 100 * 10_000 + 120 * 2_500 + 100 * 10_000,
      counted: 3,
      unknown: 0,
      booked: 0,
    });
  });

  it("leaves out booked, unpriced and differently counted costs, never as zero", () => {
    const items = [
      item("booked"),
      item("unpriced", { amountMinor: null }),
      item("rehearsal", { countSource: "event_plan", countEventId: "e" }),
      item("typed", { countSource: "typed", countTyped: 30 }),
      item("venue fee", { costMode: "fixed" }),
      item("catering"),
    ];
    expect(perGuestEstimate(items, new Set(["booked"]), 50)).toEqual({
      totalMinor: 500_000,
      counted: 1,
      unknown: 1,
      booked: 1,
    });
  });
});
