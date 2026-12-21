import { describe, expect, it } from "vitest";
import { guestCalendarEntries, guestCalendarFile } from "./guest";

const now = new Date("2026-11-23T10:00:00Z");

describe("guestCalendarEntries", () => {
  it("keeps only attended events that have a date, in date order", () => {
    const entries = guestCalendarEntries([
      { name: "Reception", localDate: "2027-06-12", attending: true },
      { name: "Welcome drinks", localDate: "2027-06-11", attending: true },
      { name: "Brunch", localDate: "2027-06-13", attending: false },
      { name: "Ceremony", localDate: null, attending: true },
    ]);
    expect(entries.map((e) => e.title)).toEqual(["Welcome drinks", "Reception"]);
    expect(entries.every((e) => e.kind === "allDay")).toBe(true);
  });

  it("builds a stable UID from the date and name only", () => {
    const [a] = guestCalendarEntries([
      { name: "Reception & Dinner!", localDate: "2027-06-12", attending: true },
    ]);
    expect(a?.uid).toBe("guest-2027-06-12-reception-dinner@wedding-workspace");
  });

  it("ignores malformed dates instead of throwing", () => {
    expect(guestCalendarEntries([{ name: "X", localDate: "12/06/2027", attending: true }])).toEqual(
      [],
    );
  });

  it("drops exact duplicates", () => {
    const e = { name: "Reception", localDate: "2027-06-12", attending: true };
    expect(guestCalendarEntries([e, e])).toHaveLength(1);
  });
});

describe("guestCalendarFile", () => {
  it("returns null when nothing is attended", () => {
    expect(
      guestCalendarFile("A & B", [{ name: "R", localDate: "2027-06-12", attending: false }], now),
    ).toBeNull();
  });

  it("writes an all-day event and nothing about the guest", () => {
    const out = guestCalendarFile(
      "Alex & Morgan",
      [{ name: "Reception", localDate: "2027-06-12", attending: true }],
      now,
    );
    expect(out).toContain("DTSTART;VALUE=DATE:20270612");
    expect(out).toContain("DTEND;VALUE=DATE:20270613");
    expect(out).toContain("X-WR-CALNAME:Alex & Morgan");
    expect(out).not.toMatch(/ATTENDEE|ORGANIZER|rsvp/i);
  });
});

describe("timed entries (RF-03C)", () => {
  const base = { name: "Reception", localDate: "2027-06-12", attending: true };

  it("reads the start time in the event's own zone and writes it as a UTC instant", () => {
    const [e] = guestCalendarEntries([
      { ...base, startTime: "18:00", timeZone: "America/New_York" },
    ]);
    expect(e).toMatchObject({ kind: "timed", startsAt: "2027-06-12T22:00:00.000Z", endsAt: null });
  });

  it("puts the place in the entry and nothing about the guest", () => {
    const file = guestCalendarFile(
      "A & B",
      [
        {
          ...base,
          startTime: "18:00",
          timeZone: "Europe/Rome",
          place: { name: "Villa Rosa", address: "Via Roma 1" },
        },
      ],
      now,
    );
    expect(file).toContain("DTSTART:20270612T160000Z");
    expect(file).toContain("LOCATION:Villa Rosa\\, Via Roma 1");
    expect(file).not.toContain("VALUE=DATE");
  });

  it("keeps an all-day entry when there is no time, no zone or the time does not exist", () => {
    const entries = guestCalendarEntries([
      { ...base, name: "A", startTime: null, timeZone: "Europe/Rome" },
      { ...base, name: "B", startTime: "18:00" },
      // 02:30 on 2027-03-14 never happens in New York: clocks jump from 02:00 to 03:00.
      {
        ...base,
        name: "C",
        localDate: "2027-03-14",
        startTime: "02:30",
        timeZone: "America/New_York",
      },
    ]);
    expect(entries.map((e) => e.kind)).toEqual(["allDay", "allDay", "allDay"]);
  });

  it("uses the first of a clock time that happens twice", () => {
    // 01:30 on 2027-11-07 happens twice in New York; the first is still daylight time (UTC-4).
    const [e] = guestCalendarEntries([
      { ...base, localDate: "2027-11-07", startTime: "01:30", timeZone: "America/New_York" },
    ]);
    expect(e).toMatchObject({ kind: "timed", startsAt: "2027-11-07T05:30:00.000Z" });
  });

  it("keeps the same UID whether the entry is timed or all-day, so a re-download updates it", () => {
    const [timed] = guestCalendarEntries([
      { ...base, startTime: "18:00", timeZone: "Europe/Rome" },
    ]);
    const [allDay] = guestCalendarEntries([base]);
    expect(timed?.uid).toBe(allDay?.uid);
  });
});

describe("guest calendar identity", () => {
  const base = { name: "Dinner", localDate: "2027-06-12", attending: true };

  it("keeps two weddings' same-named events on one day apart", () => {
    const [a] = guestCalendarEntries([base], "Ada & Bo");
    const [b] = guestCalendarEntries([base], "Cy & Dee");
    expect(a?.uid).not.toBe(b?.uid);
    expect(a?.uid).toBe(guestCalendarEntries([base], "Ada & Bo")[0]?.uid);
  });

  it("numbers a timed entry above the all-day one it replaces, under the same id", () => {
    const [allDay] = guestCalendarEntries([base], "Ada & Bo");
    const [timed] = guestCalendarEntries(
      [{ ...base, startTime: "18:00", timeZone: "America/Chicago" }],
      "Ada & Bo",
    );
    expect(timed?.uid).toBe(allDay?.uid);
    expect(timed?.sequence).toBeGreaterThan(allDay?.sequence ?? 0);
  });
});
