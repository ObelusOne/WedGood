"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import {
  BULK_STATUS_LABEL,
  bulkCounts,
  BULK_LINK_LIMIT,
  parseBulkDates,
  parseBulkPeople,
  parseBulkSkips,
  type BulkCounts,
  type BulkPreviewRow,
  type BulkStatus,
  type PrepareState,
  type PreparedInvitation,
} from "@/domain/events/bulk-links";
import { ForbiddenError, requireCapability } from "@/server/auth/workspace-guard";
import { partyLinksEnabled } from "@/server/rsvp/flags";
import { createUserClient } from "@/server/supabase/server";
import { friendlyEventError } from "./errors";

const uuid = z.uuid();
/** A row's key as the preview lists it: "h:" a household, "g:" a guest on their own. */
const rowKey = z.string().regex(/^[hg]:[0-9a-f-]{36}$/);
const idemKey = z.string().min(8).max(128);
const STATUSES = new Set<string>(Object.keys(BULK_STATUS_LABEL));

export type BulkPreviewState =
  | { status: "ok"; counts: BulkCounts; rows: BulkPreviewRow[] }
  | { status: "error"; message: string };

const fail = (message: string, fieldErrors: Record<string, string> = {}): PrepareState => ({
  status: "error",
  message,
  fieldErrors,
});

async function authorize(workspaceId: string): Promise<string | null> {
  try {
    await requireCapability(workspaceId, "guests.manage");
    return null;
  } catch (e) {
    if (e instanceof ForbiddenError) return friendlyEventError({ code: "42501" });
    throw e;
  }
}

function friendlyBulkError(error: { code?: string }): string {
  switch (error.code) {
    case "40001":
      return "Your guest list changed while you were setting this up. Nothing was prepared. Go back to the check and try again.";
    case "23505":
      return "This request was already used with different details. Reload the page and try again.";
    case "22023":
      return "Check the events and dates, then try again. Nothing was prepared.";
    default:
      return friendlyEventError(error);
  }
}

/** The chosen events in the order guests see them (date, then name), or null if any is not here. */
async function chosenEvents(
  workspaceId: string,
  eventIds: readonly string[],
): Promise<{ id: string; name: string }[] | null> {
  const supabase = await createUserClient();
  const { data, error } = await supabase
    .from("events")
    .select("id, name")
    .eq("wedding_id", workspaceId)
    .in("id", [...eventIds])
    .order("local_date", { nullsFirst: false })
    .order("name")
    .order("id");
  if (error || data.length !== eventIds.length) return null;
  return data;
}

/** The households the couple ticked, once each, in the order sent. */
function readKeys(form: FormData): string[] {
  return [
    ...new Set(
      form
        .getAll("includeKey")
        .filter((v): v is string => typeof v === "string" && rowKey.safeParse(v).success),
    ),
  ];
}

function readEventIds(form: FormData): string[] {
  return [
    ...new Set(
      form
        .getAll("eventId")
        .filter((v): v is string => typeof v === "string" && uuid.safeParse(v).success),
    ),
  ];
}

/**
 * Who can be invited to these events. Read only: the database makes the same plan the prepare
 * call will, so what this shows is what the call does (unless the guest list changes between).
 */
export async function previewBulkLinks(
  workspaceId: string,
  eventIds: string[],
): Promise<BulkPreviewState> {
  const parsed = z
    .object({ workspaceId: uuid, eventIds: z.array(uuid).min(1).max(12) })
    .safeParse({ workspaceId, eventIds });
  if (!parsed.success) return { status: "error", message: "Choose at least one event." };
  const denied = await authorize(parsed.data.workspaceId);
  if (denied) return { status: "error", message: denied };
  const supabase = await createUserClient();
  const { data, error } = await supabase.rpc("preview_bulk_links", {
    p_wedding: parsed.data.workspaceId,
    p_event_ids: parsed.data.eventIds,
  });
  if (error) return { status: "error", message: friendlyBulkError(error) };
  const rows: BulkPreviewRow[] = data.flatMap((r) =>
    STATUSES.has(r.o_status)
      ? [
          {
            key: r.o_key,
            label: r.o_label,
            status: r.o_status as BulkStatus,
            guests: r.o_guests,
            plusOne: r.o_plus_one,
            events: r.o_events,
            people: parseBulkPeople(r.o_people),
            skipped: parseBulkSkips(r.o_skipped),
          },
        ]
      : [],
  );
  return { status: "ok", counts: bulkCounts(rows), rows };
}

/**
 * Prepares the invitations the couple ticked (ADR-078, INV-2): an invitation per event each ticked
 * household or guest is on, and one invitation for all of them when several events are chosen.
 * Only ticked rows are covered, never "everyone else", and each must still be eligible (the
 * database checks again under its lock). No link is made and nothing is sent: the invitations are
 * Not sent yet until their links are made (New link today; sending later).
 */
export async function prepareInvitations(_: PrepareState, form: FormData): Promise<PrepareState> {
  const ids = z.object({ workspaceId: uuid, key: idemKey }).safeParse({
    workspaceId: form.get("workspaceId"),
    key: form.get("idempotencyKey"),
  });
  const eventIds = readEventIds(form);
  if (!ids.success) return fail("Reload the page and try again.");
  if (eventIds.length === 0 || eventIds.length > 12) {
    return fail("Choose at least one event.", { events: "Choose at least one event." });
  }
  const keys = readKeys(form);
  if (keys.length === 0 || keys.length > BULK_LINK_LIMIT) {
    return fail(
      keys.length === 0
        ? "Tick at least one household or guest."
        : `Tick ${BULK_LINK_LIMIT} at most at a time. Prepare those, then run this again for the rest.`,
    );
  }
  const plusOnes = String(form.get("plusOnes") ?? "");
  if (!/^[0-5]$/.test(plusOnes))
    return fail("Check the highlighted details.", { plusOnes: "Choose 0 to 5." });
  const denied = await authorize(ids.data.workspaceId);
  if (denied) return fail(denied);
  if (eventIds.length >= 2 && !partyLinksEnabled()) {
    return fail("One invitation for all events is turned off. Choose a single event.", {
      events: "Choose a single event.",
    });
  }

  const supabase = await createUserClient();
  const [events, wedding] = await Promise.all([
    chosenEvents(ids.data.workspaceId, eventIds),
    supabase.from("weddings").select("timezone").eq("id", ids.data.workspaceId).maybeSingle(),
  ]);
  if (!events || wedding.error || !wedding.data) {
    return fail("An event changed. Reload the page and try again.");
  }
  const dates = parseBulkDates({
    deadline: String(form.get("deadline") ?? ""),
    expires: String(form.get("expires") ?? ""),
    timeZone: wedding.data.timezone,
    now: new Date(),
  });
  if (!dates.ok) return fail("Check the highlighted details.", dates.errors);

  const chosen = new Set(keys);
  const orderedIds = events.map((e) => e.id);
  const plan = await previewBulkLinks(ids.data.workspaceId, orderedIds);
  if (plan.status === "error") return fail(plan.message);

  // The database checks, under its lock, that every ticked key can still be invited and refuses
  // the whole call if not. A retry of a call that already worked is answered from its saved result.
  const { data, error } = await supabase.rpc("prepare_invitations", {
    p_wedding: ids.data.workspaceId,
    p_event_ids: orderedIds,
    p_keys: keys,
    p_plus_one_quota: Number(plusOnes),
    p_expires_at: dates.expires,
    p_idempotency_key: ids.data.key,
    ...(dates.deadline && { p_deadline: dates.deadline }),
  });
  if (error) return fail(friendlyBulkError(error));

  const eventName = new Map(events.map((e) => [e.id, e.name]));
  // Events are named in the order guests see them (date, then name), as the page lists them.
  const eventOrder = new Map(orderedIds.map((id, i) => [id, i]));
  const named = (ids: readonly string[]) =>
    [...new Set(ids)]
      .sort((a, b) => (eventOrder.get(a) ?? 99) - (eventOrder.get(b) ?? 99))
      .map((id) => eventName.get(id) ?? "Event");
  const prepared: PreparedInvitation[] = data.map((r) => ({
    label: r.o_label,
    household: r.o_household_id !== null,
    guests: parseBulkPeople(r.o_guests).map((p) => ({ name: p.name, events: named(p.events) })),
    events: named(r.o_event_ids),
  }));
  revalidatePath(`/app/${ids.data.workspaceId}`, "layout");
  const replayed = data.length > 0 && data.every((r) => r.o_replayed);
  const who = `${prepared.length} ${prepared.length === 1 ? "household or guest" : "households and guests"}`;
  return {
    status: "ok",
    message: replayed
      ? `These invitations were already prepared for ${who}. Nothing new was made.`
      : `Prepared invitations for ${who}. Nothing has been sent, and no links exist yet.`,
    prepared,
    leftOut: plan.rows.filter((r) => r.status === "new" && !chosen.has(r.key)).length,
  };
}
