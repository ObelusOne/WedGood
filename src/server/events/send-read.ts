import "server-only";
import { createHash } from "node:crypto";
import { formatEventDate } from "@/domain/events/event";
import {
  planInvitationSends,
  type SendPlan,
  type SentMessageRow,
} from "@/domain/events/invitation-mail";
import { zonedDay } from "@/features/events/reply-by";
import { createUserClient } from "@/server/supabase/server";

const CHUNK = 100;
const STATUSES = new Set(["draft", "sending", "sent", "failed", "cancelled"]);
const RSVP = new Set(["pending", "accepted", "declined"]);

export function sha256(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

/**
 * Who each prepared invitation would be emailed to now, with the email text (ADR-078, INV-3). Read
 * with the member's own access (RLS limits it to people who manage guests). Null when anything
 * could not be read, so the page says so instead of showing a partial list.
 */
export async function loadSendPlan(
  workspaceId: string,
  wedding: { name: string; timezone: string },
  now = new Date(),
): Promise<SendPlan | null> {
  const supabase = await createUserClient();
  const [events, invitations, parties, messages] = await Promise.all([
    supabase
      .from("events")
      .select("id, name, local_date")
      .eq("wedding_id", workspaceId)
      .order("local_date", { nullsFirst: false })
      .order("name")
      .limit(50),
    supabase
      .from("invitations")
      .select(
        "id, event_id, household_id, label, deadline, expires_at, revoked_at, party_id, issued_at, version",
      )
      .eq("wedding_id", workspaceId)
      .is("revoked_at", null)
      .order("label")
      .limit(2500),
    supabase
      .from("invitation_parties")
      .select("id, household_id, label, expires_at, revoked_at, issued_at, version")
      .eq("wedding_id", workspaceId)
      .is("revoked_at", null)
      .limit(1000),
    supabase
      .from("guest_messages")
      .select("dedupe_key, guest_id, status, last_error, sending_since")
      .eq("wedding_id", workspaceId)
      .eq("kind", "invitation")
      .limit(5000),
  ]);
  if (events.error || invitations.error || parties.error || messages.error) return null;

  // Members only of invitations that could be offered: not yet sent, or sent by email.
  const emailed = new Set(messages.data.map((m) => m.dedupe_key.split(":").slice(1, 3).join(":")));
  const candidates = invitations.data.filter(
    (i) =>
      i.issued_at === null ||
      emailed.has(`event:${i.id}`) ||
      (i.party_id !== null && emailed.has(`party:${i.party_id}`)),
  );
  const ids = candidates.map((i) => i.id);
  const members: {
    invitation_id: string;
    guest_id: string;
    active: boolean;
    is_plus_one: boolean;
    rsvp_status: string;
    meal_option_id: string | null;
  }[] = [];
  for (let i = 0; i < ids.length; i += CHUNK) {
    const { data, error } = await supabase
      .from("invitation_members")
      .select("invitation_id, guest_id, active, is_plus_one, rsvp_status, meal_option_id")
      .eq("wedding_id", workspaceId)
      .in("invitation_id", ids.slice(i, i + CHUNK))
      .limit(5000);
    if (error) return null;
    members.push(...data);
  }
  const guestIds = [...new Set(members.map((m) => m.guest_id))];
  const guests = new Map<string, { name: string; email: string | null; archived: boolean }>();
  for (let i = 0; i < guestIds.length; i += CHUNK) {
    const { data, error } = await supabase
      .from("guests")
      .select("id, full_name, email, archived_at")
      .eq("wedding_id", workspaceId)
      .in("id", guestIds.slice(i, i + CHUNK));
    if (error) return null;
    for (const g of data) {
      guests.set(g.id, { name: g.full_name, email: g.email, archived: g.archived_at !== null });
    }
  }
  // The reply-by day reads in the wedding's zone, the zone Prepare invitations set it in.
  const zone = wedding.timezone;

  return planInvitationSends({
    invitations: candidates.map((i) => ({
      id: i.id,
      eventId: i.event_id,
      householdId: i.household_id,
      label: i.label,
      deadline: i.deadline,
      expiresAt: i.expires_at,
      revokedAt: i.revoked_at,
      partyId: i.party_id,
      issued: i.issued_at !== null,
      version: i.version,
    })),
    parties: parties.data.map((p) => ({
      id: p.id,
      householdId: p.household_id,
      label: p.label,
      expiresAt: p.expires_at,
      revokedAt: p.revoked_at,
      issued: p.issued_at !== null,
      version: p.version,
    })),
    members: members.flatMap((m) =>
      RSVP.has(m.rsvp_status)
        ? [
            {
              invitationId: m.invitation_id,
              guestId: m.guest_id,
              active: m.active,
              isPlusOne: m.is_plus_one,
              status: m.rsvp_status as "pending" | "accepted" | "declined",
              mealOptionId: m.meal_option_id,
            },
          ]
        : [],
    ),
    guests,
    events: events.data.map((e) => ({
      id: e.id,
      name: e.name,
      date: formatEventDate(e.local_date),
    })),
    messages: messages.data.flatMap((m): SentMessageRow[] =>
      STATUSES.has(m.status)
        ? [
            {
              dedupeKey: m.dedupe_key,
              guestId: m.guest_id,
              status: m.status as SentMessageRow["status"],
              lastError: m.last_error,
              sendingSince: m.sending_since,
            },
          ]
        : [],
    ),
    ctx: {
      weddingName: wedding.name,
      replyBy: (iso: string) => zonedDay(iso, zone, null).date,
    },
    hash: sha256,
    now,
  });
}

/**
 * When each invitation was first emailed, by invitation ("event:<id>") or all-events invitation
 * ("party:<id>"), for its status on Invitations & replies. Only sent emails count.
 */
export async function loadInvitationEmails(workspaceId: string): Promise<Map<string, string>> {
  const supabase = await createUserClient();
  const { data, error } = await supabase
    .from("guest_messages")
    .select("dedupe_key, sent_at")
    .eq("wedding_id", workspaceId)
    .eq("kind", "invitation")
    .eq("status", "sent")
    .limit(5000);
  if (error) throw new Error("Could not load invitation emails");
  const out = new Map<string, string>();
  for (const m of data) {
    const unit = m.dedupe_key.split(":").slice(1, 3).join(":");
    if (!m.sent_at) continue;
    const before = out.get(unit);
    if (!before || m.sent_at < before) out.set(unit, m.sent_at);
  }
  return out;
}
