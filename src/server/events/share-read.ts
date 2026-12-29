import "server-only";
import { shareUnits, type ShareList } from "@/domain/events/share-by-hand";
import { createUserClient } from "@/server/supabase/server";

/** Rows per `in` filter, so a long list of ids never makes an over-long request. */
const CHUNK = 100;

/**
 * The prepared invitations waiting for a link (ADR-078, INV-4), read with the member's own access
 * (RLS). Only unsent, unrevoked rows are read; their people and email addresses come with them.
 * Null when anything could not be read, so the page says so instead of showing a partial list.
 */
export async function loadShareList(
  workspaceId: string,
  now = new Date(),
): Promise<ShareList | null> {
  const supabase = await createUserClient();
  const [events, invitations, parties] = await Promise.all([
    supabase
      .from("events")
      .select("id, name")
      .eq("wedding_id", workspaceId)
      .order("local_date", { nullsFirst: false })
      .order("name")
      .limit(50),
    supabase
      .from("invitations")
      .select("id, event_id, household_id, label, expires_at, revoked_at, party_id, version")
      .eq("wedding_id", workspaceId)
      .is("issued_at", null)
      .is("revoked_at", null)
      .order("label")
      .limit(2500),
    supabase
      .from("invitation_parties")
      .select("id, household_id, label, expires_at, revoked_at, version")
      .eq("wedding_id", workspaceId)
      .is("issued_at", null)
      .is("revoked_at", null)
      .limit(1000),
  ]);
  if (events.error || invitations.error || parties.error) return null;

  const invitationIds = invitations.data.map((i) => i.id);
  const members: { invitation_id: string; event_id: string; guest_id: string; active: boolean }[] =
    [];
  for (let i = 0; i < invitationIds.length; i += CHUNK) {
    const { data, error } = await supabase
      .from("invitation_members")
      .select("invitation_id, event_id, guest_id, active")
      .eq("wedding_id", workspaceId)
      .in("invitation_id", invitationIds.slice(i, i + CHUNK))
      .limit(5000);
    if (error) return null;
    members.push(...data);
  }
  const guestIds = [...new Set(members.map((m) => m.guest_id))];
  const guests = new Map<string, { name: string; email: string | null }>();
  for (let i = 0; i < guestIds.length; i += CHUNK) {
    const { data, error } = await supabase
      .from("guests")
      .select("id, full_name, email")
      .eq("wedding_id", workspaceId)
      .in("id", guestIds.slice(i, i + CHUNK));
    if (error) return null;
    for (const g of data) guests.set(g.id, { name: g.full_name, email: g.email });
  }

  return shareUnits({
    invitations: invitations.data.map((i) => ({
      id: i.id,
      eventId: i.event_id,
      householdId: i.household_id,
      label: i.label,
      expiresAt: i.expires_at,
      revokedAt: i.revoked_at,
      partyId: i.party_id,
      issued: false,
      version: i.version,
    })),
    parties: parties.data.map((p) => ({
      id: p.id,
      householdId: p.household_id,
      label: p.label,
      expiresAt: p.expires_at,
      revokedAt: p.revoked_at,
      issued: false,
      version: p.version,
    })),
    members: members.map((m) => ({
      invitationId: m.invitation_id,
      eventId: m.event_id,
      guestId: m.guest_id,
      active: m.active,
    })),
    guests,
    events: events.data,
    now,
  });
}
