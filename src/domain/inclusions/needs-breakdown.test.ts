import { describe, expect, it } from "vitest";
import { needsBreakdown } from "./needs-breakdown";

const needs = (...states: ("booked" | "chosen" | "diy" | "not_needed" | "open")[]) =>
  states.map((state) => ({ state }));

describe("needsBreakdown", () => {
  it("counts each state in bar order, settled first and still open last", () => {
    expect(needsBreakdown(needs("open", "diy", "booked", "open", "chosen", "not_needed"))).toEqual({
      parts: [
        { state: "booked", count: 1 },
        { state: "chosen", count: 1 },
        { state: "diy", count: 1 },
        { state: "not_needed", count: 1 },
        { state: "open", count: 2 },
      ],
      total: 6,
      settled: 4,
    });
  });

  it("leaves out states nobody is in", () => {
    expect(needsBreakdown(needs("open", "open"))).toEqual({
      parts: [{ state: "open", count: 2 }],
      total: 2,
      settled: 0,
    });
  });

  it("is empty with no needs", () => {
    expect(needsBreakdown([])).toEqual({ parts: [], total: 0, settled: 0 });
  });
});
