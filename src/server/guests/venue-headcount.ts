import "server-only";
import { readPriority } from "@/domain/guests/priority";
import { tierLevels, type TierLevel } from "@/domain/guests/tiers";
import type { EventListCount } from "@/domain/venues/headcount";
import { loadEventLocations } from "@/server/events/location";
import { loadEventRecords } from "@/server/events/queries";
import { collectPages } from "@/server/events/roster";
import { createUserClient } from "@/server/supabase/server";
import { loadEventLists } from "./event-lists-read";

/**
 * What venues are checked against (ADR-076): the guest target, each event's guest list with the
 * venue it is held at, and the headcount at each priority level. Pass it to `venueHeadcount` with a
 * venue's id for that venue's check.
 */
export type VenueGuestContext = {
  target: number | null;
  /** Events in event order. Empty for anyone who cannot see the guest list. */
  events: EventListCount[];
  /** The whole list by priority. Empty for anyone who cannot see the guest list. */
  tiers: TierLevel[];
};

/**
 * Reads the guest list only for members who manage guests (the tables are limited to them by RLS,
 * and nobody else sees a list's count). Everyone else keeps the guest-target check.
 */
export async function loadVenueGuestContext(
  workspaceId: string,
  input: { target: number | null; canManageGuests: boolean },
): Promise<VenueGuestContext> {
  if (!input.canManageGuests) return { target: input.target, events: [], tiers: [] };
  const supabase = await createUserClient();
  const [events, locations, lists, guests] = await Promise.all([
    loadEventRecords(workspaceId),
    loadEventLocations(workspaceId),
    loadEventLists(workspaceId),
    collectPages((from, to) =>
      supabase
        .from("guests")
        .select("id, priority, age_group")
        .eq("wedding_id", workspaceId)
        .is("archived_at", null)
        .order("id")
        .range(from, to),
    ),
  ]);
  // Only guests still on the wedding count on an event's list.
  const perEvent = new Map<string, number>();
  for (const g of guests) {
    for (const eventId of lists.get(g.id) ?? []) {
      perEvent.set(eventId, (perEvent.get(eventId) ?? 0) + 1);
    }
  }
  return {
    target: input.target,
    events: events.map((e) => ({
      eventId: e.id,
      eventName: e.name,
      venueId: locations.get(e.id)?.venue.id ?? null,
      guests: perEvent.get(e.id) ?? 0,
    })),
    tiers: tierLevels(
      guests.map((g) => ({
        priority: readPriority(g.priority),
        ageGroup: g.age_group === "adult" || g.age_group === "child" ? g.age_group : null,
      })),
    ),
  };
}
