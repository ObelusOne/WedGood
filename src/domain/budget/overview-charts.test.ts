import { describe, expect, it } from "vitest";
import { categoryBars, forecastPicture, paymentPicture } from "./overview-charts";
import type { CategoryRow } from "./summary";

const base = {
  committedMinor: 1_000_000,
  uncommittedMinor: 500_000,
  reserveMinor: 150_000,
  reserveBp: 1000,
  forecastMinor: 1_650_000,
  targetMinor: 2_000_000,
  incomplete: false,
};

describe("forecastPicture", () => {
  it("splits the forecast into signed bookings, not booked yet and the reserve, exactly", () => {
    const p = forecastPicture(base);
    expect(p?.parts.map((x) => [x.key, x.label, x.minor])).toEqual([
      ["booked", "Signed bookings", 1_000_000],
      ["planned", "Not booked yet", 500_000],
      ["reserve", "Reserve", 150_000],
    ]);
    expect(p?.parts.reduce((n, x) => n + x.minor, 0)).toBe(base.forecastMinor);
    expect(p).toMatchObject({ scaleMinor: 2_000_000, over: false, targetMinor: 2_000_000 });
  });

  it("scales to the forecast past the target and says it's over", () => {
    expect(forecastPicture({ ...base, targetMinor: 1_000_000 })).toMatchObject({
      scaleMinor: 1_650_000,
      over: true,
    });
  });

  it("is never over exactly at the target", () => {
    expect(forecastPicture({ ...base, targetMinor: 1_650_000 })?.over).toBe(false);
  });

  it("leaves out empty parts, and the reserve when none is planned", () => {
    const p = forecastPicture({
      ...base,
      committedMinor: 0,
      reserveBp: null,
      reserveMinor: 0,
      forecastMinor: 500_000,
    });
    expect(p?.parts.map((x) => x.key)).toEqual(["planned"]);
  });

  it("has no target to compare without one (or with one that isn't positive)", () => {
    expect(forecastPicture({ ...base, targetMinor: null })).toMatchObject({
      targetMinor: null,
      scaleMinor: base.forecastMinor,
      over: false,
    });
    expect(forecastPicture({ ...base, targetMinor: 0 })?.targetMinor).toBeNull();
  });

  it("draws a target alone before any cost, and nothing at all without either", () => {
    const empty = {
      ...base,
      committedMinor: 0,
      uncommittedMinor: 0,
      reserveMinor: 0,
      forecastMinor: 0,
    };
    expect(forecastPicture(empty)).toMatchObject({ parts: [], scaleMinor: 2_000_000 });
    expect(forecastPicture({ ...empty, targetMinor: null })).toBeNull();
  });

  it("keeps the lower-bound flag", () => {
    expect(forecastPicture({ ...base, incomplete: true })?.incomplete).toBe(true);
  });
});

describe("paymentPicture", () => {
  it("is null with nothing paid or owed", () => {
    expect(paymentPicture({ netPaidMinor: 0, outstandingMinor: 0 })).toBeNull();
  });

  it("gives how far through paying", () => {
    expect(paymentPicture({ netPaidMinor: 250_000, outstandingMinor: 750_000 })).toEqual({
      paidMinor: 250_000,
      owedMinor: 750_000,
      percent: 25,
    });
    expect(paymentPicture({ netPaidMinor: 100, outstandingMinor: 0 })?.percent).toBe(100);
  });
});

const row = (over: Partial<CategoryRow> & Pick<CategoryRow, "id" | "name">): CategoryRow => ({
  allocationMinor: null,
  committedMinor: 0,
  expectedMinor: 0,
  forecastMinor: 0,
  unknownItemCount: 0,
  overAllocationMinor: 0,
  ...over,
});

describe("categoryBars", () => {
  const cats = [
    row({ id: "a", name: "Venue", committedMinor: 900, forecastMinor: 900 }),
    row({ id: "b", name: "Flowers", expectedMinor: 300, forecastMinor: 300 }),
    row({ id: "c", name: "Attire", committedMinor: 100, expectedMinor: 200, forecastMinor: 300 }),
    row({ id: "d", name: "Empty" }),
    row({ id: "e", name: "Officiant", unknownItemCount: 1 }),
  ];

  it("keeps categories with anything in them, largest first, ties by name", () => {
    const { bars, more, maxMinor } = categoryBars(cats);
    expect(bars.map((b) => b.name)).toEqual(["Venue", "Attire", "Flowers", "Officiant"]);
    expect(more).toBe(0);
    expect(maxMinor).toBe(900);
    expect(bars[1]).toMatchObject({ bookedMinor: 100, plannedMinor: 200, forecastMinor: 300 });
    // Only unknown costs: kept, with nothing drawn and nothing counted as zero cost.
    expect(bars[3]).toMatchObject({ forecastMinor: 0, unknown: 1 });
  });

  it("stops at the limit and counts the rest", () => {
    const { bars, more } = categoryBars(cats, 2);
    expect(bars.map((b) => b.id)).toEqual(["a", "c"]);
    expect(more).toBe(2);
  });

  it("is empty with no categories", () => {
    expect(categoryBars([])).toEqual({ bars: [], more: 0, maxMinor: 0 });
  });
});
