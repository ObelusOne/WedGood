import { describe, expect, it } from "vitest";
import type { DateOnly } from "@/domain/dates/date-only";
import {
  guestTotals,
  mealBars,
  priorityBars,
  replySplit,
  replyTrend,
  sideBars,
  type GuestFact,
} from "./dashboard-charts";

const g = (over: Partial<GuestFact> = {}): GuestFact => ({
  householdId: null,
  ageGroup: null,
  sideId: null,
  weddingParty: false,
  priority: null,
  ...over,
});
const day = (d: string) => d as DateOnly;

describe("guestTotals", () => {
  it("counts the list, ages, distinct households and the wedding party", () => {
    expect(
      guestTotals([
        g({ householdId: "h1", ageGroup: "adult", weddingParty: true }),
        g({ householdId: "h1", ageGroup: "child" }),
        g({ householdId: "h2", ageGroup: "adult" }),
        g(),
      ]),
    ).toEqual({ onList: 4, adults: 2, children: 1, households: 2, weddingParty: 1 });
    expect(guestTotals([])).toEqual({
      onList: 0,
      adults: 0,
      children: 0,
      households: 0,
      weddingParty: 0,
    });
  });
});

describe("sideBars", () => {
  const sides = [
    { id: "a", name: "Ada" },
    { id: "b", name: "Bo" },
    { id: "both", name: "Both" },
  ];
  it("keeps the sides' order, shows zeros, and adds No side when needed", () => {
    const bars = sideBars(
      [g({ sideId: "b" }), g({ sideId: "b" }), g(), g({ sideId: "gone" })],
      sides,
      true,
    );
    expect(bars.map((b) => [b.label, b.count, b.path])).toEqual([
      ["Ada", 0, "guests?side=a"],
      ["Bo", 2, "guests?side=b"],
      ["Both", 0, "guests?side=both"],
      ["No side", 2, "guests?side=none"],
    ]);
  });
  it("leaves out No side when everyone has one, and links only for guest managers", () => {
    const bars = sideBars([g({ sideId: "a" })], sides, false);
    expect(bars.map((b) => b.label)).toEqual(["Ada", "Bo", "Both"]);
    expect(bars.every((b) => b.path === null)).toBe(true);
  });
});

describe("priorityBars", () => {
  it("counts each tier in order, then not set", () => {
    expect(
      priorityBars([g({ priority: "must" }), g({ priority: "maybe" }), g()], true).map((b) => [
        b.label,
        b.count,
        b.path,
      ]),
    ).toEqual([
      ["Must invite", 1, "guests?priority=must"],
      ["Would like", 0, "guests?priority=want"],
      ["If there's room", 1, "guests?priority=maybe"],
      ["Not set", 1, "guests?priority=none"],
    ]);
  });
});

describe("replySplit", () => {
  it("adds no link yet for guest managers and scales to the room when larger", () => {
    const s = replySplit({ attending: 3, waiting: 2, notSent: 0, declined: 1 }, 4, 20);
    expect(s?.parts.map((p) => [p.key, p.count])).toEqual([
      ["attending", 3],
      ["waiting", 2],
      ["declined", 1],
      ["noLink", 4],
    ]);
    expect(s).toMatchObject({ total: 10, capacity: 20, scale: 20 });
  });
  it("leaves no link yet out without list access, scales to the total when over the room", () => {
    const s = replySplit({ attending: 9, waiting: 2, notSent: 0, declined: 0 }, null, 8);
    expect(s?.parts.map((p) => p.key)).toEqual(["attending", "waiting", "declined"]);
    expect(s).toMatchObject({ total: 11, scale: 11 });
  });
  it("shows invitations not sent yet as their own part, after waiting (ADR-078)", () => {
    const s = replySplit({ attending: 1, waiting: 2, notSent: 3, declined: 0 }, 1, null);
    expect(s?.parts.map((p) => [p.key, p.count])).toEqual([
      ["attending", 1],
      ["waiting", 2],
      ["notSent", 3],
      ["declined", 0],
      ["noLink", 1],
    ]);
    expect(s?.total).toBe(7);
  });
  it("is null when the counts are private", () => {
    expect(replySplit(null, 3, 10)).toBeNull();
  });
});

describe("mealBars", () => {
  it("lists offered meals, chosen retired ones, then not chosen; nothing without meals", () => {
    const bars = mealBars(
      [
        { id: "f", name: "Fish", active: true, count: 2 },
        { id: "b", name: "Beef", active: false, count: 1 },
        { id: "v", name: "Veal", active: false, count: 0 },
      ],
      3,
    );
    expect(bars.map((b) => [b.label, b.count])).toEqual([
      ["Fish", 2],
      ["Beef (no longer offered)", 1],
      ["Not chosen yet", 3],
    ]);
    expect(mealBars([{ id: "f", name: "Fish", active: true, count: 0 }], null)).toEqual([]);
  });
});

describe("replyTrend", () => {
  const tz = "America/Chicago";
  it("counts answers per day in the event's zone, up to today, with the reply date ahead", () => {
    const t = replyTrend({
      // 2027-03-02 03:00Z is still 1 March in Chicago.
      answeredAt: ["2027-03-02T03:00:00Z", "2027-03-02T18:00:00Z", "2027-03-04T18:00:00Z"],
      timeZone: tz,
      today: day("2027-03-05"),
      replyBy: "2027-03-20T05:00:00Z",
    });
    expect(t?.points).toEqual([
      { date: "2027-03-01", replied: 1 },
      { date: "2027-03-02", replied: 2 },
      { date: "2027-03-03", replied: 2 },
      { date: "2027-03-04", replied: 3 },
      { date: "2027-03-05", replied: 3 },
    ]);
    expect(t).toMatchObject({ end: "2027-03-20", replyBy: "2027-03-20", step: 1 });
  });
  it("ends on today when the reply date has passed, and steps by week over a long stretch", () => {
    const t = replyTrend({
      answeredAt: ["2027-01-01T18:00:00Z", "2027-06-01T18:00:00Z"],
      timeZone: tz,
      today: day("2027-06-10"),
      replyBy: "2027-05-01T05:00:00Z",
    });
    expect(t?.step).toBe(7);
    expect(t?.end).toBe("2027-06-10");
    expect(t?.points.at(-1)).toEqual({ date: "2027-06-10", replied: 2 });
    expect(t?.points[0]).toEqual({ date: "2027-01-01", replied: 1 });
  });
  it("is null for one day of answers with no reply date ahead, drawn when one is ahead", () => {
    const answeredAt = ["2027-03-05T18:00:00Z", "2027-03-05T19:00:00Z"];
    expect(
      replyTrend({ answeredAt, timeZone: tz, today: day("2027-03-05"), replyBy: null }),
    ).toBeNull();
    expect(
      replyTrend({
        answeredAt,
        timeZone: tz,
        today: day("2027-03-05"),
        replyBy: "2027-03-25T05:00:00Z",
      })?.points,
    ).toEqual([{ date: "2027-03-05", replied: 2 }]);
  });
  it("is null before anyone answers", () => {
    expect(
      replyTrend({ answeredAt: [], timeZone: tz, today: day("2027-03-05"), replyBy: null }),
    ).toBeNull();
  });
});
