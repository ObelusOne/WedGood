"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { ForbiddenError, requireCapability } from "@/server/auth/workspace-guard";
import { createUserClient } from "@/server/supabase/server";

/**
 * Event guest lists (ADR-075): who the couple means to invite to each event. Nothing here creates,
 * changes or removes an invitation link; a guest with a link is removed from an event on its own
 * guest list, with the preview of what that changes.
 */
export type EventListState =
  { status: "idle" } | { status: "ok"; message: string } | { status: "error"; message: string };

const uuid = z.uuid();
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function friendly(error: { code?: string }): string {
  switch (error.code) {
    case "42501":
      return "You don't have access to change this event's guest list, or it was removed. Reload to see the latest.";
    case "28000":
      return "Please sign in again to continue.";
    case "55000":
      return "Some of these guests changed since you opened the page. Nothing was saved. Reload and try again.";
    case "55006":
      return "Someone here already has an invitation link to this event. Nothing was saved. Remove them on the event's guest list, which shows what changes.";
    case "22023":
      return "Please check the details and try again.";
    default:
      return "We couldn't save this change. Try again.";
  }
}

async function denied(workspaceId: string): Promise<string | null> {
  try {
    await requireCapability(workspaceId, "guests.manage");
    return null;
  } catch (error) {
    if (error instanceof ForbiddenError) return friendly({ code: "42501" });
    throw error;
  }
}

function idList(raw: FormDataEntryValue | null): string[] | null {
  try {
    const parsed = z
      .array(uuid)
      .min(1)
      .max(2000)
      .safeParse(JSON.parse(String(raw ?? "[]")));
    return parsed.success ? [...new Set(parsed.data)] : null;
  } catch {
    return null;
  }
}

/** Puts guests on one or more events' guest lists, in one transaction (`add_event_guests`). */
export async function addGuestsToEvents(
  _: EventListState,
  form: FormData,
): Promise<EventListState> {
  const workspaceId = uuid.safeParse(form.get("workspaceId"));
  const guests = idList(form.get("guests"));
  const events = [
    ...new Set(form.getAll("event").filter((v): v is string => uuid.safeParse(v).success)),
  ];
  if (!workspaceId.success || !guests)
    return { status: "error", message: "Reload the page and try again." };
  if (events.length === 0) return { status: "error", message: "Choose at least one event." };
  const refusal = await denied(workspaceId.data);
  if (refusal) return { status: "error", message: refusal };
  const supabase = await createUserClient();
  const { data, error } = await supabase.rpc("add_event_guests", {
    p_wedding: workspaceId.data,
    p_events: events,
    p_guests: guests,
  });
  if (error) return { status: "error", message: friendly(error) };
  revalidatePath(`/app/${workspaceId.data}`, "layout");
  const added = z.object({ added: z.number() }).safeParse(data);
  return {
    status: "ok",
    message:
      added.success && added.data.added === 0
        ? "Everyone was already on those events."
        : `Added to ${plural(events.length, "event", "events")}. No invitations were created.`,
  };
}

/** Takes guests without a link off one event's guest list (`set_event_guests`). */
export async function takeGuestsOffEvent(
  _: EventListState,
  form: FormData,
): Promise<EventListState> {
  const ids = z.object({ workspaceId: uuid, eventId: uuid }).safeParse({
    workspaceId: form.get("workspaceId"),
    eventId: form.get("eventId"),
  });
  const guests = idList(form.get("guests"));
  if (!ids.success || !guests)
    return { status: "error", message: "Reload the page and try again." };
  const refusal = await denied(ids.data.workspaceId);
  if (refusal) return { status: "error", message: refusal };
  const supabase = await createUserClient();
  const { data, error } = await supabase.rpc("set_event_guests", {
    p_wedding: ids.data.workspaceId,
    p_event: ids.data.eventId,
    p_add: [],
    p_remove: guests,
  });
  if (error) return { status: "error", message: friendly(error) };
  revalidatePath(`/app/${ids.data.workspaceId}`, "layout");
  const removed = z.object({ removed: z.number() }).safeParse(data);
  const n = removed.success ? removed.data.removed : guests.length;
  return {
    status: "ok",
    message:
      n === 0 ? "Nobody needed taking off." : `Took ${plural(n, "guest", "guests")} off the event.`,
  };
}

/**
 * What removing a guest who has a link to an event needs (ADR-075 amendment): their place on the
 * link and the link's version for `remove_event_guest`, whether the removal closes the link (they
 * are its last named guest, so its plus-ones go too) and whether it is part of a live multi-event
 * link, which the database refuses to edit (55006) until that link is revoked. Read when the
 * removal is asked for, so the version is current. The removal itself is `removeEventGuest`, the
 * event page's own action, so there is one way to do it.
 */
export type GuestEventLink =
  | {
      status: "ok";
      memberId: string;
      version: number;
      closesInvitation: boolean;
      plusOnesRemoved: number;
      sharedLink: boolean;
    }
  | { status: "error"; message: string };

export async function loadGuestEventLink(
  workspaceId: string,
  guestId: string,
  eventId: string,
): Promise<GuestEventLink> {
  const ids = z
    .object({ workspaceId: uuid, guestId: uuid, eventId: uuid })
    .safeParse({ workspaceId, guestId, eventId });
  if (!ids.success) return { status: "error", message: "Reload the page and try again." };
  const refusal = await denied(ids.data.workspaceId);
  if (refusal) return { status: "error", message: refusal };
  const w = ids.data.workspaceId;
  const supabase = await createUserClient();
  const gone = {
    status: "error",
    message: "They no longer have a link to this event. Reload to see the latest.",
  } as const;
  const member = await supabase
    .from("invitation_members")
    .select("id, invitation_id, is_plus_one")
    .eq("wedding_id", w)
    .eq("event_id", ids.data.eventId)
    .eq("guest_id", ids.data.guestId)
    .eq("active", true)
    .maybeSingle();
  if (member.error) return { status: "error", message: "Could not check their link. Try again." };
  if (!member.data) return gone;
  const [invite, members] = await Promise.all([
    supabase
      .from("invitations")
      .select("version, party_id")
      .eq("wedding_id", w)
      .eq("id", member.data.invitation_id)
      .is("revoked_at", null)
      .maybeSingle(),
    supabase
      .from("invitation_members")
      .select("is_plus_one")
      .eq("wedding_id", w)
      .eq("invitation_id", member.data.invitation_id)
      .eq("active", true),
  ]);
  if (invite.error || members.error) {
    return { status: "error", message: "Could not check their link. Try again." };
  }
  if (!invite.data) return gone;
  let sharedLink = false;
  if (invite.data.party_id) {
    const party = await supabase
      .from("invitation_parties")
      .select("id")
      .eq("wedding_id", w)
      .eq("id", invite.data.party_id)
      .is("revoked_at", null)
      .gt("expires_at", new Date().toISOString())
      .maybeSingle();
    if (party.error) return { status: "error", message: "Could not check their link. Try again." };
    sharedLink = party.data !== null;
  }
  const named = members.data.filter((m) => !m.is_plus_one).length;
  const closesInvitation = !member.data.is_plus_one && named === 1;
  return {
    status: "ok",
    memberId: member.data.id,
    version: invite.data.version,
    closesInvitation,
    plusOnesRemoved: closesInvitation ? members.data.length - named : 0,
    sharedLink,
  };
}
