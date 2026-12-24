import type { SupabaseClient } from "@supabase/supabase-js";
import {
  bulkWeddingRemovalEffects,
  eventRemovalEffects,
  weddingRemovalEffects,
  type RemovalEffects,
  type RemovalEvent,
  type RemovalPerson,
} from "@/domain/guests/removal";
import type { RsvpStatus } from "@/domain/guests/rsvp";
import { snapshotState } from "@/domain/seating/plan";
import type { Database } from "@/server/db/database.types";

// Not marked server-only so the integration test can run these exact reads with a signed-in test
// client. App code goes through loadRemovalPreview (src/server/guests/actions.ts), which checks
// guests.manage first.

const statusOf = (v: string): RsvpStatus => (v === "accepted" || v === "declined" ? v : "pending");
const fail = (): never => {
  throw new Error("Could not load what this removal changes");
};

/**
 * What removing a guest from one event (`eventId`) or from the wedding (`eventId` null) will
 * change, read now through RLS (invitations, seats and meals need `can_manage_guests`). Mirrors
 * `remove_event_guest` and `set_guest_archived`: see domain/guests/removal.ts. Returns null when
 * the guest is archived, or is no longer invited to that event. Throws when a read fails, so an
 * effect is never left out silently.
 */
export async function readRemovalPreview(
  supabase: SupabaseClient<Database>,
  workspaceId: string,
  guestId: string,
  eventId: string | null,
): Promise<RemovalEffects | null> {
  const guestRes = await supabase
    .from("guests")
    .select("id, full_name, archived_at")
    .eq("wedding_id", workspaceId)
    .eq("id", guestId)
    .maybeSingle();
  if (guestRes.error) fail();
  const guest = guestRes.data;
  if (!guest || guest.archived_at) return null;

  let own = supabase
    .from("invitation_members")
    .select("event_id, invitation_id, is_plus_one, rsvp_status, meal_option_id")
    .eq("wedding_id", workspaceId)
    .eq("guest_id", guestId)
    .eq("active", true);
  if (eventId) own = own.eq("event_id", eventId);
  const ownRes = await own.limit(500);
  if (ownRes.error) fail();
  const memberships = ownRes.data ?? [];
  if (eventId && memberships.length !== 1) return null;

  // Event removal closes the invitation when they are its last named person; its plus-ones go too.
  const mine = memberships[0];
  let closes = false;
  let plusOnes: { guest_id: string; rsvp_status: string; meal_option_id: string | null }[] = [];
  if (eventId && mine && !mine.is_plus_one) {
    const others = await supabase
      .from("invitation_members")
      .select("guest_id, is_plus_one, rsvp_status, meal_option_id")
      .eq("wedding_id", workspaceId)
      .eq("invitation_id", mine.invitation_id)
      .eq("active", true)
      .neq("guest_id", guestId)
      .limit(100);
    if (others.error) fail();
    const rest = others.data ?? [];
    closes = !rest.some((m) => !m.is_plus_one);
    if (closes) plusOnes = rest;
  }

  const eventIds = [...new Set(memberships.map((m) => m.event_id))];
  if (eventIds.length === 0) return weddingRemovalEffects(guest.full_name, []);
  const guestIds = [guestId, ...plusOnes.map((p) => p.guest_id)];

  const [events, meals, layouts, guarantees, names] = await Promise.all([
    supabase
      .from("events")
      .select("id, name")
      .eq("wedding_id", workspaceId)
      .in("id", eventIds)
      .order("local_date", { nullsFirst: false })
      .order("name"),
    supabase
      .from("meal_options")
      .select("id, name")
      .eq("wedding_id", workspaceId)
      .in("event_id", eventIds)
      .limit(500),
    supabase
      .from("seating_layouts")
      .select("id, event_id, revision, finalized_revision")
      .eq("wedding_id", workspaceId)
      .in("event_id", eventIds),
    supabase
      .from("catering_guarantees")
      .select("event_id, guaranteed_count")
      .eq("wedding_id", workspaceId)
      .eq("status", "locked")
      .in("event_id", eventIds),
    supabase
      .from("guests")
      .select("id, full_name, archived_at")
      .eq("wedding_id", workspaceId)
      .in("id", guestIds),
  ]);
  if (events.error || meals.error || layouts.error || guarantees.error || names.error) fail();

  const layoutIds = (layouts.data ?? []).map((l) => l.id);
  const seats =
    layoutIds.length > 0
      ? await supabase
          .from("seat_assignments")
          .select("layout_id, guest_id, table_id, seat_number, tentative")
          .eq("wedding_id", workspaceId)
          .in("guest_id", guestIds)
          .in("layout_id", layoutIds)
      : { data: [], error: null };
  if (seats.error) fail();
  const tableIds = (seats.data ?? []).map((s) => s.table_id);
  const tables =
    tableIds.length > 0
      ? await supabase
          .from("seating_tables")
          .select("id, label")
          .eq("wedding_id", workspaceId)
          .in("id", tableIds)
      : { data: [], error: null };
  if (tables.error) fail();

  const mealName = new Map((meals.data ?? []).map((m) => [m.id, m.name]));
  const tableLabel = new Map((tables.data ?? []).map((t) => [t.id, t.label]));
  const nameOf = new Map((names.data ?? []).map((g) => [g.id, g.full_name]));
  // An archived plus-one already counts nowhere, so removing them changes nothing.
  const archived = new Set((names.data ?? []).filter((g) => g.archived_at).map((g) => g.id));
  const leaving = plusOnes.filter((p) => !archived.has(p.guest_id));
  const ordered = events.data ?? [];

  const built: RemovalEvent[] = ordered.map((event) => {
    const layout = (layouts.data ?? []).find((l) => l.event_id === event.id);
    const person = (id: string, status: string, meal: string | null): RemovalPerson => {
      const seat =
        layout && (seats.data ?? []).find((s) => s.layout_id === layout.id && s.guest_id === id);
      return {
        name: nameOf.get(id) ?? "A guest",
        status: statusOf(status),
        mealName: meal ? (mealName.get(meal) ?? null) : null,
        seat: seat
          ? {
              tableLabel: tableLabel.get(seat.table_id) ?? "a table",
              seatNumber: seat.seat_number,
              tentative: seat.tentative,
            }
          : null,
      };
    };
    const m = memberships.find((x) => x.event_id === event.id)!;
    const guarantee = (guarantees.data ?? []).find((g) => g.event_id === event.id);
    return {
      eventName: event.name,
      people: [
        person(guestId, m.rsvp_status, m.meal_option_id),
        ...leaving.map((p) => person(p.guest_id, p.rsvp_status, p.meal_option_id)),
      ],
      layout: layout
        ? {
            finalizedRevision: layout.finalized_revision,
            stale:
              snapshotState({
                revision: layout.revision,
                finalizedRevision: layout.finalized_revision,
              }) === "stale",
          }
        : null,
      guarantee: guarantee?.guaranteed_count ?? null,
      closesInvitation: closes,
    };
  });

  return eventId
    ? eventRemovalEffects(guest.full_name, built[0]!)
    : weddingRemovalEffects(guest.full_name, built);
}

/**
 * What removing several guests from the wedding will change (ADR-071), read now through RLS like
 * readRemovalPreview, in a fixed number of queries. Archived or unknown ids are left out of the
 * count. Throws when a read fails, so an effect is never left out silently.
 */
export async function readBulkRemovalPreview(
  supabase: SupabaseClient<Database>,
  workspaceId: string,
  guestIds: readonly string[],
): Promise<{ count: number; effects: RemovalEffects }> {
  const guestRes = await supabase
    .from("guests")
    .select("id, full_name")
    .eq("wedding_id", workspaceId)
    .is("archived_at", null)
    .in("id", [...guestIds]);
  if (guestRes.error) fail();
  const guests = guestRes.data ?? [];
  const ids = guests.map((g) => g.id);
  if (ids.length === 0) return { count: 0, effects: bulkWeddingRemovalEffects(0, []) };

  const memberRes = await supabase
    .from("invitation_members")
    .select("event_id, guest_id, rsvp_status, meal_option_id")
    .eq("wedding_id", workspaceId)
    .eq("active", true)
    .in("guest_id", ids)
    .limit(5000);
  if (memberRes.error) fail();
  const memberships = memberRes.data ?? [];
  const eventIds = [...new Set(memberships.map((m) => m.event_id))];
  if (eventIds.length === 0)
    return { count: ids.length, effects: bulkWeddingRemovalEffects(ids.length, []) };

  const [events, meals, layouts, guarantees] = await Promise.all([
    supabase
      .from("events")
      .select("id, name")
      .eq("wedding_id", workspaceId)
      .in("id", eventIds)
      .order("local_date", { nullsFirst: false })
      .order("name"),
    supabase
      .from("meal_options")
      .select("id, name")
      .eq("wedding_id", workspaceId)
      .in("event_id", eventIds)
      .limit(500),
    supabase
      .from("seating_layouts")
      .select("id, event_id, revision, finalized_revision")
      .eq("wedding_id", workspaceId)
      .in("event_id", eventIds),
    supabase
      .from("catering_guarantees")
      .select("event_id, guaranteed_count")
      .eq("wedding_id", workspaceId)
      .eq("status", "locked")
      .in("event_id", eventIds),
  ]);
  if (events.error || meals.error || layouts.error || guarantees.error) fail();
  const layoutIds = (layouts.data ?? []).map((l) => l.id);
  const seats =
    layoutIds.length > 0
      ? await supabase
          .from("seat_assignments")
          .select("layout_id, guest_id, seat_number, tentative")
          .eq("wedding_id", workspaceId)
          .in("guest_id", ids)
          .in("layout_id", layoutIds)
          .limit(5000)
      : { data: [], error: null };
  if (seats.error) fail();

  const mealName = new Map((meals.data ?? []).map((m) => [m.id, m.name]));
  const nameOf = new Map(guests.map((g) => [g.id, g.full_name]));
  const built: RemovalEvent[] = (events.data ?? []).map((event) => {
    const layout = (layouts.data ?? []).find((l) => l.event_id === event.id);
    const guarantee = (guarantees.data ?? []).find((g) => g.event_id === event.id);
    return {
      eventName: event.name,
      people: memberships
        .filter((m) => m.event_id === event.id)
        .map((m): RemovalPerson => {
          const seat =
            layout &&
            (seats.data ?? []).find((s) => s.layout_id === layout.id && s.guest_id === m.guest_id);
          return {
            name: nameOf.get(m.guest_id) ?? "A guest",
            status: statusOf(m.rsvp_status),
            mealName: m.meal_option_id ? (mealName.get(m.meal_option_id) ?? null) : null,
            // Only the count is shown, so the table's name is not read.
            seat: seat
              ? { tableLabel: "", seatNumber: seat.seat_number, tentative: seat.tentative }
              : null,
          };
        }),
      layout: layout
        ? {
            finalizedRevision: layout.finalized_revision,
            stale:
              snapshotState({
                revision: layout.revision,
                finalizedRevision: layout.finalized_revision,
              }) === "stale",
          }
        : null,
      guarantee: guarantee?.guaranteed_count ?? null,
      closesInvitation: false,
    };
  });
  return { count: ids.length, effects: bulkWeddingRemovalEffects(ids.length, built) };
}
