import "server-only";
import type { EventFigures } from "@/domain/inclusions/shortfall";
import { hasCapability, type WorkspaceAccess } from "@/server/auth/workspace-guard";
import { loadEventDemand } from "@/server/events/demand";
import { createUserClient } from "@/server/supabase/server";
import { loadEventLabels } from "@/server/timeline/queries";

/**
 * Per event: the planning number and the tables in its seating plan, for comparing rental items
 * (VEN-2 part 3). Guest numbers follow the guest-totals sharing rule; seating plans are readable by
 * guest managers only (RLS). Anything not visible stays null, so nothing is compared against it.
 */
export async function loadEventFigures(access: WorkspaceAccess): Promise<EventFigures[]> {
  const id = access.wedding.id;
  const canManageGuests = hasCapability(access, "guests.manage");
  const supabase = await createUserClient();
  const [labels, demand, layouts, tables] = await Promise.all([
    loadEventLabels(id),
    loadEventDemand(id, { canManageGuests, shareGuestTotals: access.wedding.shareGuestTotals }),
    canManageGuests
      ? supabase.from("seating_layouts").select("id, event_id").eq("wedding_id", id)
      : Promise.resolve({ data: [], error: null }),
    canManageGuests
      ? supabase.from("seating_tables").select("layout_id").eq("wedding_id", id).limit(5000)
      : Promise.resolve({ data: [], error: null }),
  ]);
  if (layouts.error || tables.error) throw new Error("Could not load seating plans");
  const perLayout = new Map<string, number>();
  for (const t of tables.data) perLayout.set(t.layout_id, (perLayout.get(t.layout_id) ?? 0) + 1);
  const perEvent = new Map(layouts.data.map((l) => [l.event_id, perLayout.get(l.id) ?? 0]));
  return labels.map((e) => {
    const count = perEvent.get(e.id);
    return {
      eventId: e.id,
      name: e.name,
      guests: demand.byEvent.get(e.id)?.planningNumber ?? null,
      tables: count && count > 0 ? count : null,
    };
  });
}
