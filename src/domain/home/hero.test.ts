import { describe, expect, it } from "vitest";
import { heroCountdown, heroPartners } from "./hero";

describe("heroPartners", () => {
  it("names the couple when the wedding's name doesn't", () => {
    expect(heroPartners("Our wedding", "Alex", "Sam")).toBe("Alex & Sam");
    expect(heroPartners("Slow Connection", " Alex ", " Sam ")).toBe("Alex & Sam");
  });

  it("stays quiet when the wedding's name already says both, whatever the case", () => {
    expect(heroPartners("Alex & Sam's wedding", "Alex", "Sam")).toBeNull();
    expect(heroPartners("alex and SAM", "Alex", "Sam")).toBeNull();
  });

  it("needs both names, never one half of a couple", () => {
    expect(heroPartners("Our wedding", "Alex", null)).toBeNull();
    expect(heroPartners("Our wedding", null, "Sam")).toBeNull();
    expect(heroPartners("Our wedding", "Alex", "  ")).toBeNull();
  });

  it("names the couple when only one of them is in the wedding's name", () => {
    expect(heroPartners("Alex's wedding", "Alex", "Sam")).toBe("Alex & Sam");
  });
});

describe("heroCountdown", () => {
  it("has no countdown without a date", () => {
    expect(heroCountdown(null)).toEqual({ kind: "none" });
  });

  it("counts ahead, marks the day and counts back afterwards", () => {
    expect(heroCountdown(200)).toEqual({ kind: "ahead", days: 200 });
    expect(heroCountdown(1)).toEqual({ kind: "ahead", days: 1 });
    expect(heroCountdown(0)).toEqual({ kind: "today" });
    expect(heroCountdown(-3)).toEqual({ kind: "past", days: 3 });
  });
});
