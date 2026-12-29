/**
 * The headcount a venue is checked against, and how each guest list fits it (ADR-076, amending
 * PATH-3). Pure and framework-free. A venue set as the place of one or more events is checked
 * against the largest of those events' guest lists; any other venue, and one whose events have
 * nobody on their lists yet, against the wedding's guest target. The check always says which.
 * Unknown capacity stays unknown: it is never read as fitting.
 */
import { capacityFit, type Fit } from "@/domain/events/location";
import { guestLimit } from "./capacity";

export type VenueHeadcount =
  { source: "target"; count: number } | { source: "event"; count: number; eventName: string };

/** An event's guest list (ADR-075): guests still on the wedding, and the venue it is held at. */
export type EventListCount = {
  eventId: string;
  eventName: string;
  venueId: string | null;
  guests: number;
};

/**
 * The number to check one venue against. The largest list among the events held there wins (ties
 * go to the first event); a list of nobody says nothing about size. A target of zero is no target.
 * Null when there is neither, so nothing is checked.
 */
export function venueHeadcount(input: {
  target: number | null;
  events: readonly EventListCount[];
  venueId: string | null;
}): VenueHeadcount | null {
  let top: EventListCount | null = null;
  for (const e of input.events) {
    if (input.venueId === null || e.venueId !== input.venueId || e.guests === 0) continue;
    if (top === null || e.guests > top.guests) top = e;
  }
  if (top) return { source: "event", count: top.guests, eventName: top.eventName };
  if (input.target !== null && input.target > 0) return { source: "target", count: input.target };
  return null;
}

const guests = (n: number) => `${n} ${n === 1 ? "guest" : "guests"}`;

/** What the check was made against, for a sentence: "the guest list for Reception: 84 guests". */
export function headcountPhrase(headcount: VenueHeadcount): string {
  return headcount.source === "event"
    ? `the guest list for ${headcount.eventName}: ${guests(headcount.count)}`
    : `your guest target: ${guests(headcount.count)}`;
}

/** A list to check a venue against: an event's guest list or a priority level. */
export type ListCount = { key: string; name: string; guests: number };

export type ListFit = ListCount & { fit: Fit };

/**
 * How each list fits a venue that holds `limit` guests (the lower of its seats and its guest
 * limit), in the order given. A list with nobody on it has no count to compare, and a venue with
 * no limit entered is not known to fit anything.
 */
export function listFits(
  venue: { seatedCapacity: number | null; maxGuests?: number | null | undefined },
  lists: readonly ListCount[],
): ListFit[] {
  const { limit } = guestLimit(venue);
  const capacity = limit === null ? null : { value: limit, source: "venue" as const };
  return lists.map((list) => ({
    ...list,
    fit: capacityFit(list.guests > 0 ? list.guests : null, capacity),
  }));
}

/** One line for a list's fit: "Fits, 16 to spare", "Too small by 22", or why it isn't known. */
export function listFitSentence(fit: Fit): string {
  switch (fit.state) {
    case "fits":
      return fit.spare === 0 ? "Fits exactly" : `Fits, ${fit.spare} to spare`;
    case "short":
      return `Too small by ${fit.shortBy}`;
    case "unknown":
      return fit.reason === "no_capacity" ? "No capacity entered" : "No guests on this list yet";
  }
}

/** The lists a venue's fit is shown for: each event's guest list, then each priority level. */
export type VenueListGroups = {
  /** Events with someone on their list, in event order; `here` when the event is held at this venue. */
  events: (ListFit & { here: boolean })[];
  /** Priority levels, only once someone has a priority (a single "No priority set" says nothing new). */
  levels: ListFit[];
};

export function venueListGroups(
  venue: { id: string; seatedCapacity: number | null; maxGuests?: number | null | undefined },
  input: {
    events: readonly EventListCount[];
    tiers: readonly { tier: string; label: string; guests: number }[];
  },
): VenueListGroups {
  const listed = input.events.filter((e) => e.guests > 0);
  const events = listFits(
    venue,
    listed.map((e) => ({ key: e.eventId, name: e.eventName, guests: e.guests })),
  ).map((f, i) => ({ ...f, here: listed[i]?.venueId === venue.id }));
  const sorted = input.tiers.some((t) => t.tier !== "none");
  const levels = sorted
    ? listFits(
        venue,
        input.tiers.map((t) => ({ key: t.tier, name: t.label, guests: t.guests })),
      )
    : [];
  return { events, levels };
}
