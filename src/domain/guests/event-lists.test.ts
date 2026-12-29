import { describe, expect, it } from "vitest";
import {
  guestEventStatuses,
  guestEventsInput,
  noEventChanges,
  planEventAdd,
  planEventRemoval,
  planGuestEventChanges,
  type EventListItem,
} from "./event-lists";

const item = (id: string, events: [string, boolean][] = []): EventListItem => ({
  id,
  name: id,
  events: Object.fromEntries(events),
});
const ids = (list: readonly EventListItem[]) => list.map((i) => i.id);

describe("guestEventStatuses", () => {
  it("shows replies for linked events and No link yet for the rest, once each", () => {
    expect(
      guestEventStatuses(new Set(["cer", "golf", "rec"]), [
        { eventId: "cer", answer: "yes", isPlusOne: false },
        { eventId: "rec", answer: "waiting", isPlusOne: true },
      ]),
    ).toEqual([
      { eventId: "cer", status: "yes", isPlusOne: false },
      { eventId: "rec", status: "waiting", isPlusOne: true },
      { eventId: "golf", status: "no_link", isPlusOne: false },
    ]);
  });

  it("is empty with no list and no link", () => {
    expect(guestEventStatuses(undefined, undefined)).toEqual([]);
    expect(guestEventStatuses(new Set(), [])).toEqual([]);
  });
});

describe("planEventAdd", () => {
  it("adds each guest to the chosen events they are missing", () => {
    const plan = planEventAdd(
      [
        item("a"),
        item("b", [["cer", true]]),
        item("c", [
          ["cer", false],
          ["golf", false],
        ]),
      ],
      ["cer", "golf", "cer"],
    );
    expect(ids(plan.change)).toEqual(["a", "b"]);
    expect(ids(plan.unchanged)).toEqual(["c"]);
    expect(plan.additions).toBe(3);
  });
});

describe("planEventRemoval", () => {
  it("takes off planned guests, leaves others and skips guests with a link", () => {
    const plan = planEventRemoval(
      [item("planned", [["golf", false]]), item("linked", [["golf", true]]), item("off")],
      "golf",
    );
    expect(ids(plan.change)).toEqual(["planned"]);
    expect(ids(plan.skipped)).toEqual(["linked"]);
    expect(ids(plan.unchanged)).toEqual(["off"]);
  });
});

describe("planGuestEventChanges", () => {
  const order = ["ceremony", "reception", "golf", "brunch"];
  const on = { ceremony: true, reception: false, golf: false };

  it("changes nothing while the boxes match what the guest was on", () => {
    const plan = planGuestEventChanges(on, new Set(["ceremony", "reception", "golf"]), order);
    expect(plan).toEqual({ add: [], remove: [], removeLinked: [] });
    expect(noEventChanges(plan)).toBe(true);
  });

  it("splits unticked events by whether the guest has a link, and lists ticked ones to add", () => {
    const plan = planGuestEventChanges(on, new Set(["golf", "brunch"]), order);
    expect(plan).toEqual({ add: ["brunch"], remove: ["reception"], removeLinked: ["ceremony"] });
    expect(noEventChanges(plan)).toBe(false);
  });

  it("follows the page's order, not the order boxes were ticked, and ignores unknown events", () => {
    const plan = planGuestEventChanges({}, new Set(["brunch", "elsewhere", "ceremony"]), order);
    expect(plan.add).toEqual(["ceremony", "brunch"]);
  });
});

describe("guestEventsInput", () => {
  it("keeps the events' order, marks links, words replies and drops unknown events", () => {
    const input = guestEventsInput(
      [
        { id: "ceremony", name: "Ceremony" },
        { id: "golf", name: "Golf outing" },
        { id: "brunch", name: "Brunch" },
      ],
      [
        { eventId: "golf", status: "no_link", isPlusOne: false },
        { eventId: "ceremony", status: "yes", isPlusOne: true },
        { eventId: "gone", status: "waiting", isPlusOne: false },
      ],
    );
    expect(input.all.map((e) => e.id)).toEqual(["ceremony", "golf", "brunch"]);
    expect(input.on).toEqual({ ceremony: true, golf: false });
    expect(input.labels).toEqual({ ceremony: "Attending (plus-one)" });
  });
});
