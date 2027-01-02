import { describe, expect, it } from "vitest";
import { eventBookings, eventCostItems, eventCostTotal } from "./event-costs";
import type { BudgetItem } from "./summary";

const item = (over: Partial<BudgetItem> & Pick<BudgetItem, "id">): BudgetItem => ({
  categoryId: "c",
  name: over.id,
  costMode: "per_guest",
  amountMinor: 9_500,
  quantity: null,
  minQty: null,
  ...over,
});

describe("eventCostItems", () => {
  const items = [
    item({ id: "plan", countSource: "event_plan", countEventId: "rec" }),
    item({ id: "yes", countSource: "event_yes", countEventId: "rec" }),
    item({ id: "other-event", countSource: "event_plan", countEventId: "brunch" }),
    item({ id: "target", countSource: "guest_target" }),
    item({ id: "default-target" }),
    item({ id: "typed", countSource: "typed", countTyped: 80 }),
    item({ id: "fixed", costMode: "fixed", countSource: "event_plan", countEventId: "rec" }),
    item({ id: "no-event", countSource: "event_plan", countEventId: null }),
  ];

  it("keeps per-guest costs counted from this event, in order", () => {
    expect(eventCostItems(items, "rec").map((i) => i.id)).toEqual(["plan", "yes"]);
  });

  it("lists nothing for an event no cost counts", () => {
    expect(eventCostItems(items, "ceremony")).toEqual([]);
    expect(eventCostItems([], "rec")).toEqual([]);
  });

  it("never lists a cost counted from the guest target, a typed number or no event", () => {
    const ids = eventCostItems(items, "rec").map((i) => i.id);
    for (const not of ["target", "default-target", "typed", "fixed", "no-event", "other-event"]) {
      expect(ids).not.toContain(not);
    }
  });
});

describe("eventCostTotal", () => {
  const known = (amountMinor: number) => ({
    state: "known" as const,
    amountMinor,
    billedQuantity: null,
  });
  it("adds estimates, and a booked cost as booked", () => {
    expect(
      eventCostTotal([
        { figure: { estimate: known(28_500), committedMinor: null }, booked: false },
        { figure: { estimate: known(10_000), committedMinor: 12_000 }, booked: true },
      ]),
    ).toEqual({ totalMinor: 40_500, incomplete: false });
  });

  it("is a lower bound when a cost has no amount, never counting it as zero", () => {
    expect(
      eventCostTotal([
        { figure: { estimate: known(28_500), committedMinor: null }, booked: false },
        {
          figure: {
            estimate: { state: "unknown", reason: "no_guest_count" },
            committedMinor: null,
          },
          booked: false,
        },
      ]),
    ).toEqual({ totalMinor: 28_500, incomplete: true });
  });

  it("is zero and complete with no costs", () => {
    expect(eventCostTotal([])).toEqual({ totalMinor: 0, incomplete: false });
  });
});

describe("eventBookings", () => {
  const c = (id: string, status: string, candidateId: string | null) => ({
    id,
    status,
    candidateId,
  });
  it("keeps active bookings with the event's venue or vendors", () => {
    expect(
      eventBookings(
        [
          c("venue", "active", "v1"),
          c("photo", "active", "p1"),
          c("cancelled", "cancelled", "v1"),
          c("other", "active", "x1"),
          c("no-record", "active", null),
        ],
        new Set(["v1", "p1"]),
      ).map((b) => b.id),
    ).toEqual(["venue", "photo"]);
  });
});
