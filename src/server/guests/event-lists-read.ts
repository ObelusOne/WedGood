import "server-only";
import {
  guestEventStatuses,
  guestEventsInput,
  type GuestEventStatus,
  type GuestEventsInput,
} from "@/domain/guests/event-lists";
import { buildGuestEventAnswers } from "@/domain/guests/replies";
import { loadEventRecords } from "@/server/events/queries";
import { collectPages, listActiveWeddingGuests } from "@/server/events/roster";
import { createUserClient } from "@/server/supabase/server";

/**
 * Each guest's events (ADR-075): the event guest lists they are on, links or not. RLS limits the
 * read to people who manage guests.
 */
export async function loadEventLists(workspaceId: string): Promise<Map<string, Set<string>>> {
  const supabase = await createUserClient();
  const rows = await collectPages((from, to) =>
    supabase
      .from("event_guests")
      .select("event_id, guest_id")
      .eq("wedding_id", workspaceId)
      .order("event_id")
      .order("guest_id")
      .range(from, to),
  );
  const byGuest = new Map<string, Set<string>>();
  for (const r of rows) {
    const set = byGuest.get(r.guest_id) ?? new Set<string>();
    set.add(r.event_id);
    byGuest.set(r.guest_id, set);
  }
  return byGuest;
}

/**
 * How many guests still on the wedding are on no event's guest list. "Create links for everyone"
 * starts from the lists, so these are the people it cannot reach until they are put on an event.
 * RLS limits the read to people who manage guests.
 */
export async function countGuestsOnNoEvent(workspaceId: string): Promise<number> {
  const supabase = await createUserClient();
  const [guests, lists] = await Promise.all([
    listActiveWeddingGuests(supabase, workspaceId),
    loadEventLists(workspaceId),
  ]);
  return guests.filter((g) => (lists.get(g.id)?.size ?? 0) === 0).length;
}

/** One guest's events (ADR-075): each event they have a link to, with the reply, or are listed on. */
export async function loadGuestEvents(
  workspaceId: string,
  guestId: string,
): Promise<GuestEventStatus[]> {
  const supabase = await createUserClient();
  const [listed, members] = await Promise.all([
    supabase
      .from("event_guests")
      .select("event_id")
      .eq("wedding_id", workspaceId)
      .eq("guest_id", guestId)
      .limit(50),
    supabase
      .from("invitation_members")
      .select("event_id, invitation_id, is_plus_one, active, rsvp_status")
      .eq("wedding_id", workspaceId)
      .eq("guest_id", guestId)
      .eq("active", true)
      .limit(50),
  ]);
  if (listed.error || members.error) throw new Error("Could not load the guest's events");
  // Which of their invitations are prepared and not sent yet (ADR-078).
  const unsent =
    members.data.length === 0
      ? { data: [], error: null }
      : await supabase
          .from("invitations")
          .select("id")
          .eq("wedding_id", workspaceId)
          .in(
            "id",
            members.data.map((m) => m.invitation_id),
          )
          .is("issued_at", null);
  if (unsent.error) throw new Error("Could not load the guest's events");
  const notSent = new Set(unsent.data.map((i) => i.id));
  const answers = buildGuestEventAnswers(
    members.data.map((m) => ({
      guestId,
      eventId: m.event_id,
      isPlusOne: m.is_plus_one,
      active: m.active,
      // An unknown status is never read as an answer.
      status:
        m.rsvp_status === "accepted" || m.rsvp_status === "declined" ? m.rsvp_status : "pending",
      issued: !notSent.has(m.invitation_id),
    })),
  );
  return guestEventStatuses(new Set(listed.data.map((r) => r.event_id)), answers.get(guestId));
}

/** What Home's journey needs from the guest list beyond its counts (ADR-076). */
export type GuestPlanProgress = {
  /** Guests still on the wedding with a priority set. */
  prioritized: number;
  /** Guests still on the wedding who are on at least one event's guest list. */
  onEvents: number;
};

/** RLS limits every read to people who manage guests; call it only for them. */
export async function loadGuestPlanProgress(workspaceId: string): Promise<GuestPlanProgress> {
  const supabase = await createUserClient();
  const [guests, lists] = await Promise.all([
    collectPages((from, to) =>
      supabase
        .from("guests")
        .select("id, priority")
        .eq("wedding_id", workspaceId)
        .is("archived_at", null)
        .order("id")
        .range(from, to),
    ),
    loadEventLists(workspaceId),
  ]);
  return {
    prioritized: guests.filter((g) => g.priority !== null).length,
    onEvents: guests.filter((g) => (lists.get(g.id)?.size ?? 0) > 0).length,
  };
}

/** One guest's events as Edit guest's boxes start from, in the events' own order. */
export async function loadGuestEventsInput(
  workspaceId: string,
  guestId: string,
): Promise<GuestEventsInput> {
  const [events, statuses] = await Promise.all([
    loadEventRecords(workspaceId),
    loadGuestEvents(workspaceId, guestId),
  ]);
  return guestEventsInput(events, statuses);
}
