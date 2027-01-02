import { describe, expect, it } from "vitest";
import type { AttentionItem } from "@/domain/attention/attention";
import { parseDateOnly } from "@/domain/dates/date-only";
import { buildJourney, permittedJourney, type JourneyInput } from "./journey";
import { nextActions, type HomeFacts } from "./next-actions";
import { chooseNextUp, leadsWithStep, rankNextUp, taskTarget, type NextUpInput } from "./next-up";

const today = parseDateOnly("2027-01-20");

function item(
  over: Partial<AttentionItem> & Pick<AttentionItem, "kind" | "subjectId">,
): AttentionItem {
  return {
    key: `${over.kind}:${over.subjectId}`,
    eventId: null,
    severity: "check",
    title: `${over.kind} title`,
    detail: `${over.kind} detail`,
    touches: "",
    fix: "",
    path: "plan",
    cta: "Open",
    fingerprint: "f",
    dueOn: null,
    storedId: null,
    ...over,
  };
}

const overduePayment = item({
  kind: "payment_due",
  subjectId: "row1",
  severity: "action",
  title: "Deposit for Garden House is 5 days overdue",
  path: "plan/budget/bookings/c1",
  cta: "Open the booking",
  dueOn: "2027-01-15",
});

const empty: NextUpInput = {
  today,
  attention: [],
  tasks: [],
  setup: [],
  journey: [],
  cancellations: [],
  datesToReview: 0,
  nextEvent: null,
};

const journeyInput: JourneyInput = {
  basics: { guestTarget: 10, hasBudgetTarget: true },
  venue: { date: "2027-06-05", booked: { name: "Garden House" }, chosen: null, options: 1 },
  vendors: { decided: 0, open: [{ label: "Photographer", category: "photographer" }] },
  guests: { onList: 10, invited: 0, replied: 0, prioritized: 0, onEvents: 0 },
  days: { events: 1, withPlace: 1 },
  money: {
    currency: "USD",
    committedMinor: 1_000_000,
    paidMinor: 0,
    nextDue: {
      commitmentId: "c1",
      bookingTitle: "Garden House",
      dueOn: "2027-01-10",
      outstandingMinor: 250_000,
      overdue: true,
    },
  },
};

describe("chooseNextUp", () => {
  it("leads with a confirmed overdue payment over an overdue task and missing setup", () => {
    const setup = nextActions({
      hasDate: true,
      hasBudgetTarget: false,
      hasGuestTarget: true,
      checklistTotal: 2,
      overdueCount: 1,
      venueCount: 1,
      guestCount: 10,
      can: { settings: true, plan: true, guests: true, vendors: true },
    } satisfies HomeFacts);
    const next = chooseNextUp({
      ...empty,
      attention: [overduePayment],
      tasks: [
        {
          id: "t1",
          title: "Shortlist photographers",
          status: "open",
          dueDate: "2026-12-01",
          order: 1,
          templateKey: null,
        },
      ],
      setup,
    });
    expect(next.lead?.title).toBe("Deposit for Garden House is 5 days overdue");
    expect(next.lead?.tier).toBe(0);
    expect(next.followUps.map((f) => f.title)).toEqual([
      "Shortlist photographers",
      "Set a budget target",
    ]);
    expect(next.followUps[1]?.inline).toBe("budget");
    expect(next.shownAttention).toEqual(new Set([overduePayment.key]));
  });

  it("combines the reminder and the journey's past-due link for the same booking, keeping the earliest deadline", () => {
    const journey = buildJourney(journeyInput);
    const ranked = rankNextUp({ ...empty, attention: [overduePayment], journey });
    const pay = ranked.filter((r) => r.target === "pay:c1");
    expect(pay).toHaveLength(1);
    expect(pay[0]).toMatchObject({
      title: overduePayment.title,
      cta: "Open the booking",
      deadline: "2027-01-10",
      attentionKeys: [overduePayment.key],
    });
  });

  it("combines a suggested task with the setup prompt or journey step that means the same", () => {
    const ranked = rankNextUp({
      ...empty,
      tasks: [
        {
          id: "t1",
          title: "Talk through your budget",
          status: "open",
          dueDate: null,
          order: 1,
          templateKey: "decide-budget",
        },
        {
          id: "t2",
          title: "Shortlist photographers",
          status: "open",
          dueDate: "2027-01-01",
          order: 2,
          templateKey: "shortlist-photographer",
        },
      ],
      setup: [
        {
          id: "set-budget",
          title: "Set a budget target",
          reason: "",
          cta: "Set a budget target",
          path: "settings/event",
          inline: "budget",
        },
      ],
      journey: buildJourney({ ...journeyInput, money: null }),
    });
    // The budget prompt (setup) outranks the undated task; the overdue task outranks the journey.
    expect(ranked.map((r) => r.target)).toEqual(["vendor:photographer", "settings:budget"]);
    expect(ranked[0]?.title).toBe("Shortlist photographers");
    expect(ranked[1]?.inline).toBe("budget");
  });

  it("never repeats the lead in the follow-ups and shows at most two", () => {
    const attention = ["a", "b", "c", "d"].map((id, i) =>
      item({ kind: "venue_unused", subjectId: id, dueOn: null, title: `Item ${i}` }),
    );
    const next = chooseNextUp({ ...empty, attention: [...attention, attention[0]!] });
    const titles = [next.lead, ...next.followUps].map((i) => i?.title);
    expect(titles).toEqual(["Item 0", "Item 1", "Item 2"]);
    expect(new Set(titles).size).toBe(3);
    expect(next.remaining).toBe(1);
  });

  it("orders by tier, then earliest deadline with undated last, then a stable tie-break", () => {
    const later = item({ kind: "hold_ending", subjectId: "h2", dueOn: "2027-01-25" });
    const sooner = item({ kind: "hold_ending", subjectId: "h1", dueOn: "2027-01-22" });
    const undated = item({ kind: "chosen_unbooked", subjectId: "v1" });
    const urgent = item({
      kind: "over_capacity",
      subjectId: "e1",
      severity: "action",
      dueOn: "2027-06-01",
    });
    const order = rankNextUp({ ...empty, attention: [undated, later, sooner, urgent] }).map(
      (r) => r.target,
    );
    expect(order).toEqual(["over_capacity:e1", "hold_ending:h1", "hold_ending:h2", "book:v1"]);
    // Same input in another order gives the same answer.
    const again = rankNextUp({ ...empty, attention: [urgent, sooner, undated, later] }).map(
      (r) => r.target,
    );
    expect(again).toEqual(order);
  });

  it("a dismissed reminder isn't suggested (the caller passes only visible ones)", () => {
    const next = chooseNextUp({ ...empty, attention: [] });
    expect(next.lead).toBeNull();
  });

  it("an unconfirmed cancellation is a review, never a bill, and never outranks an overdue payment", () => {
    const next = chooseNextUp({
      ...empty,
      attention: [overduePayment],
      cancellations: [{ commitmentId: "c9", title: "Band", heldMinor: 1_000_000, currency: "USD" }],
    });
    expect(next.lead?.target).toBe("pay:c1");
    const cancel = next.followUps[0]!;
    expect(cancel).toMatchObject({
      tier: 2,
      deadline: null,
      title: "Band: cancellation amount not confirmed",
      cta: "Review cancellation",
      path: "plan/budget/bookings/c9",
    });
    expect(cancel.reason).toContain("We're keeping $10,000.00 in your forecast");
    expect(cancel.reason).not.toMatch(/overdue|still to pay|refund|expected back/i);
  });

  it("without a wedding date, undated tasks wait behind setup and nothing is given a date", () => {
    const setup = nextActions({
      hasDate: false,
      hasBudgetTarget: false,
      hasGuestTarget: false,
      checklistTotal: 1,
      overdueCount: 0,
      venueCount: 0,
      guestCount: 0,
      can: { settings: true, plan: true, guests: true, vendors: true },
    });
    const next = chooseNextUp({
      ...empty,
      setup,
      tasks: [
        {
          id: "t1",
          title: "Tour venues",
          status: "open",
          dueDate: null,
          order: 1,
          templateKey: null,
        },
      ],
    });
    // The basics lead; the date waits for the venue (ADR-074).
    expect(next.lead?.title).toBe("Set a budget target");
    expect([next.lead, ...next.followUps].every((i) => i?.deadline === null)).toBe(true);
  });

  it("follows the journey's order: setup and the current step, basics to events to guests to venue (ADR-074)", () => {
    const facts: HomeFacts = {
      hasDate: false,
      hasBudgetTarget: true,
      hasGuestTarget: true,
      checklistTotal: 5,
      overdueCount: 0,
      venueCount: 0,
      guestCount: 0,
      can: { settings: true, plan: true, guests: true, vendors: true },
    };
    const start: JourneyInput = {
      basics: { guestTarget: 80, hasBudgetTarget: true },
      venue: { date: null, booked: null, chosen: null, options: 0 },
      vendors: { decided: 0, open: [{ label: "Photographer", category: "photographer" }] },
      guests: { onList: 0, invited: 0, replied: 0, prioritized: 0, onEvents: 0 },
      days: { events: 0, withPlace: 0 },
      money: null,
    };
    const shown = (input: JourneyInput, f: HomeFacts) => {
      const next = chooseNextUp({
        ...empty,
        setup: nextActions(f),
        journey: buildJourney(input),
      });
      return [next.lead, ...next.followUps].map((i) => i?.cta);
    };
    // No events yet: they come first, then the guest list, then the venue.
    expect(shown(start, facts)).toEqual(["Add your events", "Add guests", "Save a venue"]);
    // With an event, the guest list leads; its prompt and the journey step are one suggestion.
    const withEvent = { ...start, days: { events: 1, withPlace: 0 } };
    expect(shown(withEvent, facts)).toEqual(["Add guests", "Save a venue", "Add your date"]);
    // With guests on the list and a target, the venue and date are next.
    const listed = { ...withEvent, guests: { ...start.guests!, onList: 60 } };
    expect(shown(listed, { ...facts, guestCount: 60 })).toEqual(["Save a venue", "Add your date"]);
  });

  it("a restricted member gets only what they can open: no setup, no unpermitted journey links", () => {
    const journey = permittedJourney(buildJourney({ ...journeyInput, money: null }), {
      settings: false,
      vendors: false,
      guests: false,
      budget: false,
    });
    const next = chooseNextUp({ ...empty, journey });
    // The journey's current step (vendors) has no permitted action, so nothing is offered.
    expect(next.lead).toBeNull();
  });

  it("skips done tasks and never offers to complete one", () => {
    const next = chooseNextUp({
      ...empty,
      tasks: [
        {
          id: "d",
          title: "Done",
          status: "done",
          dueDate: "2027-01-01",
          order: 0,
          templateKey: null,
        },
        {
          id: "o",
          title: "Open",
          status: "open",
          dueDate: "2027-01-01",
          order: 1,
          templateKey: null,
        },
      ],
    });
    expect(next.lead).toMatchObject({
      title: "Open",
      cta: "Open in checklist",
      path: "plan#task-o",
      reason: "Overdue since January 1, 2027.",
    });
    expect(next.followUps).toEqual([]);
  });

  it("with nothing due, shows the next event; with no event either, nothing", () => {
    const next = chooseNextUp({
      ...empty,
      nextEvent: { id: "e1", name: "Reception", localDate: "2027-07-05" },
    });
    expect(next.lead).toMatchObject({
      title: "Next: Reception",
      cta: "Open the event",
      path: "plan/events/e1",
    });
    expect(chooseNextUp(empty).lead).toBeNull();
  });

  it("puts a pending date review ahead of setup", () => {
    const next = chooseNextUp({
      ...empty,
      datesToReview: 3,
      setup: [
        {
          id: "add-venue",
          title: "Save a venue you love",
          reason: "",
          cta: "Save a venue",
          path: "discover",
        },
      ],
    });
    expect(next.lead).toMatchObject({
      title: "Your wedding date changed",
      path: "plan/review-dates",
    });
    expect(next.lead?.reason).toContain("3 checklist dates need review");
  });
});

describe("taskTarget", () => {
  it("maps suggested tasks to the setup or journey action they share", () => {
    expect(taskTarget({ id: "x", templateKey: "decide-budget" })).toBe("settings:budget");
    expect(taskTarget({ id: "x", templateKey: "shortlist-caterer" })).toBe("vendor:caterer");
    expect(taskTarget({ id: "x", templateKey: "menu-tasting" })).toBe("task:x");
    expect(taskTarget({ id: "x", templateKey: null })).toBe("task:x");
  });
});

describe("Next up for tasks that are late, early or look done (RF-01C, RF-01D)", () => {
  const task = (over: Partial<NextUpInput["tasks"][number]>): NextUpInput["tasks"][number] => ({
    id: "t",
    title: "Task",
    status: "open",
    dueDate: "2026-03-01",
    order: 1,
    templateKey: null,
    ...over,
  });

  it("calls a suggested date that had passed before the task was added a calm catch-up", () => {
    const [only] = rankNextUp({
      ...empty,
      tasks: [task({ dateKind: "relative", addedOn: "2027-01-20" })],
    });
    expect(only).toMatchObject({
      tier: 4,
      reason: "Suggested for March 1, 2026, before you started. No rush.",
    });
    expect(only?.reason).not.toMatch(/overdue/i);
  });

  it("puts a suggested date that slipped after the task was added below a real deadline", () => {
    const ranked = rankNextUp({
      ...empty,
      tasks: [
        task({ id: "slip", dateKind: "relative", addedOn: "2026-01-01", dueDate: "2026-12-01" }),
        task({ id: "fixed", dateKind: "fixed", dueDate: "2026-12-15" }),
      ],
    });
    expect(ranked.map((i) => [i.path, i.tier])).toEqual([
      ["plan#task-fixed", 1],
      ["plan#task-slip", 2],
    ]);
    expect(ranked[1]?.reason).toBe("Past its suggested date, December 1, 2026.");
  });

  it("keeps a fixed deadline overdue however recently it was added", () => {
    const [only] = rankNextUp({
      ...empty,
      tasks: [task({ dateKind: "fixed", addedOn: "2027-01-20" })],
    });
    expect(only).toMatchObject({ tier: 1, reason: "Overdue since March 1, 2026." });
  });

  it("says a task looks done rather than that it is overdue, and offers no completion", () => {
    const [only] = rankNextUp({
      ...empty,
      tasks: [
        task({
          dateKind: "relative",
          addedOn: "2026-01-01",
          looksDone: "Your guest list has started.",
          templateKey: "draft-guest-list",
        }),
      ],
    });
    expect(only).toMatchObject({
      tier: 4,
      cta: "Review in checklist",
      reason: "Looks done. Your guest list has started. Mark it complete when you're ready.",
    });
  });

  it("a brand-new couple with only catch-up tasks sees no overdue or red-tier work", () => {
    const ranked = rankNextUp({
      ...empty,
      tasks: [
        task({ id: "a", dueDate: "2026-02-01", dateKind: "relative", addedOn: "2027-01-20" }),
        task({ id: "b", dueDate: "2026-03-01", dateKind: "relative", addedOn: "2027-01-20" }),
      ],
    });
    expect(ranked.every((i) => i.tier >= 3)).toBe(true);
  });
});

describe("leadsWithStep", () => {
  const steps = permittedJourney(buildJourney(journeyInput), {
    settings: true,
    vendors: true,
    guests: true,
    budget: true,
  });
  const now = steps.find((s) => s.status === "now");

  it("is true when Next up leads with the journey's current step", () => {
    const nextUp = chooseNextUp({ ...empty, journey: steps });
    expect(now?.action).toBeTruthy();
    expect(nextUp.lead?.target).toBe(now?.action?.target);
    expect(leadsWithStep(nextUp, steps)).toBe(true);
  });

  it("is false when something else leads, when nothing leads and with no current step", () => {
    // Nothing owed in the journey, so its current step is the vendors, not the overdue deposit.
    const calm = permittedJourney(
      buildJourney({
        ...journeyInput,
        money: { currency: "USD", committedMinor: 1_000_000, paidMinor: 0, nextDue: null },
      }),
      { settings: true, vendors: true, guests: true, budget: true },
    );
    const calmNow = calm.find((s) => s.status === "now");
    const nextUp = chooseNextUp({ ...empty, journey: calm, attention: [overduePayment] });
    expect(calmNow?.action).toBeTruthy();
    expect(nextUp.lead?.target).not.toBe(calmNow?.action?.target);
    expect(leadsWithStep(nextUp, calm)).toBe(false);
    expect(leadsWithStep({ lead: null }, steps)).toBe(false);
    expect(leadsWithStep(nextUp, [])).toBe(false);
  });
});
