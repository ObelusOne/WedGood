import { describe, expect, it } from "vitest";
import { seatShares, seatingProgress } from "./progress";

const totals = (accepted: number, seated: number) => ({
  accepted,
  confirmedSeated: seated,
  unassignedAccepted: accepted - seated,
});

describe("seatingProgress", () => {
  it("counts who is left to seat while drafting", () => {
    expect(seatingProgress({ state: "none", totals: totals(4, 2), tableCount: 3 })).toEqual({
      tone: "pending",
      label: "2 to seat",
      summary: "2 of 4 seated · 3 tables",
    });
  });

  it("is ready (to finalize) once every attending guest has a seat", () => {
    const p = seatingProgress({ state: "none", totals: totals(4, 4), tableCount: 1 });
    expect(p.label).toBe("Ready");
    expect(p.summary).toBe("4 of 4 seated · 1 table");
  });

  it("asks for tables first, and waits when nobody is attending yet", () => {
    expect(seatingProgress({ state: "none", totals: totals(1, 0), tableCount: 0 })).toEqual({
      tone: "neutral",
      label: "Add tables",
      summary: "No tables yet · 1 guest attending",
    });
    expect(seatingProgress({ state: "none", totals: totals(0, 0), tableCount: 2 }).label).toBe(
      "Waiting",
    );
  });

  it("puts a finalized chart's state ahead of the counts", () => {
    expect(seatingProgress({ state: "current", totals: totals(4, 3), tableCount: 2 }).label).toBe(
      "Finalized",
    );
    const stale = seatingProgress({ state: "stale", totals: totals(4, 3), tableCount: 2 });
    expect(stale).toMatchObject({ tone: "pending", label: "Out of date" });
  });
});

describe("seatShares", () => {
  const totals = {
    confirmedSeated: 20,
    tentativeSeated: 3,
    declinedSeated: 1,
    openSeats: 8,
    capacity: 32,
  };

  it("is null with no tables", () => {
    expect(seatShares(totals, 0)).toBeNull();
  });

  it("counts confirmed, tentative, declined and open chairs apart, on the tables' capacity", () => {
    expect(seatShares(totals, 4)).toEqual({
      parts: [
        { key: "confirmed", count: 20 },
        { key: "tentative", count: 3 },
        { key: "declined", count: 1 },
        { key: "open", count: 8 },
      ],
      scale: 32,
    });
  });

  it("never draws past the bar when a table is over its capacity", () => {
    expect(seatShares({ ...totals, openSeats: 0, capacity: 22 }, 4)?.scale).toBe(24);
  });
});
