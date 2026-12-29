/**
 * Events as tags on guests (ADR-075). Pure. Each event has a guest list: who the couple means to
 * invite. A guest on it may also have an invitation link, and then a reply. Being on a list alone
 * creates, sends and counts nothing; replies, seats and meals follow links only.
 *
 * The rules for the guest list's bulk changes mirror the database: adding is a set change
 * (`add_event_guests`), and taking off refuses a guest who has a link to that event
 * (`set_event_guests`, 55006), because that is a removal from the event with its own preview.
 */
import type { GuestEventAnswer, ReplyAnswer } from "./replies";

export type EventStatus = Exclude<ReplyAnswer, "not_invited"> | "no_link";

export const EVENT_STATUS_LABELS: Record<EventStatus, string> = {
  yes: "Attending",
  waiting: "Waiting",
  not_sent: "Not sent yet",
  no: "Not attending",
  no_link: "No link yet",
};

export type GuestEventStatus = { eventId: string; status: EventStatus; isPlusOne: boolean };

/**
 * One guest's events: each event they have a link to, with the reply, and each event whose list
 * they are on without a link. A link always wins, so an event is never listed twice.
 */
export function guestEventStatuses(
  listed: ReadonlySet<string> | undefined,
  answers: readonly GuestEventAnswer[] | undefined,
): GuestEventStatus[] {
  const out: GuestEventStatus[] = (answers ?? []).map((a) => ({
    eventId: a.eventId,
    status: a.answer,
    isPlusOne: a.isPlusOne,
  }));
  const linked = new Set(out.map((s) => s.eventId));
  for (const eventId of listed ?? []) {
    if (!linked.has(eventId)) out.push({ eventId, status: "no_link", isPlusOne: false });
  }
  return out;
}

/**
 * A ticked guest and the events they are on, by event id: true when they have a link to that
 * event. A plain object, so it can travel from the server to the page.
 */
export type EventListItem = {
  id: string;
  name: string;
  events: Readonly<Record<string, boolean>>;
};

const has = (events: Readonly<Record<string, boolean>>, eventId: string) =>
  Object.prototype.hasOwnProperty.call(events, eventId);

export type EventAddPlan = {
  /** Missing from at least one chosen event. */
  change: EventListItem[];
  /** Already on every chosen event. */
  unchanged: EventListItem[];
  /** Guest-and-event pairs that will be added. */
  additions: number;
};

/** What "Add to events…" does for each ticked guest. */
export function planEventAdd(
  items: readonly EventListItem[],
  eventIds: readonly string[],
): EventAddPlan {
  const plan: EventAddPlan = { change: [], unchanged: [], additions: 0 };
  const chosen = [...new Set(eventIds)];
  for (const item of items) {
    const missing = chosen.filter((e) => !has(item.events, e)).length;
    if (missing === 0) plan.unchanged.push(item);
    else {
      plan.change.push(item);
      plan.additions += missing;
    }
  }
  return plan;
}

export type EventRemovalPlan = {
  /** On the list without a link: taken off. */
  change: EventListItem[];
  /** Not on the list. */
  unchanged: EventListItem[];
  /** Have a link to the event: removed from the event on its own guest list, never here. */
  skipped: EventListItem[];
};

/** What "Take off an event…" does for each ticked guest. */
export function planEventRemoval(
  items: readonly EventListItem[],
  eventId: string,
): EventRemovalPlan {
  const plan: EventRemovalPlan = { change: [], unchanged: [], skipped: [] };
  for (const item of items) {
    if (!has(item.events, eventId)) plan.unchanged.push(item);
    else if (item.events[eventId]) plan.skipped.push(item);
    else plan.change.push(item);
  }
  return plan;
}

/**
 * What Edit guest's event boxes change on Save (ADR-077 amendment), from the events the guest was
 * on when the form opened (true where they have a link) and the boxes ticked now: events to put
 * them on, events to take them off that have no link, and events whose link removal needs its
 * preview and the link's version. Unchanged boxes change nothing. Each list is in `order`, the
 * events as the page lists them, so the save and its description are stable.
 */
export type GuestEventChanges = { add: string[]; remove: string[]; removeLinked: string[] };

export function planGuestEventChanges(
  on: Readonly<Record<string, boolean>>,
  ticked: ReadonlySet<string>,
  order: readonly string[],
): GuestEventChanges {
  const plan: GuestEventChanges = { add: [], remove: [], removeLinked: [] };
  for (const eventId of order) {
    const was = has(on, eventId);
    const now = ticked.has(eventId);
    if (!was && now) plan.add.push(eventId);
    else if (was && !now) (on[eventId] ? plan.removeLinked : plan.remove).push(eventId);
  }
  return plan;
}

/** True when Save would change no event. */
export const noEventChanges = (c: GuestEventChanges) =>
  c.add.length + c.remove.length + c.removeLinked.length === 0;

/**
 * What Edit guest's Events boxes start from: every event in the page's order, the ones the guest
 * is on (true where they have a link) and, for linked events, the reply as words. Events the
 * statuses name but the list does not (removed since) are left out.
 */
export type GuestEventsInput = {
  all: { id: string; name: string }[];
  on: Record<string, boolean>;
  labels: Record<string, string>;
};

export function guestEventsInput(
  events: readonly { id: string; name: string }[],
  statuses: readonly GuestEventStatus[],
): GuestEventsInput {
  const known = new Set(events.map((e) => e.id));
  const on: Record<string, boolean> = {};
  const labels: Record<string, string> = {};
  for (const s of statuses) {
    if (!known.has(s.eventId)) continue;
    on[s.eventId] = s.status !== "no_link";
    if (s.status !== "no_link") {
      labels[s.eventId] = `${EVENT_STATUS_LABELS[s.status]}${s.isPlusOne ? " (plus-one)" : ""}`;
    }
  }
  return { all: events.map((e) => ({ id: e.id, name: e.name })), on, labels };
}
