import { describe, expect, it } from "vitest";
import { agendaDigest, dayStrip, durationLabel } from "./digest";
import type { AgendaItem } from "./timeline";

const item = (id: string, start: string, over: Partial<AgendaItem> = {}): AgendaItem => ({
  id,
  title: `Item ${id}`,
  startsAt: `2027-06-12T${start}:00Z`,
  endsAt: null,
  timezone: "America/New_York",
  status: "scheduled",
  assigneeUserId: null,
  vendorId: null,
  responsibleLabel: "Sam",
  ...over,
});

describe("agendaDigest", () => {
  it("is empty with no items", () => {
    expect(agendaDigest([])).toEqual({
      count: 0,
      cancelled: 0,
      span: null,
      first: [],
      more: 0,
      unassigned: 0,
      overlaps: 0,
    });
  });

  it("counts scheduled items in order, keeps the first few and counts the rest", () => {
    const d = agendaDigest(
      [item("c", "20:00"), item("a", "18:00"), item("b", "19:00"), item("d", "21:00")],
      3,
    );
    expect(d.count).toBe(4);
    expect(d.first.map((i) => i.id)).toEqual(["a", "b", "c"]);
    expect(d.more).toBe(1);
  });

  it("runs from the first start to the latest end, an item without an end counting by its start", () => {
    const d = agendaDigest([
      item("a", "18:00", { endsAt: "2027-06-12T23:30:00Z" }),
      item("b", "22:00"),
    ]);
    expect(d.span).toEqual({
      startsAt: "2027-06-12T18:00:00Z",
      endsAt: "2027-06-12T23:30:00Z",
      timezone: "America/New_York",
    });
  });

  it("leaves cancelled items out of the count, span and preview, and counts them apart", () => {
    const d = agendaDigest([item("a", "18:00", { status: "cancelled" }), item("b", "19:00")]);
    expect(d).toMatchObject({
      count: 1,
      cancelled: 1,
      first: [expect.objectContaining({ id: "b" })],
    });
    expect(d.span?.startsAt).toBe("2027-06-12T19:00:00Z");
  });

  it("counts items with nobody in charge (no member, vendor or named person; blank is none)", () => {
    const d = agendaDigest([
      item("a", "18:00", { responsibleLabel: null }),
      item("b", "19:00", { responsibleLabel: "  " }),
      item("c", "20:00", { responsibleLabel: null, vendorId: "v1" }),
      item("d", "21:00", { responsibleLabel: null, assigneeUserId: "u1" }),
      item("e", "22:00", { responsibleLabel: null, status: "cancelled" }),
    ]);
    expect(d.unassigned).toBe(2);
  });

  it("counts overlaps the agenda warns about: the same person at once", () => {
    const d = agendaDigest([
      item("a", "18:00", { endsAt: "2027-06-12T19:00:00Z" }),
      item("b", "18:30", { endsAt: "2027-06-12T19:30:00Z" }),
      item("c", "19:30", { responsibleLabel: "Alex" }),
    ]);
    expect(d.overlaps).toBe(1);
  });
});

describe("durationLabel", () => {
  it("reads minutes, hours, and both", () => {
    expect(durationLabel("2027-06-12T18:00:00Z", "2027-06-12T18:45:00Z")).toBe("45 min");
    expect(durationLabel("2027-06-12T18:00:00Z", "2027-06-12T19:00:00Z")).toBe("1 hr");
    expect(durationLabel("2027-06-12T18:00:00Z", "2027-06-12T20:15:00Z")).toBe("2 hr 15 min");
  });

  it("is null without an end or with an end that isn't after the start", () => {
    expect(durationLabel("2027-06-12T18:00:00Z", null)).toBeNull();
    expect(durationLabel("2027-06-12T18:00:00Z", "2027-06-12T18:00:00Z")).toBeNull();
    expect(durationLabel("2027-06-12T18:00:00Z", "2027-06-12T17:00:00Z")).toBeNull();
  });
});

describe("dayStrip", () => {
  it("is empty with nothing scheduled", () => {
    expect(dayStrip([])).toEqual({ blocks: [], lanes: 0 });
    expect(dayStrip([item("a", "18:00", { status: "cancelled" })])).toEqual({
      blocks: [],
      lanes: 0,
    });
  });

  it("lays items along the day from the first start to the last end", () => {
    const { blocks, lanes } = dayStrip([
      item("a", "18:00", { endsAt: "2027-06-12T19:00:00Z" }),
      item("b", "19:00", { endsAt: "2027-06-12T22:00:00Z" }),
    ]);
    expect(lanes).toBe(1);
    expect(blocks.map((b) => [b.id, b.left, b.width, b.lane])).toEqual([
      ["a", 0, 25, 0],
      ["b", 25, 75, 0],
    ]);
  });

  it("puts an overlapping item in the next lane, and touching items in the same one", () => {
    const { blocks, lanes } = dayStrip([
      item("a", "18:00", { endsAt: "2027-06-12T20:00:00Z" }),
      item("b", "19:00", { endsAt: "2027-06-12T21:00:00Z" }),
      item("c", "20:00", { endsAt: "2027-06-12T22:00:00Z" }),
    ]);
    expect(lanes).toBe(2);
    expect(blocks.map((b) => b.lane)).toEqual([0, 1, 0]);
  });

  it("draws an item without an end as a moment, and marks nobody in charge", () => {
    const { blocks } = dayStrip([
      item("a", "18:00", { endsAt: "2027-06-12T20:00:00Z" }),
      item("b", "19:00", { responsibleLabel: null }),
    ]);
    expect(blocks[1]).toMatchObject({ width: 0, left: 50, unassigned: true });
    expect(blocks[0]!.unassigned).toBe(false);
  });
});
