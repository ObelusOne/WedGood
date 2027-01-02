import { describe, expect, it } from "vitest";
import { eventsSummary } from "./span";

describe("eventsSummary", () => {
  it("names one day when every event is on it", () => {
    expect(eventsSummary(["2027-12-26", "2027-12-26"])).toBe("2 events · Sun, Dec 26, 2027");
  });

  it("runs from the earliest to the latest date, whatever the order", () => {
    expect(eventsSummary(["2027-12-26", "2027-12-24", "2027-12-25"])).toBe(
      "3 events · Fri, Dec 24, 2027 to Sun, Dec 26, 2027",
    );
  });

  it("counts events without a date apart, and never guesses one", () => {
    expect(eventsSummary(["2027-12-26", null])).toBe(
      "2 events · Sun, Dec 26, 2027 · 1 without a date",
    );
    expect(eventsSummary([null])).toBe("1 event · no date yet");
    expect(eventsSummary([null, null])).toBe("2 events · no dates yet");
  });

  it("treats a malformed date as no date", () => {
    expect(eventsSummary(["not-a-date"])).toBe("1 event · no date yet");
  });
});
