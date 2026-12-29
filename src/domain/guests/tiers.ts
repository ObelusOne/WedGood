/**
 * Headcount by priority tier on the one master guest list (ADR-076). Pure. A couple's shorter
 * versions of the list are the tiers added one at a time: Must invite, then Would like, then If
 * there's room, then guests with no priority set. Each level counts everyone up to and including
 * its tier, "if everyone came".
 *
 * Also the what-if figures shared with the venue check: whether a headcount fits an event's room
 * and what the per-guest costs that follow the guest target would come to (moved here from the
 * draft lists, ADR-073, retired by ADR-076). Nothing here changes an invitation, a booking or
 * the budget, and a booked cost keeps its contract amount.
 */
import { estimateItem, type BudgetItem } from "@/domain/budget/summary";
import { capacityFit, type EffectiveCapacity, type Fit } from "@/domain/events/location";
import type { AgeGroup } from "./import";
import { PRIORITY_TIERS, TIER_LABELS, tierOf, type Priority, type PriorityTier } from "./priority";

export type TierGuest = { ageGroup: AgeGroup | null; priority: Priority | null };

export type TierLevel = {
  /** The tier this level adds. */
  tier: PriorityTier;
  /** "Must invite" for the first level, "+ Would like" for the ones after it. */
  label: string;
  /** Guests in this tier alone. */
  added: number;
  /** Everyone up to and including this tier. */
  guests: number;
  adults: number;
  children: number;
  /** Adult or child not set. */
  ageUnknown: number;
};

/**
 * One level per tier that has someone in it, in tier order, each counting everyone before it too.
 * Pass the guests to count (still on the wedding, after any filters). A list where nobody has a
 * priority yet has a single level, "No priority set".
 */
export function tierLevels(guests: readonly TierGuest[]): TierLevel[] {
  const byTier = new Map<PriorityTier, TierGuest[]>(PRIORITY_TIERS.map((t) => [t, []]));
  for (const g of guests) byTier.get(tierOf(g.priority))?.push(g);
  const levels: TierLevel[] = [];
  let guestsSoFar = 0;
  let adults = 0;
  let children = 0;
  let ageUnknown = 0;
  for (const tier of PRIORITY_TIERS) {
    const inTier = byTier.get(tier) ?? [];
    if (inTier.length === 0) continue;
    for (const g of inTier) {
      if (g.ageGroup === "adult") adults += 1;
      else if (g.ageGroup === "child") children += 1;
      else ageUnknown += 1;
    }
    guestsSoFar += inTier.length;
    levels.push({
      tier,
      label:
        levels.length === 0
          ? tier === "none"
            ? "No priority set"
            : TIER_LABELS[tier]
          : `+ ${TIER_LABELS[tier]}`,
      added: inTier.length,
      guests: guestsSoFar,
      adults,
      children,
      ageUnknown,
    });
  }
  return levels;
}

/** Whether any level sorts guests by priority: false when nobody has one set yet. */
export const hasPriorities = (levels: readonly TierLevel[]) =>
  levels.some((l) => l.tier !== "none");

/** An event and the room its place gives (`effectiveCapacity`: the event's own, space, venue). */
export type EventRoom = {
  eventId: string;
  eventName: string;
  /** Venue (and space) the event is held at, or null when none is set. */
  placeName: string | null;
  capacity: EffectiveCapacity;
};

/**
 * Whether a headcount fits each event's room, if everyone came. Unknown capacity stays unknown
 * (`capacityFit`): never read as fitting.
 */
export function eventFit(count: number, rooms: readonly EventRoom[]): (EventRoom & { fit: Fit })[] {
  return rooms.map((room) => ({ ...room, fit: capacityFit(count, room.capacity) }));
}

export type PerGuestEstimate = {
  /** Known per-guest costs at this headcount, in minor units. */
  totalMinor: number;
  /** Per-guest costs counted. */
  counted: number;
  /** Per-guest costs with no price yet: left out, never read as zero. */
  unknown: number;
  /** Per-guest costs covered by a booking: their contract sets the amount, not this headcount. */
  booked: number;
};

/**
 * What the per-guest costs that follow the wedding's guest target would come to at this
 * headcount. Costs counting an event's planned or attending number, or a typed number, follow
 * their own count and are left out. A contractual minimum still applies (`estimateItem`).
 */
export function perGuestEstimate(
  items: readonly BudgetItem[],
  bookedItemIds: ReadonlySet<string>,
  count: number,
): PerGuestEstimate {
  const out: PerGuestEstimate = { totalMinor: 0, counted: 0, unknown: 0, booked: 0 };
  for (const item of items) {
    if (item.costMode !== "per_guest" || (item.countSource ?? "guest_target") !== "guest_target")
      continue;
    if (bookedItemIds.has(item.id)) {
      out.booked += 1;
      continue;
    }
    const estimate = estimateItem(item, count);
    if (estimate.state === "known") {
      out.totalMinor += estimate.amountMinor;
      out.counted += 1;
    } else {
      out.unknown += 1;
    }
  }
  return out;
}
