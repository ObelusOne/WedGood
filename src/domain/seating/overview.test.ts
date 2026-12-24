import { describe, expect, it } from "vitest";
import { liveMealNote, seatingCountsLine } from "./overview";

const base = {
  accepted: 5,
  confirmedSeated: 4,
  unassignedAccepted: 1,
  openSeats: 1,
  tentativeSeated: 0,
  declinedSeated: 0,
  dietary: 0,
  accessibility: 0,
};

describe("seatingCountsLine", () => {
  it("always states seated, to seat and open seats", () => {
    expect(seatingCountsLine(base)).toBe("4 of 5 attending seated · 1 to seat · 1 open seat");
    expect(seatingCountsLine({ ...base, unassignedAccepted: 0, openSeats: 0 })).toBe(
      "4 of 5 attending seated · 0 to seat · 0 open seats",
    );
  });

  it("names tentative seats apart, never as seated, and adds notes only when present", () => {
    expect(seatingCountsLine({ ...base, tentativeSeated: 1, dietary: 2, accessibility: 1 })).toBe(
      "4 of 5 attending seated · 1 to seat · 1 open seat · 1 held for a guest who hasn't answered · 2 dietary notes · 1 access note",
    );
    expect(seatingCountsLine({ ...base, tentativeSeated: 3 })).toContain(
      "3 held for guests who haven't answered",
    );
  });

  it("names seats still held by declined guests apart", () => {
    expect(seatingCountsLine({ ...base, declinedSeated: 1 })).toBe(
      "4 of 5 attending seated · 1 to seat · 1 open seat · 1 seat still held by a guest who declined",
    );
    expect(seatingCountsLine({ ...base, declinedSeated: 2 })).toContain(
      "2 seats still held by guests who declined",
    );
  });
});

describe("liveMealNote", () => {
  it("separates live counts from a locked caterer count", () => {
    expect(liveMealNote(6)).toBe(
      "These counts change as guests reply. The caterer count stays locked at 6 until you revise it.",
    );
    expect(liveMealNote(null)).toBe(
      "These counts change as guests reply. No caterer count is locked yet.",
    );
  });
});
