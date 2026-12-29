import { describe, expect, it } from "vitest";
import type { EventDemand } from "@/domain/events/demand";
import { dashboardAttention, dashboardRows, type DashboardInput } from "./dashboard";

const now = new Date("2027-05-01T12:00:00Z");

const demand = (over: Partial<EventDemand> = {}): EventDemand => ({
  eventId: "e",
  invited: 10,
  yes: 4,
  waitingOpen: 3,
  waitingClosed: 1,
  notSentOpen: 0,
  notSentClosed: 0,
  no: 2,
  openPlusOnes: 2,
  seatedConfirmed: 0,
  seatedTentative: 0,
  yesWithoutMeal: 1,
  meals: [{ id: "fish", name: "Fish", active: true, count: 3 }],
  waiting: 4,
  notSent: 0,
  planningNumber: 7,
  waitingCounted: 3,
  openPlusOnesCounted: 0,
  basis: "auto",
  includeOpenPlusOnes: false,
  needSeat: 4,
  ...over,
});

const events = [
  { id: "rec", name: "Reception", timeZone: "America/Toronto" },
  { id: "golf", name: "Golf outing", timeZone: "America/Toronto" },
];

const manager: DashboardInput = {
  events,
  demand: new Map([["rec", demand()]]),
  totalsVisible: true,
  deadlines: new Map([
    ["rec", ["2027-05-20T03:59:59Z", "2027-04-20T03:59:59Z", "2027-05-10T03:59:59Z"]],
  ]),
  listed: new Map([
    ["rec", 12],
    ["golf", 0],
  ]),
  reminded: new Map([["rec", 3]]),
  capacities: new Map([
    ["rec", { value: 10, source: "event" as const }],
    ["golf", { value: 20, source: "event" as const }],
  ]),
  now,
};

describe("dashboardRows", () => {
  it("gives each event its list, links, replies, the next reply date and room", () => {
    const [rec, golf] = dashboardRows(manager);
    expect(rec).toEqual({
      eventId: "rec",
      name: "Reception",
      timeZone: "America/Toronto",
      counts: {
        withLink: 10,
        attending: 4,
        declined: 2,
        waiting: 4,
        late: 1,
        notSent: 0,
        openPlusOnes: 2,
        withoutMeal: 1,
      },
      onList: 12,
      reminded: 3,
      // The past date is ignored; two different days ahead.
      nextReplyBy: "2027-05-10T03:59:59Z",
      severalReplyDates: true,
      room: { state: "short", capacity: 10, planning: 12, shortBy: 2 },
    });
    // An event nobody has a link to yet: zeros, never missing, and no list means no count to fit.
    expect(golf).toMatchObject({
      counts: { withLink: 0, attending: 0, waiting: 0, withoutMeal: null },
      onList: 0,
      reminded: 0,
      nextReplyBy: null,
      room: { state: "unknown", reason: "no_count" },
    });
  });

  it("keeps an unknown capacity unknown, never fitting", () => {
    const [rec] = dashboardRows({ ...manager, capacities: new Map() });
    expect(rec?.room).toEqual({ state: "unknown", reason: "no_capacity" });
  });

  it("leaves meals out for an event that offers none", () => {
    const [rec] = dashboardRows({
      ...manager,
      demand: new Map([
        ["rec", demand({ meals: [{ id: "x", name: "X", active: false, count: 0 }] })],
      ]),
    });
    expect(rec?.counts?.withoutMeal).toBeNull();
  });

  it("gives members who can't see the guest list counts only, and no totals unless shared", () => {
    const shared = dashboardRows({ ...manager, listed: null, reminded: null, capacities: null });
    expect(shared[0]).toMatchObject({ onList: null, reminded: null, room: null });
    expect(shared[0]?.counts?.attending).toBe(4);
    const hidden = dashboardRows({
      ...manager,
      demand: new Map(),
      totalsVisible: false,
      deadlines: new Map(),
      listed: null,
      reminded: null,
      capacities: null,
    });
    expect(hidden.map((r) => r.counts)).toEqual([null, null]);
  });
});

describe("dashboardAttention", () => {
  it("lists guests on no event, then each event's late replies, plus-one places and meals", () => {
    const items = dashboardAttention({
      rows: dashboardRows(manager),
      onNoEvent: 5,
      canManageGuests: true,
    });
    expect(items.map((i) => [i.text, i.path])).toEqual([
      ["5 guests aren't on any event yet", "guests?on=none"],
      ["1 guest didn't answer by the reply date for Reception", "guests?event=rec&reply=late"],
      ["2 plus-one places not named yet for Reception", "guests/invitations?tab=event-rec"],
      ["1 guest attending Reception without a meal", "guests?event=rec&reply=no_meal"],
    ]);
  });

  it("says nothing when all is well, and one guest reads as one", () => {
    const calm = demand({ waitingClosed: 0, openPlusOnes: 0, yesWithoutMeal: 0 });
    const rows = dashboardRows({ ...manager, demand: new Map([["rec", calm]]) });
    expect(dashboardAttention({ rows, onNoEvent: 0, canManageGuests: true })).toEqual([]);
    expect(dashboardAttention({ rows, onNoEvent: 1, canManageGuests: true })[0]?.text).toBe(
      "1 guest isn't on any event yet",
    );
  });

  it("doesn't ask to put guests on events before there are any", () => {
    expect(dashboardAttention({ rows: [], onNoEvent: 4, canManageGuests: true })).toEqual([]);
  });

  it("gives other members the counts without links", () => {
    const rows = dashboardRows({ ...manager, listed: null, reminded: null, capacities: null });
    const items = dashboardAttention({ rows, onNoEvent: null, canManageGuests: false });
    expect(items).toHaveLength(3);
    expect(items.every((i) => i.path === null)).toBe(true);
  });
});
