import { describe, expect, it } from "vitest";
import { buildJourney, JOURNEY_ORDER, permittedJourney, type JourneyInput } from "./journey";

const fresh: JourneyInput = {
  basics: { guestTarget: null, hasBudgetTarget: false },
  venue: { date: null, booked: null, chosen: null, options: 0 },
  vendors: { decided: 0, open: [{ label: "Photographer", category: "photographer" }] },
  guests: { onList: 0, invited: 0, replied: 0, prioritized: 0, onEvents: 0 },
  days: { events: 0, withPlace: 0 },
  money: null,
};

const basicsSet: JourneyInput["basics"] = { guestTarget: 100, hasBudgetTarget: true };
const guests = (over: Partial<NonNullable<JourneyInput["guests"]>>) => ({
  ...fresh.guests!,
  ...over,
});

const status = (input: JourneyInput) =>
  Object.fromEntries(buildJourney(input).map((s) => [s.key, s.status]));
const stepOf = (input: JourneyInput, key: string) =>
  buildJourney(input).find((s) => s.key === key)!;

describe("buildJourney", () => {
  it("starts a new wedding on the basics, then events and the guest list before the venue (ADR-074)", () => {
    const steps = buildJourney(fresh);
    expect(steps.map((s) => s.key)).toEqual(JOURNEY_ORDER);
    expect(steps.map((s) => s.label)).toEqual([
      "The basics",
      "Your events",
      "Your guest list",
      "Your venue and date",
      "Your vendors",
      "Invitations and replies",
      "The days",
      "Paying along the way",
    ]);
    expect(steps.map((s) => s.status)).toEqual([
      "now",
      "later",
      "later",
      "later",
      "later",
      "later",
      "later",
      "later",
    ]);
    expect(steps[0]).toMatchObject({
      summary: "Still to add: your budget and a rough guest count.",
      action: { label: "Add the details", path: "settings/event" },
    });
    expect(steps[7]).toMatchObject({ summary: "Payments start once you book.", action: null });
  });

  it("asks the basics for the budget and a rough guest count, never the date", () => {
    const basics = (b: JourneyInput["basics"]) => stepOf({ ...fresh, basics: b }, "basics");
    expect(basics({ guestTarget: null, hasBudgetTarget: true }).summary).toBe(
      "Still to add: a rough guest count.",
    );
    expect(basics({ guestTarget: 80, hasBudgetTarget: false }).summary).toBe(
      "Still to add: your budget.",
    );
    // No date anywhere, and the basics are still done.
    expect(basics(basicsSet)).toMatchObject({
      status: "done",
      summary: "Budget and guest count are set.",
      action: null,
    });
  });

  it("moves on to the events once the basics are set, and is done with one event", () => {
    const at = (events: number) =>
      stepOf({ ...fresh, basics: basicsSet, days: { events, withPlace: 0 } }, "events");
    expect(at(0)).toMatchObject({
      status: "now",
      summary: "Add the ceremony, reception and anything else you're hosting.",
      action: { label: "Add your events", path: "plan/events?several=1", target: "events" },
    });
    expect(at(1)).toMatchObject({
      status: "done",
      summary: "You're hosting 1 event.",
      action: null,
    });
    expect(at(4).summary).toBe("You're hosting 4 events.");
  });

  describe("the guest list", () => {
    const ready = { ...fresh, basics: basicsSet, days: { events: 2, withPlace: 0 } };
    const at = (g: Partial<NonNullable<JourneyInput["guests"]>>, input: JourneyInput = ready) =>
      stepOf({ ...input, guests: guests(g) }, "guestList");

    it("starts the list", () => {
      expect(at({})).toMatchObject({
        status: "now",
        summary: "No one on your guest list yet.",
        action: { label: "Start your guest list", path: "guests", target: "guest-list" },
      });
    });

    it("is done once people are on it and the guest target gives a working headcount", () => {
      expect(at({ onList: 60 })).toMatchObject({
        status: "done",
        summary: "60 guests on your list; your target is 100.",
        action: { label: "Add guests to events", path: "guests?on=none", target: "guest-events" },
      });
    });

    it("says how far the list is over the target, and asks for priorities while none are set", () => {
      expect(at({ onList: 124 })).toMatchObject({
        summary: "124 guests on your list, 24 more than your target of 100.",
        action: { label: "Set priorities", path: "guests", target: "guest-priority" },
      });
      // Once someone has a priority, the next thing is putting guests on events.
      expect(at({ onList: 124, prioritized: 30 }).action).toMatchObject({
        label: "Add guests to events",
      });
      // Exactly at the target is not over it.
      expect(at({ onList: 100 }).action).toMatchObject({ label: "Add guests to events" });
    });

    it("waits for a headcount when there is no guest target and nobody is on an event", () => {
      const noTarget = { ...ready, basics: { guestTarget: null, hasBudgetTarget: true } };
      expect(at({ onList: 1 }, noTarget)).toMatchObject({
        status: "later",
        summary: "1 guest on your list, no guest target yet.",
        action: { label: "Add guests to events" },
      });
      // The basics come first, since they ask for the guest count.
      expect(status({ ...noTarget, guests: guests({ onList: 1 }) }).basics).toBe("now");
    });

    it("is done once an event's list has people, without a target, and names who is on none", () => {
      const noTarget = { ...ready, basics: { guestTarget: null, hasBudgetTarget: true } };
      expect(at({ onList: 124, onEvents: 112 }, noTarget)).toMatchObject({
        status: "done",
        summary: "124 guests on your list, no guest target yet. 12 aren't on any event yet.",
        action: { label: "Add guests to events", path: "guests?on=none", target: "guest-events" },
      });
      expect(at({ onList: 124, onEvents: 123 }).summary).toBe(
        "124 guests on your list, 24 more than your target of 100. 1 isn't on any event yet.",
      );
      // Everyone on an event: nothing left to do here.
      expect(at({ onList: 124, onEvents: 124, prioritized: 1 })).toMatchObject({
        summary: "124 guests on your list, 24 more than your target of 100.",
        action: null,
      });
      // Without events there is nothing to put guests on yet.
      const noEvents = { ...ready, days: { events: 0, withPlace: 0 } };
      expect(at({ onList: 60 }, noEvents)).toMatchObject({
        summary: "60 guests on your list; your target is 100.",
        action: null,
      });
    });

    it("is done once the venue is booked, list or not", () => {
      const booked = {
        ...ready,
        basics: { guestTarget: null, hasBudgetTarget: true },
        venue: { ...fresh.venue, booked: { name: "Hill House" } },
      };
      expect(at({}, booked).status).toBe("done");
      expect(at({ onList: 5 }, booked).status).toBe("done");
    });
  });

  it("moves to the venue and date once the guest list has a headcount, and follows it to booked", () => {
    const before = {
      ...fresh,
      basics: basicsSet,
      days: { events: 1, withPlace: 0 },
      guests: guests({ onList: 80 }),
    };
    const at = (venue: Partial<JourneyInput["venue"]>) =>
      stepOf({ ...before, venue: { ...fresh.venue, ...venue } }, "venue");
    expect(at({})).toMatchObject({
      status: "now",
      summary: "Find a place that fits your guest list and budget.",
      action: { label: "Find venues", path: "discover/venues" },
    });
    expect(at({ options: 1 }).action?.label).toBe("Find more venues");
    expect(at({ options: 3 })).toMatchObject({
      summary: "3 venues saved.",
      action: { label: "Compare them", path: "discover/venues" },
    });
    expect(at({ chosen: { id: "v1", name: "Hill House" }, options: 3 })).toMatchObject({
      summary: "Hill House is chosen, not booked yet.",
      action: { label: "Record the booking", path: "discover/v1/book", target: "book:v1" },
    });
    // The date waits for the venue, and shows wherever it was entered.
    expect(at({ date: "2027-06-05", options: 3 }).summary).toBe(
      "3 venues saved. Your date: June 5, 2027.",
    );
    expect(at({ booked: { name: "Hill House" }, options: 1 })).toMatchObject({
      status: "now",
      summary: "Booked: Hill House. No date yet.",
      action: { label: "Add your date", path: "settings/event", target: "settings:date" },
    });
    expect(at({ booked: { name: "Hill House" }, date: "2027-06-05", options: 1 })).toMatchObject({
      status: "done",
      summary: "Booked: Hill House. Your date: June 5, 2027.",
      action: null,
    });
  });

  it("no longer says the venue comes first", () => {
    for (const step of buildJourney(fresh)) expect(step.summary).not.toMatch(/comes first/);
  });

  it("points at the next kind of vendor, and is done when none is left", () => {
    const step = (vendors: JourneyInput["vendors"]) => stepOf({ ...fresh, vendors }, "vendors");
    expect(step(fresh.vendors).summary).toBe("1 kind of vendor still to choose.");
    expect(step({ decided: 2, open: fresh.vendors.open }).summary).toBe(
      "2 chosen or booked, 1 still to choose.",
    );
    expect(step(fresh.vendors).action).toEqual({
      label: "Next: Photographer",
      path: "discover/vendors?category=photographer",
      target: "vendor:photographer",
    });
    expect(step({ decided: 5, open: [] })).toMatchObject({ status: "done", action: null });
  });

  it("leaves both guest steps out for people who can't see guests", () => {
    expect(buildJourney({ ...fresh, guests: null }).map((s) => s.key)).toEqual([
      "basics",
      "events",
      "venue",
      "vendors",
      "days",
      "money",
    ]);
    // With the basics and events done, the venue is next for them.
    expect(
      status({ ...fresh, basics: basicsSet, days: { events: 1, withPlace: 0 }, guests: null })
        .venue,
    ).toBe("now");
  });

  it("follows invitations from links to replies, after the guest list", () => {
    const step = (g: Partial<NonNullable<JourneyInput["guests"]>>) =>
      stepOf({ ...fresh, guests: guests(g) }, "replies");
    expect(step({})).toMatchObject({
      label: "Invitations and replies",
      summary: "Invitations come once your guest list has people on it.",
      action: null,
    });
    expect(step({ onList: 40 })).toMatchObject({
      summary: "40 guests on your list, none invited yet.",
      action: { label: "Invite guests", path: "guests/invitations", target: "invite" },
    });
    expect(step({ onList: 40, invited: 40, replied: 12 })).toMatchObject({
      summary: "12 of 40 event replies are in.",
      action: { label: "See replies" },
    });
    expect(step({ onList: 40, invited: 40, replied: 40 }).status).toBe("done");
  });

  it("gives each event a place before the day itself", () => {
    expect(stepOf(fresh, "days")).toMatchObject({
      summary: "Each event gets a place, then a schedule.",
      action: null,
    });
    expect(stepOf({ ...fresh, days: { events: 2, withPlace: 1 } }, "days")).toMatchObject({
      status: "later",
      summary: "1 of 2 events have a place.",
      action: { label: "Open your events" },
    });
    expect(stepOf({ ...fresh, days: { events: 2, withPlace: 2 } }, "days")).toMatchObject({
      status: "done",
      action: { label: "Plan the day" },
    });
  });

  it("shows money paid against booked, and makes an overdue payment the step to do now", () => {
    const money: JourneyInput["money"] = {
      currency: "USD",
      committedMinor: 1_000_000,
      paidMinor: 250_000,
      nextDue: {
        commitmentId: "c1",
        bookingTitle: "Hill House",
        dueOn: "2027-01-15",
        outstandingMinor: 750_000,
        overdue: true,
      },
    };
    const steps = buildJourney({ ...fresh, money });
    const pay = steps.find((s) => s.key === "money")!;
    expect(pay).toMatchObject({
      status: "now",
      summary: "$2,500.00 paid of $10,000.00 booked.",
      action: { label: "Past due: $7,500.00 on January 15, 2027", path: "plan/budget/bookings/c1" },
    });
    expect(steps.filter((s) => s.status === "now")).toHaveLength(1);
    expect(
      stepOf({ ...fresh, money: { ...money, paidMinor: 1_000_000, nextDue: null } }, "money"),
    ).toMatchObject({ status: "done", action: null });
  });

  it("keeps every step but drops actions this member can't take", () => {
    const chosen = {
      ...fresh,
      venue: { ...fresh.venue, chosen: { id: "v1", name: "Garden House" }, options: 1 },
    };
    const none = { settings: false, vendors: false, guests: false, budget: false };
    const steps = permittedJourney(buildJourney(chosen), none);
    expect(steps).toHaveLength(8);
    const action = (list: typeof steps, key: string) => list.find((s) => s.key === key)!.action;
    expect(action(steps, "basics")).toBeNull();
    expect(action(steps, "venue")).toBeNull();
    expect(action(steps, "vendors")).toBeNull();
    expect(action(steps, "guestList")).toBeNull();
    // Opening events is open to every member.
    expect(action(steps, "events")?.target).toBe("events");
    // Recording a booking needs vendors and budget both.
    const vendorsOnly = permittedJourney(buildJourney(chosen), { ...none, vendors: true });
    expect(action(vendorsOnly, "venue")).toBeNull();
    const both = permittedJourney(buildJourney(chosen), { ...none, vendors: true, budget: true });
    expect(action(both, "venue")?.target).toBe("book:v1");
    // Adding the date is a settings change.
    const booked = { ...fresh, venue: { ...fresh.venue, booked: { name: "Garden House" } } };
    expect(
      action(permittedJourney(buildJourney(booked), { ...none, vendors: true }), "venue"),
    ).toBeNull();
    expect(
      action(permittedJourney(buildJourney(booked), { ...none, settings: true }), "venue")?.target,
    ).toBe("settings:date");
    // Invitations follow the guest permission.
    const listed = { ...fresh, guests: guests({ onList: 5 }) };
    expect(action(permittedJourney(buildJourney(listed), none), "replies")).toBeNull();
    expect(
      action(permittedJourney(buildJourney(listed), { ...none, guests: true }), "replies")?.target,
    ).toBe("invite");
  });
});
