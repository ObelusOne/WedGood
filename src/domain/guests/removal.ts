/**
 * What removing a guest will change, shown before the removal is confirmed (RD-05B). Pure.
 *
 * Two removals, which must never read alike (docs/18 "Destructive actions"):
 *   - Remove from [event] (`remove_event_guest`): ends their eligibility for one event. When they
 *     are the last named person on the invitation, the invitation closes and its plus-ones go too.
 *     Their master record and other events' invitations stay.
 *   - Remove from wedding (`set_guest_archived`): archives the guest. Every event stops counting
 *     them and their seats are released. Restoring brings the record back, not the seats.
 *
 * Both act on seating through `seating_on_member_change`, which releases held seats and always
 * moves the plan on a revision, so a finalized plan that was current goes out of date. When a seat
 * is released from a finalized plan, Needs attention gains a "seats released" item. Lines describe
 * only those stored effects. Nothing is predicted about totals moved by other people since.
 */
import type { RsvpStatus } from "@/domain/guests/rsvp";

export type RemovalSeat = { tableLabel: string; seatNumber: number | null; tentative: boolean };

export type RemovalPerson = {
  name: string;
  status: RsvpStatus;
  /** The meal they chose; only counted while they are attending. */
  mealName: string | null;
  /** Their seat in the event's live plan. */
  seat: RemovalSeat | null;
};

export type RemovalEvent = {
  eventName: string;
  /** The guest first, then any plus-ones that leave with a closed invitation. */
  people: readonly RemovalPerson[];
  /** Null when the event has no seating plan. */
  layout: { finalizedRevision: number | null; stale: boolean } | null;
  /** The locked caterer count, when there is one. */
  guarantee: number | null;
  /** Event removal only: the invitation closes and its link stops working. */
  closesInvitation: boolean;
};

export type RemovalEffects = {
  events: { eventName: string; lines: string[] }[];
  unchanged: string[];
};

const fewer = (n: number) => `${n} fewer`;
const place = (s: RemovalSeat) =>
  s.seatNumber !== null ? `seat ${s.seatNumber} at ${s.tableLabel}` : `place at ${s.tableLabel}`;
const list = (names: readonly string[]) =>
  names.length <= 1
    ? (names[0] ?? "")
    : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;

const COMMITMENTS = "Signed bookings, contracts and payments don’t change.";

function eventLines(ev: RemovalEvent, mode: "event" | "wedding"): string[] {
  const lines: string[] = [];
  const [guest, ...plusOnes] = ev.people;
  if (mode === "event") {
    if (plusOnes.length > 0) {
      lines.push(
        `Their ${plusOnes.length === 1 ? "plus-one" : "plus-ones"}, ${list(plusOnes.map((p) => p.name))}, ${plusOnes.length === 1 ? "comes" : "come"} off this event too.`,
      );
    }
    if (ev.closesInvitation) lines.push("Their invitation link for this event stops working.");
  }

  const invited = ev.people.length;
  const attending = ev.people.filter((p) => p.status === "accepted");
  const waiting = ev.people.filter((p) => p.status === "pending").length;
  lines.push(`Invited: ${fewer(invited)}.`);
  if (attending.length > 0) lines.push(`Attending: ${fewer(attending.length)}.`);
  if (waiting > 0) lines.push(`Waiting for a reply: ${fewer(waiting)}.`);

  const meals = new Map<string, number>();
  for (const p of attending)
    if (p.mealName) meals.set(p.mealName, (meals.get(p.mealName) ?? 0) + 1);
  for (const [meal, n] of [...meals].sort(([a], [b]) => a.localeCompare(b))) {
    lines.push(`${meal} meals: ${fewer(n)}.`);
  }

  const seated = ev.people.filter((p) => p.seat);
  for (const p of seated) {
    const seat = p.seat!;
    const whose = p === guest ? "Their" : `${p.name}’s`;
    lines.push(`${whose} ${seat.tentative ? "held " : ""}${place(seat)} is released.`);
  }
  if (ev.layout && ev.layout.finalizedRevision !== null) {
    if (!ev.layout.stale) {
      lines.push(
        `The finalized seating plan (version ${ev.layout.finalizedRevision}) goes out of date. Finalize it again before you print or share it.`,
      );
    }
    if (seated.length > 0) lines.push("Needs attention will list the released seats.");
  }
  return lines;
}

/** Remove from [event]: one event's lines, plus what stays. */
export function eventRemovalEffects(guestName: string, ev: RemovalEvent): RemovalEffects {
  const unchanged = [
    `${guestName} stays on your master guest list, with any invitations to other events.`,
  ];
  if (ev.guarantee !== null) {
    unchanged.push(`The locked caterer count (${ev.guarantee}) stays as it is.`);
  }
  unchanged.push(COMMITMENTS);
  return { events: [{ eventName: ev.eventName, lines: eventLines(ev, "event") }], unchanged };
}

/** Remove from wedding: every event they are invited to, plus what stays. */
export function weddingRemovalEffects(
  guestName: string,
  events: readonly RemovalEvent[],
): RemovalEffects {
  const unchanged = [
    `${guestName}’s record and reply history are kept. You can restore them from Archived guests, but released seats are not given back.`,
  ];
  for (const ev of events) {
    if (ev.guarantee !== null) {
      unchanged.push(
        `The locked caterer count for ${ev.eventName} (${ev.guarantee}) stays as it is.`,
      );
    }
  }
  unchanged.push(COMMITMENTS);
  return {
    events: events.map((ev) => ({
      eventName: ev.eventName,
      lines: eventLines({ ...ev, people: ev.people.slice(0, 1) }, "wedding"),
    })),
    unchanged,
  };
}

/**
 * Remove several guests from the wedding at once (ADR-071): one summary per event they are invited
 * to, counted over everyone leaving, plus what stays. Seats are counted rather than listed. Mirrors
 * `bulk_update_guests` with the remove action, which archives each like `set_guest_archived`.
 */
export function bulkWeddingRemovalEffects(
  guestCount: number,
  events: readonly RemovalEvent[],
): RemovalEffects {
  const out = events.map((ev) => {
    const attending = ev.people.filter((p) => p.status === "accepted");
    const waiting = ev.people.filter((p) => p.status === "pending").length;
    const lines = [`Invited: ${fewer(ev.people.length)}.`];
    if (attending.length > 0) lines.push(`Attending: ${fewer(attending.length)}.`);
    if (waiting > 0) lines.push(`Waiting for a reply: ${fewer(waiting)}.`);
    const meals = new Map<string, number>();
    for (const p of attending)
      if (p.mealName) meals.set(p.mealName, (meals.get(p.mealName) ?? 0) + 1);
    for (const [meal, n] of [...meals].sort(([a], [b]) => a.localeCompare(b))) {
      lines.push(`${meal} meals: ${fewer(n)}.`);
    }
    const seated = ev.people.filter((p) => p.seat).length;
    if (seated > 0) lines.push(`${seated} ${seated === 1 ? "seat is" : "seats are"} released.`);
    if (ev.layout && ev.layout.finalizedRevision !== null) {
      if (!ev.layout.stale) {
        lines.push(
          `The finalized seating plan (version ${ev.layout.finalizedRevision}) goes out of date. Finalize it again before you print or share it.`,
        );
      }
      if (seated > 0) lines.push("Needs attention will list the released seats.");
    }
    return { eventName: ev.eventName, lines };
  });
  const unchanged = [
    `Their ${guestCount === 1 ? "record and reply history are" : "records and reply histories are"} kept. You can restore them from Archived guests, but released seats are not given back.`,
  ];
  for (const ev of events) {
    if (ev.guarantee !== null) {
      unchanged.push(
        `The locked caterer count for ${ev.eventName} (${ev.guarantee}) stays as it is.`,
      );
    }
  }
  unchanged.push(COMMITMENTS);
  return { events: out, unchanged };
}
