import "server-only";
import type { BudgetItem } from "@/domain/budget/summary";
import { effectiveCapacity } from "@/domain/events/location";
import type { EventRoom } from "@/domain/guests/tiers";
import { loadBudget } from "@/server/budget/queries";
import { loadEventLocations } from "@/server/events/location";
import type { EventRecord } from "@/server/events/queries";
import { createUserClient } from "@/server/supabase/server";

/**
 * The budget's costs and which are booked (an active allocation to a booking), for per-guest
 * what-ifs (ADR-073, ADR-076). Read as the caller, so it holds only what they may read.
 */
export async function loadPerGuestCostInputs(
  workspaceId: string,
): Promise<{ items: BudgetItem[]; bookedIds: Set<string>; currency: string }> {
  const supabase = await createUserClient();
  const [budget, allocations, wedding] = await Promise.all([
    loadBudget(workspaceId),
    supabase
      .from("commitment_allocations")
      .select("budget_item_id")
      .eq("wedding_id", workspaceId)
      .eq("active", true)
      .limit(2000),
    supabase.from("weddings").select("base_currency").eq("id", workspaceId).maybeSingle(),
  ]);
  if (allocations.error || wedding.error || !wedding.data)
    throw new Error("Could not load the budget");
  return {
    items: budget.items,
    bookedIds: new Set(allocations.data.map((a) => a.budget_item_id)),
    currency: wedding.data.base_currency,
  };
}

/**
 * Events that have a place or a capacity, with the room that place gives (`effectiveCapacity`:
 * the event's own, then its space, then its venue), in the order given.
 */
export async function loadEventRooms(
  workspaceId: string,
  events: readonly EventRecord[],
): Promise<EventRoom[]> {
  const locations = await loadEventLocations(workspaceId);
  return events.flatMap((e) => {
    const place = locations.get(e.id);
    const capacity = effectiveCapacity({
      eventCapacity: e.capacity,
      eventKind: e.kind,
      venue: place?.venue ?? null,
      space: place?.space ?? null,
    });
    if (!place && capacity === null) return [];
    return [
      {
        eventId: e.id,
        eventName: e.name,
        placeName: place
          ? [place.venue.name, place.space?.name].filter((n): n is string => Boolean(n)).join(", ")
          : null,
        capacity,
      },
    ];
  });
}
