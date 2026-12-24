import { describe, expect, it } from "vitest";
import { localDateOnly, siteCountdownText } from "./countdown";

describe("siteCountdownText", () => {
  it("counts whole days ahead", () => {
    expect(siteCountdownText("2027-06-12", "2027-06-01")).toBe("11 days to go");
    expect(siteCountdownText("2027-06-12", "2027-06-11")).toBe("1 day to go");
  });
  it("counts across a month, a year and a leap day", () => {
    expect(siteCountdownText("2028-03-01", "2028-02-28")).toBe("2 days to go");
    expect(siteCountdownText("2027-01-01", "2026-12-31")).toBe("1 day to go");
  });
  it("names the day itself", () => {
    expect(siteCountdownText("2027-06-12", "2027-06-12")).toBe("Today is the day");
  });
  it("says nothing for a past date, no date, a bad date or an unknown today", () => {
    expect(siteCountdownText("2027-06-12", "2027-06-13")).toBeNull();
    expect(siteCountdownText(undefined, "2027-06-12")).toBeNull();
    expect(siteCountdownText("not a date", "2027-06-12")).toBeNull();
    expect(siteCountdownText("2027-02-30", "2027-02-01")).toBeNull();
    expect(siteCountdownText("2027-06-12", null)).toBeNull();
  });
});

describe("localDateOnly", () => {
  it("uses the clock's own calendar fields, padded", () => {
    expect(localDateOnly(new Date(2027, 0, 5, 23, 59))).toBe("2027-01-05");
    expect(localDateOnly(new Date(2027, 10, 30, 0, 1))).toBe("2027-11-30");
  });
});
