import { describe, expect, it } from "vitest";
import {
  bulkWeddingRemovalEffects,
  eventRemovalEffects,
  weddingRemovalEffects,
  type RemovalEvent,
} from "./removal";

const reception = (over: Partial<RemovalEvent> = {}): RemovalEvent => ({
  eventName: "Reception",
  people: [
    {
      name: "Ada Example",
      status: "accepted",
      mealName: "Chicken",
      seat: { tableLabel: "Table 4", seatNumber: 2, tentative: false },
    },
  ],
  layout: { finalizedRevision: 3, stale: false },
  guarantee: 100,
  closesInvitation: false,
  ...over,
});

describe("eventRemovalEffects", () => {
  it("names the seat, meal and counts, and a finalized plan going out of date", () => {
    const fx = eventRemovalEffects("Ada Example", reception());
    expect(fx.events).toEqual([
      {
        eventName: "Reception",
        lines: [
          "Invited: 1 fewer.",
          "Attending: 1 fewer.",
          "Chicken meals: 1 fewer.",
          "Their seat 2 at Table 4 is released.",
          "The finalized seating plan (version 3) goes out of date. Finalize it again before you print or share it.",
          "Needs attention will list the released seats.",
        ],
      },
    ]);
    expect(fx.unchanged).toEqual([
      "Ada Example stays on your master guest list, with any invitations to other events.",
      "The locked caterer count (100) stays as it is.",
      "Signed bookings, contracts and payments don’t change.",
    ]);
  });

  it("closing an invitation takes its plus-ones and their seats too", () => {
    const fx = eventRemovalEffects(
      "Ada Example",
      reception({
        closesInvitation: true,
        layout: { finalizedRevision: null, stale: false },
        guarantee: null,
        people: [
          { name: "Ada Example", status: "pending", mealName: null, seat: null },
          {
            name: "Sam Example",
            status: "accepted",
            mealName: "Fish",
            seat: { tableLabel: "Table 1", seatNumber: null, tentative: false },
          },
        ],
      }),
    );
    expect(fx.events[0]!.lines).toEqual([
      "Their plus-one, Sam Example, comes off this event too.",
      "Their invitation link for this event stops working.",
      "Invited: 2 fewer.",
      "Attending: 1 fewer.",
      "Waiting for a reply: 1 fewer.",
      "Fish meals: 1 fewer.",
      "Sam Example’s place at Table 1 is released.",
    ]);
    expect(fx.unchanged).not.toContain(expect.stringContaining("caterer"));
  });

  it("a declined guest without a plan only leaves the invited count", () => {
    const fx = eventRemovalEffects(
      "Ada Example",
      reception({
        layout: null,
        guarantee: null,
        people: [{ name: "Ada Example", status: "declined", mealName: "Chicken", seat: null }],
      }),
    );
    expect(fx.events[0]!.lines).toEqual(["Invited: 1 fewer."]);
  });

  it("an already out-of-date plan is not reported again; a held seat says so", () => {
    const fx = eventRemovalEffects(
      "Ada Example",
      reception({
        layout: { finalizedRevision: 2, stale: true },
        people: [
          {
            name: "Ada Example",
            status: "pending",
            mealName: null,
            seat: { tableLabel: "Table 4", seatNumber: 5, tentative: true },
          },
        ],
      }),
    );
    expect(fx.events[0]!.lines).toEqual([
      "Invited: 1 fewer.",
      "Waiting for a reply: 1 fewer.",
      "Their held seat 5 at Table 4 is released.",
      "Needs attention will list the released seats.",
    ]);
  });
});

describe("weddingRemovalEffects", () => {
  it("lists every event, never plus-ones or links, and says seats don't come back", () => {
    const fx = weddingRemovalEffects("Ada Example", [
      reception({
        closesInvitation: true,
        people: [
          reception().people[0]!,
          { name: "Sam Example", status: "accepted", mealName: null, seat: null },
        ],
      }),
      reception({ eventName: "Rehearsal dinner", layout: null, guarantee: null }),
    ]);
    expect(fx.events.map((e) => e.eventName)).toEqual(["Reception", "Rehearsal dinner"]);
    expect(fx.events[0]!.lines.join(" ")).not.toMatch(/plus-one|link/);
    expect(fx.events[0]!.lines).toContain("Their seat 2 at Table 4 is released.");
    expect(fx.events[1]!.lines).toEqual([
      "Invited: 1 fewer.",
      "Attending: 1 fewer.",
      "Chicken meals: 1 fewer.",
      "Their seat 2 at Table 4 is released.",
    ]);
    expect(fx.unchanged).toEqual([
      "Ada Example’s record and reply history are kept. You can restore them from Archived guests, but released seats are not given back.",
      "The locked caterer count for Reception (100) stays as it is.",
      "Signed bookings, contracts and payments don’t change.",
    ]);
  });

  it("no events: nothing but the record line and commitments", () => {
    const fx = weddingRemovalEffects("Ada Example", []);
    expect(fx.events).toEqual([]);
    expect(fx.unchanged).toHaveLength(2);
  });
});

describe("bulkWeddingRemovalEffects (ADR-071)", () => {
  it("counts everyone leaving per event and counts seats instead of naming them", () => {
    const seat = { tableLabel: "", seatNumber: 2, tentative: false };
    const effects = bulkWeddingRemovalEffects(3, [
      {
        eventName: "Reception",
        people: [
          { name: "A", status: "accepted", mealName: "Fish", seat },
          { name: "B", status: "accepted", mealName: "Fish", seat: null },
          { name: "C", status: "declined", mealName: null, seat },
        ],
        layout: { finalizedRevision: 4, stale: false },
        guarantee: 80,
        closesInvitation: false,
      },
    ]);
    expect(effects.events).toEqual([
      {
        eventName: "Reception",
        lines: [
          "Invited: 3 fewer.",
          "Attending: 2 fewer.",
          "Fish meals: 2 fewer.",
          "2 seats are released.",
          "The finalized seating plan (version 4) goes out of date. Finalize it again before you print or share it.",
          "Needs attention will list the released seats.",
        ],
      },
    ]);
    expect(effects.unchanged[0]).toMatch(/^Their records and reply histories are kept/);
    expect(effects.unchanged).toContain(
      "The locked caterer count for Reception (80) stays as it is.",
    );
  });

  it("says nothing about events when none is invited", () => {
    const effects = bulkWeddingRemovalEffects(1, []);
    expect(effects.events).toEqual([]);
    expect(effects.unchanged[0]).toMatch(/^Their record and reply history are kept/);
  });
});
