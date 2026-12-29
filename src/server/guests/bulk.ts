"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import {
  GUEST_BULK_MAX,
  checkBulkReason,
  guestBulkResultMessage,
  isEventAction,
  parseGuestBulkAction,
} from "@/domain/guests/bulk";
import { cleanBlock, toGuestPayload, validateGuest } from "@/domain/guests/import";
import type { RemovalEffects } from "@/domain/guests/removal";
import { ForbiddenError, requireCapability } from "@/server/auth/workspace-guard";
import { createUserClient } from "@/server/supabase/server";
import { friendlyGuestError } from "./errors";
import { readBulkRemovalPreview } from "./removal-read";

export type GuestBulkState =
  | { status: "idle" }
  | { status: "ok"; message: string }
  | { status: "error"; message: string; fieldErrors?: Record<string, string> };

const STALE =
  "Some of these guests or their answers changed since you opened the page. Nothing was saved. Reload and try again.";

async function denied(workspaceId: string): Promise<string | null> {
  try {
    await requireCapability(workspaceId, "guests.manage");
    return null;
  } catch (error) {
    if (error instanceof ForbiddenError) return friendlyGuestError({ code: "42501" });
    throw error;
  }
}

const status = z.enum(["accepted", "declined", "pending"]).nullable();
const input = z.object({
  workspaceId: z.uuid(),
  eventId: z.uuid().optional(),
  items: z
    .array(
      z.object({
        id: z.uuid(),
        version: z.number().int().min(1),
        status: status.optional(),
        meal: z.uuid().nullable().optional(),
      }),
    )
    .min(1)
    .max(GUEST_BULK_MAX),
});

const result = z.object({
  changed: z.number().int(),
  unchanged: z.number().int(),
  skipped: z.array(z.object({ id: z.string(), reason: z.string() })),
});

/**
 * Applies one change to every ticked guest in a single transaction (`bulk_update_guests`).
 * Permission is checked here and again in the database, which also checks every guest belongs to
 * this wedding and has not changed since the page was read.
 */
export async function bulkUpdateGuests(_: GuestBulkState, form: FormData): Promise<GuestBulkState> {
  let items: unknown;
  try {
    items = JSON.parse(String(form.get("items") ?? ""));
  } catch {
    items = null;
  }
  const parsed = input.safeParse({
    workspaceId: form.get("workspaceId"),
    eventId: form.get("eventId") || undefined,
    items,
  });
  if (!parsed.success) return { status: "error", message: "Reload the page and try again." };
  const { workspaceId, eventId } = parsed.data;
  const action = parseGuestBulkAction(form.get("action"), form.get("value"));
  if (!action) return { status: "error", message: "Choose what to change, then try again." };
  let reason: string | undefined;
  if (isEventAction(action.type)) {
    if (!eventId) return { status: "error", message: "Choose an event in Show replies for first." };
    const checked = checkBulkReason(form.get("reason"));
    if (!checked.ok)
      return {
        status: "error",
        message: "Please check the highlighted details.",
        fieldErrors: { reason: checked.error },
      };
    reason = checked.reason;
  }
  const refusal = await denied(workspaceId);
  if (refusal) return { status: "error", message: refusal };

  const value =
    action.type === "household"
      ? action.name
      : action.type === "age"
        ? action.age
        : action.type === "priority"
          ? action.priority
          : action.type === "side"
            ? action.sideId
            : action.type === "wedding_party"
              ? String(action.inParty)
              : action.type === "tag_add" || action.type === "tag_remove"
                ? action.tag
                : action.type === "reply"
                  ? action.status
                  : action.type === "meal"
                    ? action.mealOptionId
                    : null;
  const supabase = await createUserClient();
  const { data, error } = await supabase.rpc("bulk_update_guests", {
    p_wedding: workspaceId,
    p_items: parsed.data.items,
    p_action: action.type,
    ...(value !== null && { p_value: value }),
    ...(eventId && isEventAction(action.type) && { p_event: eventId }),
    ...(reason !== undefined && { p_reason: reason }),
  });
  if (error) {
    return {
      status: "error",
      message: error.code === "55000" ? STALE : friendlyGuestError(error),
    };
  }
  revalidatePath(`/app/${workspaceId}`, "layout");
  const counts = result.safeParse(data);
  if (!counts.success) return { status: "ok", message: "Saved." };
  return {
    status: "ok",
    message: guestBulkResultMessage(action, {
      changed: counts.data.changed,
      unchanged: counts.data.unchanged,
      skipped: counts.data.skipped.length,
    }),
  };
}

export type BulkRemovalPreview =
  { status: "ok"; count: number; effects: RemovalEffects } | { status: "error"; message: string };

/** Read-only: what removing the ticked guests from the wedding would change. */
export async function previewBulkRemoval(
  workspaceId: string,
  guestIds: readonly string[],
): Promise<BulkRemovalPreview> {
  const ids = z
    .object({ workspaceId: z.uuid(), guestIds: z.array(z.uuid()).min(1).max(GUEST_BULK_MAX) })
    .safeParse({ workspaceId, guestIds });
  if (!ids.success) return { status: "error", message: "Reload the page and try again." };
  const refusal = await denied(workspaceId);
  if (refusal) return { status: "error", message: "You don't have access to remove guests." };
  try {
    const read = await readBulkRemovalPreview(
      await createUserClient(),
      ids.data.workspaceId,
      ids.data.guestIds,
    );
    return { status: "ok", ...read };
  } catch {
    return { status: "error", message: "Could not load what this changes." };
  }
}

const PEOPLE_MAX = 20;
const person = z.object({ fullName: z.string().max(200), ageGroup: z.string().max(10) });

/**
 * "Add a household": the household with its mailing address, notes and people, created together
 * in one transaction (`create_household_with_guests`), so a failure leaves nothing half-made.
 * Field errors come back keyed `name`, `address`, `notes` and `people.<index>`.
 */
export async function addHousehold(_: GuestBulkState, form: FormData): Promise<GuestBulkState> {
  let people: unknown;
  try {
    people = JSON.parse(String(form.get("people") ?? ""));
  } catch {
    people = null;
  }
  const parsed = z
    .object({
      workspaceId: z.uuid(),
      key: z.string().min(8).max(128),
      people: z.array(person).min(1).max(PEOPLE_MAX),
    })
    .safeParse({
      workspaceId: form.get("workspaceId"),
      key: form.get("idempotencyKey"),
      people,
    });
  if (!parsed.success) return { status: "error", message: "Reload the page and try again." };
  const { workspaceId } = parsed.data;
  const name = String(form.get("name") ?? "")
    .replace(/\s+/g, " ")
    .trim();
  const address = cleanBlock(String(form.get("address") ?? ""));
  const notes = cleanBlock(String(form.get("notes") ?? ""));
  const errors: Record<string, string> = {};
  if (name === "") errors.name = "Add a household name.";
  else if (name.length > 120) errors.name = "Use 120 characters or fewer.";
  if (address.length > 300) errors.address = "Use 300 characters or fewer.";
  if (notes.length > 500) errors.notes = "Use 500 characters or fewer.";
  const rows = parsed.data.people.map((p, i) => {
    const checked = validateGuest({ fullName: p.fullName, ageGroup: p.ageGroup });
    if (!checked.ok) errors[`people.${i}`] = checked.errors.fullName ?? "Check this person.";
    return checked.ok ? toGuestPayload({ ...checked.guest, household: null }) : null;
  });
  if (Object.keys(errors).length > 0)
    return {
      status: "error",
      message: "Please check the highlighted details.",
      fieldErrors: errors,
    };

  const refusal = await denied(workspaceId);
  if (refusal) return { status: "error", message: refusal };
  const supabase = await createUserClient();
  const { error } = await supabase.rpc("create_household_with_guests", {
    p_wedding: workspaceId,
    p_name: name,
    p_address: address,
    p_notes: notes,
    p_guests: rows,
    p_idempotency_key: parsed.data.key,
  });
  if (error) {
    return error.code === "23505"
      ? {
          status: "error",
          message: "Please check the highlighted details.",
          fieldErrors: {
            name: "You already have a household with that name. Add people to it from Add a guest.",
          },
        }
      : { status: "error", message: friendlyGuestError(error) };
  }
  revalidatePath(`/app/${workspaceId}`, "layout");
  const n = rows.length;
  return { status: "ok", message: `Added ${name} with ${n} ${n === 1 ? "guest" : "guests"}.` };
}
