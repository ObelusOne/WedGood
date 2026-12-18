import { describe, expect, it } from "vitest";
import { agendaPosition, describeAgendaPosition, untilLabel } from "./now";

const at = (hhmm: string) => `2027-06-12T${hhmm}:00.000Z`;
const item = (
  id: string,
  title: string,
  start: string,
  end: string | null,
  status: "scheduled" | "cancelled" = "scheduled",
) => ({ id, title, startsAt: at(start), endsAt: end ? at(end) : null, status });

const fmt = {
  time: (iso: string) => iso.slice(11, 16),
  day: () => "Saturday, June 12",
  sameDay: (iso: string) => iso.startsWith("2027-06-12"),
};

const items = [
  item("a", "Guest arrival", "16:00", "17:00"),
  item("b", "Ceremony", "17:30", "18:00"),
  item("c", "Toast", "19:00", null),
];

describe("agendaPosition", () => {
  it("is empty without scheduled items, ignoring cancelled ones", () => {
    expect(agendaPosition([], new Date(at("12:00"))).kind).toBe("empty");
    const cancelled = [item("x", "Cancelled thing", "16:00", "17:00", "cancelled")];
    expect(agendaPosition(cancelled, new Date(at("16:30"))).kind).toBe("empty");
  });

  it("is before the day until the first item starts", () => {
    const p = agendaPosition(items, new Date(at("12:00")));
    expect(p.kind).toBe("before");
    if (p.kind === "before") expect(p.next.title).toBe("Guest arrival");
  });

  it("is during an item with an end, naming what follows", () => {
    const p = agendaPosition(items, new Date(at("16:30")));
    expect(p.kind).toBe("during");
    if (p.kind === "during") {
      expect(p.current.map((i) => i.title)).toEqual(["Guest arrival"]);
      expect(p.next?.title).toBe("Ceremony");
    }
  });

  it("treats an item's end as exclusive and its start as inclusive", () => {
    expect(agendaPosition(items, new Date(at("17:00"))).kind).toBe("between");
    expect(agendaPosition(items, new Date(at("17:30"))).kind).toBe("during");
  });

  it("lists overlapping items together", () => {
    const overlap = [
      item("a", "Photos", "16:00", "17:00"),
      item("b", "Cocktails", "16:30", "17:30"),
    ];
    const p = agendaPosition(overlap, new Date(at("16:45")));
    expect(p.kind).toBe("during");
    if (p.kind === "during") expect(p.current).toHaveLength(2);
  });

  it("never calls an item without an end time underway", () => {
    const p = agendaPosition(items, new Date(at("19:10")));
    expect(p.kind).toBe("done");
    if (p.kind === "done") expect(p.last.title).toBe("Toast");
  });

  it("is between items when something has started and something is still to come", () => {
    const p = agendaPosition(items, new Date(at("18:30")));
    expect(p.kind).toBe("between");
    if (p.kind === "between") expect(p.next.title).toBe("Toast");
  });

  it("skips a cancelled item that would otherwise be underway", () => {
    const withCancelled = [
      item("a", "Cancelled", "16:00", "17:00", "cancelled"),
      ...items.slice(1),
    ];
    expect(agendaPosition(withCancelled, new Date(at("16:30"))).kind).toBe("before");
  });
});

describe("untilLabel", () => {
  it("reads minutes, hours and days, never negative", () => {
    const from = new Date(at("12:00"));
    expect(untilLabel(from, new Date(at("12:00")))).toBe("now");
    expect(untilLabel(from, new Date(at("12:01")))).toBe("in 1 minute");
    expect(untilLabel(from, new Date(at("12:15")))).toBe("in 15 minutes");
    expect(untilLabel(from, new Date(at("14:05")))).toBe("in 2 hours 5 minutes");
    expect(untilLabel(from, new Date(at("13:00")))).toBe("in 1 hour");
    expect(untilLabel(from, new Date("2027-06-14T12:00:00.000Z"))).toBe("in 2 days");
    expect(untilLabel(from, new Date(at("11:00")))).toBe("now");
  });
});

describe("describeAgendaPosition", () => {
  it("says what is happening now, until when, and what comes next", () => {
    const now = new Date(at("16:30"));
    expect(describeAgendaPosition(agendaPosition(items, now), now, fmt)).toEqual({
      headline: "Now: Guest arrival",
      detail: "Until 17:00. Then Ceremony at 17:30.",
    });
  });

  it("says up next with a countdown, and names the day when it is not today", () => {
    const now = new Date(at("12:00"));
    expect(describeAgendaPosition(agendaPosition(items, now), now, fmt).headline).toBe(
      "Up next: Guest arrival at 16:00",
    );
    const tomorrow = [item("z", "Brunch", "16:00", null)].map((i) => ({
      ...i,
      startsAt: "2027-06-13T16:00:00.000Z",
    }));
    const text = describeAgendaPosition(agendaPosition(tomorrow, now), now, fmt);
    expect(text.headline).toBe("Up next: Brunch at Saturday, June 12, 16:00");
  });

  it("is honest in the gaps and after the last item", () => {
    const gap = new Date(at("18:30"));
    expect(describeAgendaPosition(agendaPosition(items, gap), gap, fmt).detail).toBe(
      "in 30 minutes. Nothing is underway right now.",
    );
    const late = new Date(at("20:00"));
    expect(describeAgendaPosition(agendaPosition(items, late), late, fmt)).toEqual({
      headline: "Nothing more is scheduled",
      detail: "The last item, Toast, began at 19:00.",
    });
    expect(describeAgendaPosition({ kind: "empty" }, late, fmt).headline).toBe("No agenda yet");
  });
});
