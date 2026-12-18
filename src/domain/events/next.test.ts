import { describe, expect, it } from "vitest";
import { parseDateOnly } from "@/domain/dates/date-only";
import { nextEvent } from "./next";

const event = (id: string, name: string, localDate: string | null) => ({ id, name, localDate });

describe("nextEvent", () => {
  it("picks the earliest event on or after today", () => {
    const events = [
      event("a", "Reception", "2027-06-12"),
      event("b", "Welcome drinks", "2027-06-11"),
      event("c", "Brunch", "2027-06-13"),
    ];
    expect(nextEvent(events, parseDateOnly("2027-01-01"))?.id).toBe("b");
  });

  it("counts an event today and skips past and undated events", () => {
    const events = [
      event("past", "Engagement party", "2026-12-01"),
      event("undated", "Rehearsal", null),
      event("today", "Ceremony", "2026-12-17"),
    ];
    expect(nextEvent(events, parseDateOnly("2026-12-17"))?.id).toBe("today");
    expect(nextEvent(events, parseDateOnly("2026-12-18"))).toBeNull();
  });

  it("breaks ties on the same day by name, then id, whatever the input order", () => {
    const same = [
      event("2", "Reception", "2027-06-12"),
      event("1", "Reception", "2027-06-12"),
      event("3", "Ceremony", "2027-06-12"),
    ];
    expect(nextEvent(same, parseDateOnly("2027-01-01"))?.id).toBe("3");
    expect(nextEvent(same.slice(0, 2), parseDateOnly("2027-01-01"))?.id).toBe("1");
    expect(nextEvent([...same].reverse(), parseDateOnly("2027-01-01"))?.id).toBe("3");
  });

  it("returns nothing without events or with a malformed date", () => {
    expect(nextEvent([], parseDateOnly("2027-01-01"))).toBeNull();
    expect(nextEvent([event("x", "Odd", "June 12")], parseDateOnly("2027-01-01"))).toBeNull();
  });
});
