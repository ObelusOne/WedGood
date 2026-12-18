import { describe, expect, it } from "vitest";
import { expandDateRange, groupByMonth, MAX_RANGE_DATES } from "./available-dates";
import { parseCandidateInput } from "./input";

describe("expandDateRange", () => {
  it("makes one date when the last date is blank", () => {
    expect(expandDateRange("2027-06-12", "")).toEqual({ ok: true, dates: ["2027-06-12"] });
  });

  it("makes one date for each day, both ends included", () => {
    expect(expandDateRange("2027-06-12", "2027-06-14")).toEqual({
      ok: true,
      dates: ["2027-06-12", "2027-06-13", "2027-06-14"],
    });
  });

  it("crosses month, year and leap-day boundaries without skipping or repeating a day", () => {
    const r = expandDateRange("2027-12-30", "2028-01-02");
    expect(r).toEqual({
      ok: true,
      dates: ["2027-12-30", "2027-12-31", "2028-01-01", "2028-01-02"],
    });
    const leap = expandDateRange("2028-02-28", "2028-03-01");
    expect(leap.ok && leap.dates).toEqual(["2028-02-28", "2028-02-29", "2028-03-01"]);
  });

  it("accepts a one-day range and the longest allowed range", () => {
    expect(expandDateRange("2027-06-12", "2027-06-12")).toEqual({
      ok: true,
      dates: ["2027-06-12"],
    });
    const longest = expandDateRange("2027-01-01", "2027-12-31");
    expect(longest.ok && longest.dates).toHaveLength(365);
    const leapYear = expandDateRange("2028-01-01", "2028-12-31");
    expect(leapYear.ok && leapYear.dates).toHaveLength(MAX_RANGE_DATES);
  });

  it("refuses a range that is too long, backwards, blank or not a date", () => {
    expect(expandDateRange("2028-01-01", "2029-01-01")).toMatchObject({ ok: false, field: "to" });
    expect(expandDateRange("2027-06-14", "2027-06-12")).toMatchObject({ ok: false, field: "to" });
    expect(expandDateRange("", "")).toMatchObject({ ok: false, field: "from" });
    expect(expandDateRange("2027-02-30", "")).toMatchObject({ ok: false, field: "from" });
    expect(expandDateRange("2027-06-12", "tomorrow")).toMatchObject({ ok: false, field: "to" });
    expect(expandDateRange("1999-12-31", "")).toMatchObject({ ok: false, field: "from" });
  });
});

describe("groupByMonth", () => {
  it("sorts, groups by month and drops duplicates and junk", () => {
    const groups = groupByMonth(["2027-07-02", "2027-06-30", "2027-06-12", "2027-06-12", "nope"]);
    expect(groups.map((g) => [g.key, g.label, g.dates])).toEqual([
      ["2027-06", "June 2027", ["2027-06-12", "2027-06-30"]],
      ["2027-07", "July 2027", ["2027-07-02"]],
    ]);
  });

  it("is empty with no dates", () => {
    expect(groupByMonth([])).toEqual([]);
  });
});

describe("availability status in candidate input", () => {
  const venue = { name: "Hall", availability: "limited" };
  it("is kept for a venue and for a vendor", () => {
    const v = parseCandidateInput("venue", "USD", venue);
    expect(v.ok && v.value.availability).toBe("limited");
    const x = parseCandidateInput("vendor", "USD", {
      name: "Blooms",
      category: "florist",
      availability: "available",
    });
    expect(x.ok && x.value.availability).toBe("available");
  });

  it("is unknown when blank and refused when not one of the options", () => {
    const blank = parseCandidateInput("vendor", "USD", { name: "Blooms", category: "florist" });
    expect(blank.ok && blank.value.availability).toBeNull();
    const bad = parseCandidateInput("venue", "USD", { name: "Hall", availability: "maybe" });
    expect(bad).toMatchObject({ ok: false, errors: { availability: expect.any(String) } });
  });
});
