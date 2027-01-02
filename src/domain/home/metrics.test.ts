import { describe, expect, it } from "vitest";
import { targetMeter } from "./metrics";

describe("targetMeter", () => {
  it("is null without a goal, or with a goal that isn't positive", () => {
    expect(targetMeter(10, null)).toBeNull();
    expect(targetMeter(10, 0)).toBeNull();
    expect(targetMeter(10, -5)).toBeNull();
    expect(targetMeter(10, Number.NaN)).toBeNull();
  });

  it("gives the share of the goal", () => {
    expect(targetMeter(31, 150)).toEqual({ percent: (31 / 150) * 100, over: false });
    expect(targetMeter(0, 150)).toEqual({ percent: 0, over: false });
  });

  it("is full, not over, exactly at the goal", () => {
    expect(targetMeter(29, 29)).toEqual({ percent: 100, over: false });
  });

  it("caps at the goal and says when it's past it", () => {
    expect(targetMeter(9_000_000, 8_000_000)).toEqual({ percent: 100, over: true });
  });

  it("never draws below empty", () => {
    expect(targetMeter(-3, 10)).toEqual({ percent: 0, over: false });
  });
});
