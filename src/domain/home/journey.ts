import { formatDateOnly, parseDateOnly } from "@/domain/dates/date-only";
import { formatMinor } from "@/domain/money/money";

/**
 * The couple's journey on Home (FLOW-4, ADR-050): the natural order of planning, each step read
 * from real data with one next action. Nothing here is stored or invented; a step is "done" only
 * when the data says so, and the first step not done is the one to work on now. Pure.
 */

export type JourneyStatus = "done" | "now" | "later";
export type JourneyKey = "basics" | "venue" | "vendors" | "guests" | "days" | "money";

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
  basics: { hasDate: boolean; hasGuestTarget: boolean; hasBudgetTarget: boolean };
  venue: {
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
  guests: { onList: number; invited: number; replied: number } | null;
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

function basics(b: JourneyInput["basics"]): Draft {
  const missing = [
    !b.hasDate && "date",
    !b.hasGuestTarget && "guest count",
    !b.hasBudgetTarget && "budget",
  ].filter((m): m is string => typeof m === "string");
  return {
    key: "basics",
    label: "The basics",
    done: missing.length === 0,
    summary:
      missing.length === 0
        ? "Date, guest count and budget are set."
        : `Still to add: your ${missing.join(", ")}.`,
    action:
      missing.length === 0
        ? null
        : { label: "Add the details", path: "settings/event", target: "settings:basics" },
  };
}

function venue(v: JourneyInput["venue"]): Draft {
  if (v.booked) {
    return {
      key: "venue",
      label: "Your venue",
      done: true,
      summary: `Booked: ${v.booked.name}.`,
      action: null,
    };
  }
  if (v.chosen) {
    return {
      key: "venue",
      label: "Your venue",
      done: false,
      summary: `${v.chosen.name} is chosen, not booked yet.`,
      action: {
        label: "Record the booking",
        path: `discover/${v.chosen.id}/book`,
        target: `book:${v.chosen.id}`,
      },
    };
  }
  return {
    key: "venue",
    label: "Your venue",
    done: false,
    summary:
      v.options === 0
        ? "It sets your date, guest count and much of the budget, so it comes first."
        : `${plural(v.options, "venue")} saved.`,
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

function guests(g: NonNullable<JourneyInput["guests"]>): Draft {
  if (g.onList === 0) {
    return {
      key: "guests",
      label: "Your guests",
      done: false,
      summary: "No one on your guest list yet.",
      action: { label: "Start your guest list", path: "guests", target: "guest-list" },
    };
  }
  if (g.invited === 0) {
    return {
      key: "guests",
      label: "Your guests",
      done: false,
      summary: `${plural(g.onList, "guest")} on your list, none invited yet.`,
      action: { label: "Invite guests", path: "guests/invitations", target: "invite" },
    };
  }
  return {
    key: "guests",
    label: "Your guests",
    done: g.replied >= g.invited,
    // Counted per event invitation, not per person: one guest asked to two events is two replies.
    summary: `${g.replied} of ${g.invited} event replies are in.`,
    action: { label: "See replies", path: "guests/invitations", target: "replies" },
  };
}

function days(d: JourneyInput["days"]): Draft {
  if (d.events === 0) {
    return {
      key: "days",
      label: "The days",
      done: false,
      summary: "Add the ceremony, reception and anything else you're hosting.",
      action: { label: "Add your events", path: "plan/events", target: "events" },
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
  if (!m) {
    return {
      key: "money",
      label: "Paying",
      done: false,
      summary: "Payments start once you book.",
      action: null,
    };
  }
  const fmt = (n: number) => formatMinor(n, m.currency);
  const paidUp = m.paidMinor >= m.committedMinor;
  return {
    key: "money",
    label: "Paying",
    done: paidUp,
    summary: `${fmt(m.paidMinor)} paid of ${fmt(m.committedMinor)} booked.`,
    action: m.nextDue
      ? {
          label: `${m.nextDue.overdue ? "Past due" : "Next"}: ${fmt(m.nextDue.outstandingMinor)} on ${formatDateOnly(parseDateOnly(m.nextDue.dueOn))}`,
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
  const drafts: Draft[] = [
    basics(input.basics),
    venue(input.venue),
    vendors(input.vendors),
    ...(input.guests ? [guests(input.guests)] : []),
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
        return target.startsWith("book:") ? can.vendors && can.budget : can.vendors;
      case "vendors":
        return can.vendors;
      case "guests":
        return can.guests;
      case "days":
      case "money":
        return true;
    }
  };
  return steps.map((step) => (step.action && !allowed(step) ? { ...step, action: null } : step));
}
