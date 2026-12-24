import { describe, expect, it } from "vitest";
import { buildMasterAgenda, groupAgendaByDay } from "./master";
import type { AgendaItem } from "./timeline";

const NY = "America/New_York";
const LON = "Europe/London";

function item(
  id: string,
  startsAt: string,
  extra: Partial<AgendaItem & { eventId: string }> = {},
): AgendaItem & { eventId: string } {
  return {
    id,
    title: id,
    startsAt,
    endsAt: null,
    timezone: NY,
    status: "scheduled",
    assigneeUserId: null,
    vendorId: null,
    responsibleLabel: null,
    eventId: "e1",
    ...extra,
  };
}

describe("groupAgendaByDay", () => {
  it("returns nothing for no items", () => {
    expect(groupAgendaByDay([])).toEqual([]);
  });

  it("groups by the local date in the item's zone, not UTC", () => {
    // 11:30 PM in New York on June 12 is already June 13 in UTC.
    const days = groupAgendaByDay([
      item("late", "2027-06-13T03:30:00Z"),
      item("dinner", "2027-06-12T23:00:00Z"),
    ]);
    expect(days.map((d) => d.key)).toEqual(["2027-06-12"]);
    expect(days[0]!.items.map((i) => i.id)).toEqual(["dinner", "late"]);
  });

  it("orders days by date and items by time, whatever the input order", () => {
    const days = groupAgendaByDay([
      item("sun", "2027-06-13T15:00:00Z"),
      item("fri", "2027-06-11T22:00:00Z"),
      item("sat-late", "2027-06-12T22:00:00Z"),
      item("sat", "2027-06-12T18:00:00Z"),
    ]);
    expect(days.map((d) => [d.key, d.items.map((i) => i.id)])).toEqual([
      ["2027-06-11", ["fri"]],
      ["2027-06-12", ["sat", "sat-late"]],
      ["2027-06-13", ["sun"]],
    ]);
  });

  it("keeps one section per date when zones interleave", () => {
    // London 1:00 AM June 13 (00:00Z) falls between two New York June 12 items.
    const days = groupAgendaByDay([
      item("ny-1", "2027-06-12T22:00:00Z"),
      item("lon", "2027-06-13T00:00:00Z", { timezone: LON }),
      item("ny-2", "2027-06-13T02:00:00Z"),
    ]);
    expect(days.map((d) => [d.key, d.items.map((i) => i.id)])).toEqual([
      ["2027-06-12", ["ny-1", "ny-2"]],
      ["2027-06-13", ["lon"]],
    ]);
  });
});

describe("buildMasterAgenda", () => {
  const events = [
    { id: "e1", name: "Ceremony" },
    { id: "e2", name: "Reception" },
    { id: "e3", name: "Brunch" },
  ];

  it("merges every event's items in time order and names the event on each", () => {
    const m = buildMasterAgenda(events, [
      item("toast", "2027-06-12T23:00:00Z", { eventId: "e2" }),
      item("vows", "2027-06-12T20:00:00Z", { eventId: "e1" }),
      item("arrive", "2027-06-12T21:30:00Z", { eventId: "e2" }),
    ]);
    expect(m.days).toHaveLength(1);
    expect(m.days[0]!.items.map((i) => [i.id, i.eventName])).toEqual([
      ["vows", "Ceremony"],
      ["arrive", "Reception"],
      ["toast", "Reception"],
    ]);
    expect(m.emptyEvents).toEqual([{ id: "e3", name: "Brunch" }]);
    expect(m.zones).toEqual([NY]);
  });

  it("leaves cancelled items out and counts them; an event with only cancelled items is empty", () => {
    const m = buildMasterAgenda(events, [
      item("vows", "2027-06-12T20:00:00Z", { eventId: "e1" }),
      item("old", "2027-06-12T21:00:00Z", { eventId: "e2", status: "cancelled" }),
    ]);
    expect(m.days.flatMap((d) => d.items.map((i) => i.id))).toEqual(["vows"]);
    expect(m.cancelledCount).toBe(1);
    expect(m.emptyEvents.map((e) => e.id)).toEqual(["e2", "e3"]);
  });

  it("drops items for events the member cannot see", () => {
    const m = buildMasterAgenda(
      [{ id: "e1", name: "Ceremony" }],
      [
        item("vows", "2027-06-12T20:00:00Z"),
        item("hidden", "2027-06-12T21:00:00Z", { eventId: "other" }),
      ],
    );
    expect(m.days.flatMap((d) => d.items.map((i) => i.id))).toEqual(["vows"]);
    expect(m.cancelledCount).toBe(0);
  });

  it("lists every zone used, so the page can label times when they differ", () => {
    const m = buildMasterAgenda(events, [
      item("welcome", "2027-06-10T18:00:00Z", { eventId: "e3", timezone: LON }),
      item("vows", "2027-06-12T20:00:00Z", { eventId: "e1" }),
    ]);
    expect(m.zones).toEqual([LON, NY]);
  });

  it("is empty with every event named when there are no items", () => {
    const m = buildMasterAgenda(events, []);
    expect(m.days).toEqual([]);
    expect(m.emptyEvents).toHaveLength(3);
    expect(m.zones).toEqual([]);
  });
});
