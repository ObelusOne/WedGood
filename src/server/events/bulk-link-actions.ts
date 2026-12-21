"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import {
  BULK_STATUS_LABEL,
  bulkCounts,
  bulkLinksCsv,
  BULK_LINK_LIMIT,
  bulkTokensNeeded,
  parseBulkDates,
  type BulkCounts,
  type BulkLinkResult,
  type BulkLinksState,
  type BulkPreviewRow,
  type BulkStatus,
} from "@/domain/events/bulk-links";
import { ForbiddenError, requireCapability } from "@/server/auth/workspace-guard";
import { generateInviteToken, type InviteToken } from "@/server/members/invite-token";
import { partyLinksEnabled } from "@/server/rsvp/flags";
import { createUserClient } from "@/server/supabase/server";
import { friendlyEventError } from "./errors";
import { eventLinkUrl, linkAddressConfigured, partyLinkUrl } from "./link-urls";

const uuid = z.uuid();
/** A row's key as the preview lists it: "h:" a household, "g:" a guest on their own. */
const rowKey = z.string().regex(/^[hg]:[0-9a-f-]{36}$/);
const idemKey = z.string().min(8).max(128);
const STATUSES = new Set<string>(Object.keys(BULK_STATUS_LABEL));

export type BulkPreviewState =
  | { status: "ok"; counts: BulkCounts; rows: BulkPreviewRow[] }
  | { status: "error"; message: string };

const fail = (message: string, fieldErrors: Record<string, string> = {}): BulkLinksState => ({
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
      return "Your guest list changed while you were setting this up. Nothing was created. Go back to the check and try again.";
    case "23505":
      return "This request was already used with different details. Reload the page and try again.";
    case "22023":
      return "Check the events and dates, then try again. Nothing was created.";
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
 * Who would get a link for these events. Read only: the database makes the same plan the create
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
          },
        ]
      : [],
  );
  return { status: "ok", counts: bulkCounts(rows), rows };
}

/**
 * Creates the links the couple ticked: an invitation per chosen event for each ticked household or
 * guest, and one link for all events when several are chosen. Only ticked rows are covered, never
 * "everyone else", and each must still be eligible (the database checks again). Nothing is sent.
 * The links are returned once, with the mail-merge file built from the same list; neither is
 * stored, and the database keeps only hashes.
 */
export async function createBulkLinks(_: BulkLinksState, form: FormData): Promise<BulkLinksState> {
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
        : `Tick ${BULK_LINK_LIMIT} at most at a time. Create those, then run this again for the rest.`,
    );
  }
  const plusOnes = String(form.get("plusOnes") ?? "");
  if (!/^[0-5]$/.test(plusOnes))
    return fail("Check the highlighted details.", { plusOnes: "Choose 0 to 5." });
  const denied = await authorize(ids.data.workspaceId);
  if (denied) return fail(denied);
  if (eventIds.length >= 2 && !partyLinksEnabled()) {
    return fail("One link for all events is turned off. Choose a single event.", {
      events: "Choose a single event.",
    });
  }

  // The links are shown once and never stored, so refuse before creating any that could not be shown.
  if (!linkAddressConfigured()) {
    return fail(
      "Links can't be made right now because this app's web address isn't set. Nothing was created.",
    );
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

  // Only hashes leave this server. A replayed call gets no raw link back, because none is kept.
  // The database checks, under its lock, that every ticked key can still get a link and refuses the
  // whole call if not. A retry of a call that already worked is answered from its saved result
  // first, even though its households now have links, so this does not check eligibility itself.
  const pool: InviteToken[] = Array.from(
    { length: bulkTokensNeeded(keys.length, orderedIds.length) },
    generateInviteToken,
  );
  const { data, error } = await supabase.rpc("create_bulk_links", {
    p_wedding: ids.data.workspaceId,
    p_event_ids: orderedIds,
    p_keys: keys,
    p_plus_one_quota: Number(plusOnes),
    p_expires_at: dates.expires,
    p_token_hashes: pool.map((t) => t.hash),
    p_idempotency_key: ids.data.key,
    ...(dates.deadline && { p_deadline: dates.deadline }),
  });
  if (error) return fail(friendlyBulkError(error));

  const eventName = new Map(events.map((e) => [e.id, e.name]));
  const links: BulkLinkResult[] = data.map((r) => {
    const raw = r.o_replayed ? undefined : pool[r.o_hash_position - 1]?.raw;
    const url =
      raw === undefined ? null : r.o_kind === "party" ? partyLinkUrl(raw) : eventLinkUrl(raw);
    return {
      label: r.o_label,
      household: r.o_household_id !== null,
      guests: r.o_guest_names,
      events: r.o_event_ids.map((id) => eventName.get(id) ?? "Event"),
      url,
    };
  });
  revalidatePath(`/app/${ids.data.workspaceId}`, "layout");
  const shown = links.some((l) => l.url !== null);
  return {
    status: "ok",
    message: shown
      ? `Created links for ${links.length} ${links.length === 1 ? "household or guest" : "households and guests"}. Nothing has been sent.`
      : "These links were already created. For privacy they can't be shown again. Use New link on a row to get a fresh one.",
    links,
    csv: bulkLinksCsv(links),
    leftOut: plan.rows.filter((r) => r.status === "new" && !chosen.has(r.key)).length,
  };
}
