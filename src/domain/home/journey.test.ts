import { describe, expect, it } from "vitest";
import { buildJourney, permittedJourney, type JourneyInput } from "./journey";

const fresh: JourneyInput = {
  basics: { hasDate: false, hasGuestTarget: false, hasBudgetTarget: false },
  venue: { booked: null, chosen: null, options: 0 },
  vendors: { decided: 0, open: [{ label: "Photographer", category: "photographer" }] },
  guests: { onList: 0, invited: 0, replied: 0 },
  days: { events: 0, withPlace: 0 },
  money: null,
};

const status = (input: JourneyInput) =>
  Object.fromEntries(buildJourney(input).map((s) => [s.key, s.status]));

describe("buildJourney", () => {
  it("starts a new wedding on the basics, in the natural order, with nothing invented", () => {
    const steps = buildJourney(fresh);
    expect(steps.map((s) => s.key)).toEqual([
      "basics",
      "venue",
      "vendors",
      "guests",
      "days",
      "money",
    ]);
    expect(steps.map((s) => s.status)).toEqual([
      "now",
      "later",
      "later",
      "later",
      "later",
      "later",
    ]);
    expect(steps[0]).toMatchObject({
      summary: "Still to add: your date, guest count, budget.",
      action: { label: "Add the details", path: "settings/event" },
    });
    expect(steps[5]).toMatchObject({ summary: "Payments start once you book.", action: null });
  });

  it("moves to the venue once the basics are set, and follows it from saved to booked", () => {
    const basics = { hasDate: true, hasGuestTarget: true, hasBudgetTarget: true };
    const at = (venue: JourneyInput["venue"]) =>
      buildJourney({ ...fresh, basics, venue }).find((s) => s.key === "venue")!;
    expect(at({ booked: null, chosen: null, options: 0 })).toMatchObject({
      status: "now",
      action: { label: "Find venues" },
    });
    expect(at({ booked: null, chosen: null, options: 3 })).toMatchObject({
      summary: "3 venues saved.",
      action: { label: "Compare them", path: "discover/venues" },
    });
    expect(
      at({ booked: null, chosen: { id: "v1", name: "Hill House" }, options: 3 }),
    ).toMatchObject({ action: { label: "Record the booking", path: "discover/v1/book" } });
    expect(at({ booked: { name: "Hill House" }, chosen: null, options: 1 })).toMatchObject({
      status: "done",
      summary: "Booked: Hill House.",
      action: null,
    });
  });

  it("points at the next kind of vendor, and is done when none is left", () => {
    const step = (vendors: JourneyInput["vendors"]) =>
      buildJourney({ ...fresh, vendors }).find((s) => s.key === "vendors")!;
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

  it("leaves guests out for people who can't see them", () => {
    expect(buildJourney({ ...fresh, guests: null }).map((s) => s.key)).not.toContain("guests");
  });

  it("follows guests from list to invitations to replies", () => {
    const step = (guests: JourneyInput["guests"]) =>
      buildJourney({ ...fresh, guests }).find((s) => s.key === "guests")!;
    expect(step({ onList: 40, invited: 0, replied: 0 }).action?.label).toBe("Invite guests");
    expect(step({ onList: 40, invited: 40, replied: 12 })).toMatchObject({
      summary: "12 of 40 event replies are in.",
    });
    expect(step({ onList: 40, invited: 40, replied: 40 }).status).toBe("done");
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
      buildJourney({ ...fresh, money: { ...money, paidMinor: 1_000_000, nextDue: null } }).find(
        (s) => s.key === "money",
      ),
    ).toMatchObject({ status: "done", action: null });
  });

  it("asks for a place for each event before the day itself", () => {
    expect(status({ ...fresh, days: { events: 2, withPlace: 1 } }).days).toBe("later");
    const [, , , , d] = buildJourney({ ...fresh, days: { events: 2, withPlace: 2 } });
    expect(d).toMatchObject({ status: "done", action: { label: "Plan the day" } });
  });

  it("keeps every step but drops actions this member can't take", () => {
    const chosen = {
      ...fresh,
      venue: { booked: null, chosen: { id: "v1", name: "Garden House" }, options: 1 },
    };
    const none = { settings: false, vendors: false, guests: false, budget: false };
    const steps = permittedJourney(buildJourney(chosen), none);
    expect(steps).toHaveLength(6);
    expect(steps.find((s) => s.key === "basics")!.action).toBeNull();
    expect(steps.find((s) => s.key === "venue")!.action).toBeNull();
    expect(steps.find((s) => s.key === "vendors")!.action).toBeNull();
    expect(steps.find((s) => s.key === "guests")!.action).toBeNull();
    // Opening events is open to every member.
    expect(steps.find((s) => s.key === "days")!.action?.target).toBe("events");
    // Recording a booking needs vendors and budget both.
    const vendorsOnly = permittedJourney(buildJourney(chosen), { ...none, vendors: true });
    expect(vendorsOnly.find((s) => s.key === "venue")!.action).toBeNull();
    const both = permittedJourney(buildJourney(chosen), { ...none, vendors: true, budget: true });
    expect(both.find((s) => s.key === "venue")!.action?.target).toBe("book:v1");
  });
});
