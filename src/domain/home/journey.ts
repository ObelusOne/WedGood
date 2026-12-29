import { formatDateOnly, parseDateOnly } from "@/domain/dates/date-only";
import { formatMinor } from "@/domain/money/money";

/**
 * The couple's journey on Home (FLOW-4, ADR-050, reordered by ADR-074): the natural order of
 * planning, each step read from real data with one next action. The guest list and the events come
 * before the venue, because the headcount decides which venues are possible. A recommended path,
 * never a gate: every section stays open. Nothing here is stored or invented; a step is "done" only
 * when the data says so, and the first step not done is the one to work on now. Pure.
 */

export type JourneyStatus = "done" | "now" | "later";
export type JourneyKey =
  "basics" | "events" | "guestList" | "venue" | "vendors" | "replies" | "days" | "money";

/** The steps in journey order. Members who can't see guests skip the two guest steps. */
export const JOURNEY_ORDER: readonly JourneyKey[] = [
  "basics",
  "events",
  "guestList",
  "venue",
  "vendors",
  "replies",
  "days",
  "money",
];

export type JourneyStep = {
  key: JourneyKey;
  label: string;
  status: JourneyStatus;
  summary: string;
  /**
   * Path under the workspace, without a leading slash. `target` names the record and action, so
   * Home can recognise the same suggestion arriving from a task or a reminder (RD-03A).
   */
  action: { label: string; path: string; target: string; dueOn?: string } | null;
};

export type JourneyInput = {
  /** The rough guest count (the wedding's guest target) and whether a budget target is set. */
  basics: { guestTarget: number | null; hasBudgetTarget: boolean };
  venue: {
    /** The wedding date (YYYY-MM-DD), shown with the venue wherever it was entered. */
    date: string | null;
    booked: { name: string } | null;
    chosen: { id: string; name: string } | null;
    /** Saved venues still in play (not passed or cancelled). */
    options: number;
  };
  vendors: {
    /** Kinds of vendor booked or chosen. */
    decided: number;
    /** Kinds still to choose (venue excluded), first one first. */
    open: readonly { label: string; category: string | null }[];
  };
  /** Null when this person may not see guest figures. */
  guests: {
    /** Active guests on the list. */
    onList: number;
    /** Event invitations (one guest asked to two events is two) and replies to them. */
    invited: number;
    replied: number;
    /** Active guests with a priority set (ADR-073 tiers). */
    prioritized: number;
    /** Active guests on at least one event's guest list (ADR-075). */
    onEvents: number;
  } | null;
  days: { events: number; withPlace: number };
  /** Null when there is nothing booked. */
  money: {
    currency: string;
    committedMinor: number;
    paidMinor: number;
    nextDue: {
      commitmentId: string;
      bookingTitle: string;
      dueOn: string;
      outstandingMinor: number;
      overdue: boolean;
    } | null;
  } | null;
};

type Draft = Omit<JourneyStep, "status"> & { done: boolean };

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const longDate = (iso: string) => formatDateOnly(parseDateOnly(iso));

function basics(b: JourneyInput["basics"]): Draft {
  const missing = [
    !b.hasBudgetTarget && "your budget",
    b.guestTarget === null && "a rough guest count",
  ].filter((m): m is string => typeof m === "string");
  return {
    key: "basics",
    label: "The basics",
    done: missing.length === 0,
    summary:
      missing.length === 0
        ? "Budget and guest count are set."
        : `Still to add: ${missing.join(" and ")}.`,
    action:
      missing.length === 0
        ? null
        : { label: "Add the details", path: "settings/event", target: "settings:basics" },
  };
}

function events(d: JourneyInput["days"]): Draft {
  return {
    key: "events",
    label: "Your events",
    done: d.events > 0,
    summary:
      d.events === 0
        ? "Add the ceremony, reception and anything else you're hosting."
        : `You're hosting ${plural(d.events, "event")}.`,
    action:
      d.events === 0
        ? { label: "Add your events", path: "plan/events?several=1", target: "events" }
        : null,
  };
}

/**
 * From "Start your guest list" to a working headcount (ADR-074, ADR-076). Done once the list has
 * people and either the guest target or an event's guest list gives the headcount, or once the
 * venue is booked (the headcount has done its job for the venue by then). The next action sets
 * priorities when the list is over the target and nobody has one, then puts guests on events.
 */
function guestList(
  g: NonNullable<JourneyInput["guests"]>,
  target: number | null,
  events: number,
  venueBooked: boolean,
): Draft {
  const base = { key: "guestList" as const, label: "Your guest list" };
  if (g.onList === 0) {
    return {
      ...base,
      done: venueBooked,
      summary: "No one on your guest list yet.",
      action: { label: "Start your guest list", path: "guests", target: "guest-list" },
    };
  }
  const onList = `${plural(g.onList, "guest")} on your list`;
  const over = target !== null && g.onList > target;
  const headcount =
    target === null
      ? `${onList}, no guest target yet.`
      : over
        ? `${onList}, ${g.onList - target} more than your target of ${target}.`
        : `${onList}; your target is ${target}.`;
  // Who is on no event yet matters once events exist; before anyone is on one, the action says it.
  const off = events > 0 ? Math.max(0, g.onList - g.onEvents) : 0;
  const offLine =
    g.onEvents > 0 && off > 0 ? ` ${off} ${off === 1 ? "isn't" : "aren't"} on any event yet.` : "";
  return {
    ...base,
    done: target !== null || g.onEvents > 0 || venueBooked,
    summary: headcount + offLine,
    action:
      over && g.prioritized === 0
        ? { label: "Set priorities", path: "guests", target: "guest-priority" }
        : off > 0
          ? { label: "Add guests to events", path: "guests?on=none", target: "guest-events" }
          : null,
  };
}

function venue(v: JourneyInput["venue"]): Draft {
  const base = { key: "venue" as const, label: "Your venue and date" };
  const date = v.date ? ` Your date: ${longDate(v.date)}.` : "";
  if (v.booked) {
    return {
      ...base,
      // A date is usually settled with the venue; the step waits for both.
      done: v.date !== null,
      summary: `Booked: ${v.booked.name}.${date || " No date yet."}`,
      action: v.date
        ? null
        : { label: "Add your date", path: "settings/event", target: "settings:date" },
    };
  }
  if (v.chosen) {
    return {
      ...base,
      done: false,
      summary: `${v.chosen.name} is chosen, not booked yet.${date}`,
      action: {
        label: "Record the booking",
        path: `discover/${v.chosen.id}/book`,
        target: `book:${v.chosen.id}`,
      },
    };
  }
  return {
    ...base,
    done: false,
    summary:
      (v.options === 0
        ? "Find a place that fits your guest list and budget."
        : `${plural(v.options, "venue")} saved.`) + date,
    action:
      v.options >= 2
        ? { label: "Compare them", path: "discover/venues", target: "venue" }
        : {
            label: v.options === 0 ? "Find venues" : "Find more venues",
            path: "discover/venues",
            target: "venue",
          },
  };
}

function vendors(v: JourneyInput["vendors"]): Draft {
  const next = v.open[0];
  return {
    key: "vendors",
    label: "Your vendors",
    done: v.open.length === 0,
    summary:
      v.open.length === 0
        ? `${plural(v.decided, "kind")} of vendor chosen or booked.`
        : v.decided === 0
          ? `${plural(v.open.length, "kind")} of vendor still to choose.`
          : `${v.decided} chosen or booked, ${v.open.length} still to choose.`,
    action: next
      ? {
          label: `Next: ${next.label}`,
          path: next.category ? `discover/vendors?category=${next.category}` : "discover/vendors",
          target: `vendor:${next.category ?? next.label}`,
        }
      : null,
  };
}

/** Links and replies, once there is someone to invite. */
function replies(g: NonNullable<JourneyInput["guests"]>): Draft {
  const base = { key: "replies" as const, label: "Invitations and replies" };
  if (g.onList === 0) {
    return {
      ...base,
      done: false,
      summary: "Invitations come once your guest list has people on it.",
      action: null,
    };
  }
  if (g.invited === 0) {
    return {
      ...base,
      done: false,
      summary: `${plural(g.onList, "guest")} on your list, none invited yet.`,
      action: { label: "Invite guests", path: "guests/invitations", target: "invite" },
    };
  }
  return {
    ...base,
    done: g.replied >= g.invited,
    // Counted per event invitation, not per person: one guest asked to two events is two replies.
    summary: `${g.replied} of ${g.invited} event replies are in.`,
    action: { label: "See replies", path: "guests/invitations", target: "replies" },
  };
}

/** Each event's place, then its schedule. Adding the events is its own step. */
function days(d: JourneyInput["days"]): Draft {
  if (d.events === 0) {
    return {
      key: "days",
      label: "The days",
      done: false,
      summary: "Each event gets a place, then a schedule.",
      action: null,
    };
  }
  const placed = d.withPlace >= d.events;
  return {
    key: "days",
    label: "The days",
    done: placed,
    summary: placed
      ? `Every event has a place (${plural(d.events, "event")}).`
      : `${d.withPlace} of ${plural(d.events, "event")} have a place.`,
    action: {
      label: placed ? "Plan the day" : "Open your events",
      path: placed ? "plan/day-of" : "plan/events",
      target: placed ? "day-of" : "events",
    },
  };
}

function money(m: JourneyInput["money"]): Draft {
  const base = { key: "money" as const, label: "Paying along the way" };
  if (!m) {
    return { ...base, done: false, summary: "Payments start once you book.", action: null };
  }
  const fmt = (n: number) => formatMinor(n, m.currency);
  const paidUp = m.paidMinor >= m.committedMinor;
  return {
    ...base,
    done: paidUp,
    summary: `${fmt(m.paidMinor)} paid of ${fmt(m.committedMinor)} booked.`,
    action: m.nextDue
      ? {
          label: `${m.nextDue.overdue ? "Past due" : "Next"}: ${fmt(m.nextDue.outstandingMinor)} on ${longDate(m.nextDue.dueOn)}`,
          path: `plan/budget/bookings/${m.nextDue.commitmentId}`,
          target: `pay:${m.nextDue.commitmentId}`,
          dueOn: m.nextDue.dueOn,
        }
      : paidUp
        ? null
        : {
            label: "See bookings and payments",
            path: "plan/budget/bookings",
            target: "bookings",
          },
  };
}

export function buildJourney(input: JourneyInput): JourneyStep[] {
  const g = input.guests;
  const drafts: Draft[] = [
    basics(input.basics),
    events(input.days),
    ...(g
      ? [guestList(g, input.basics.guestTarget, input.days.events, input.venue.booked !== null)]
      : []),
    venue(input.venue),
    vendors(input.vendors),
    ...(g ? [replies(g)] : []),
    days(input.days),
    money(input.money),
  ];
  // An overdue payment is always the thing to do now, whatever else is open.
  const overdue = input.money?.nextDue?.overdue === true;
  const now = overdue ? "money" : drafts.find((d) => !d.done)?.key;
  return drafts.map(({ done, ...step }) => ({
    ...step,
    status: done ? "done" : step.key === now ? "now" : "later",
  }));
}

export type JourneyPermissions = {
  settings: boolean;
  vendors: boolean;
  guests: boolean;
  budget: boolean;
};

/**
 * Drops step actions this member can't take, so Home never offers a link to a refusal. The step and
 * its summary stay: progress is still worth seeing. Viewing events and a booking is open to every
 * member, so those links stay; recording a booking needs both vendors and budget.
 */
export function permittedJourney(
  steps: readonly JourneyStep[],
  can: JourneyPermissions,
): JourneyStep[] {
  const allowed = (step: JourneyStep): boolean => {
    const target = step.action?.target ?? "";
    switch (step.key) {
      case "basics":
        return can.settings;
      case "venue":
        if (target.startsWith("book:")) return can.vendors && can.budget;
        if (target.startsWith("settings:")) return can.settings;
        return can.vendors;
      case "vendors":
        return can.vendors;
      case "guestList":
      case "replies":
        return can.guests;
      case "events":
      case "days":
      case "money":
        return true;
    }
  };
  return steps.map((step) => (step.action && !allowed(step) ? { ...step, action: null } : step));
}
