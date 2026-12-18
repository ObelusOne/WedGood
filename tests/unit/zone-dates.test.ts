import { describe, expect, it } from "vitest";
import { daysBetween, parseDateOnly, todayInZone } from "../../src/domain/dates/date-only";
import { daysFromToday, WEDDING_ZONE } from "../e2e/zone-dates";

// The old spec helper: UTC date arithmetic. Kept here only to show the failure it caused.
const utcDaysFromNow = (days: number, now: Date) =>
  new Date(now.getTime() + days * 86_400_000).toISOString().slice(0, 10);

describe("e2e date fixtures follow the wedding's time zone", () => {
  // 2026-12-18 02:00 UTC is still 20:00 on 17 December in Chicago (and 21:00 in New York).
  const lateEvening = new Date("2026-12-18T02:00:00Z");

  it("reproduces the bug: UTC arithmetic is a day ahead of the wedding's today", () => {
    const appToday = todayInZone(WEDDING_ZONE, lateEvening);
    expect(appToday).toBe("2026-12-17");
    // The old helper put "ten days ago" at 8 December; the app counts that as 9 days overdue.
    const oldDue = parseDateOnly(utcDaysFromNow(-10, lateEvening));
    expect(daysBetween(oldDue, appToday)).toBe(9);
  });

  it("is exactly n days from the wedding's today at any hour", () => {
    for (const iso of [
      "2026-12-18T02:00:00Z", // 20:00 the day before, Chicago
      "2026-12-18T05:59:00Z", // 23:59 the day before
      "2026-12-18T06:00:00Z", // midnight, the new day
      "2026-12-18T15:00:00Z", // morning
      "2026-07-18T04:30:00Z", // daylight time: 23:30 the day before
    ]) {
      const now = new Date(iso);
      const today = todayInZone(WEDDING_ZONE, now);
      for (const n of [-10, -5, -1, 0, 1, 3, 120, 200]) {
        expect(daysBetween(today, parseDateOnly(daysFromToday(n, now)))).toBe(n);
      }
    }
  });

  it("honours another zone", () => {
    const now = new Date("2026-12-18T02:00:00Z");
    expect(daysFromToday(0, now, "Pacific/Auckland")).toBe("2026-12-18");
    expect(daysFromToday(0, now, "America/Los_Angeles")).toBe("2026-12-17");
  });
});
