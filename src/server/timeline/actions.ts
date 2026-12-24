"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { quickAddInput } from "@/domain/timeline/quick-add";
import {
  parseTimelineInput,
  type TimelineFormValues,
  type TimelineInput,
} from "@/domain/timeline/timeline";
import { ForbiddenError, requireCapability } from "@/server/auth/workspace-guard";
import { createUserClient } from "@/server/supabase/server";
import { friendlyTimelineError } from "./errors";
import { loadEventLabels } from "./queries";

export type TimelineActionState =
  | { status: "idle" }
  | { status: "ok"; message: string }
  | {
      status: "error";
      message: string;
      fieldErrors: Record<string, string>;
      values: Partial<TimelineFormValues>;
    };

const uuid = z.uuid();
const version = z.coerce.number().int().min(1);
const idemKey = z.string().min(8).max(128);

const FIELDS = [
  "title",
  "date",
  "startTime",
  "endDate",
  "endTime",
  "location",
  "responsibleLabel",
  "contact",
  "notes",
  "assignee",
  "vendor",
  "status",
] as const;

function fail(
  message: string,
  fieldErrors: Record<string, string> = {},
  values: Partial<TimelineFormValues> = {},
): TimelineActionState {
  return { status: "error", message, fieldErrors, values };
}

function read(form: FormData): Partial<TimelineFormValues> {
  const out: Partial<TimelineFormValues> = {};
  for (const f of FIELDS) {
    const v = form.get(f);
    out[f] = typeof v === "string" ? v : "";
  }
  return out;
}

async function authorize(workspaceId: string): Promise<TimelineActionState | null> {
  try {
    await requireCapability(workspaceId, "plan.edit");
    return null;
  } catch (e) {
    if (e instanceof ForbiddenError) return fail(friendlyTimelineError({ code: "42501" }));
    throw e;
  }
}

const refresh = (workspaceId: string) => revalidatePath(`/app/${workspaceId}`, "layout");
const reload = fail("Reload the page and try again.");

export async function createTimelineItem(
  _: TimelineActionState,
  form: FormData,
): Promise<TimelineActionState> {
  const ids = z.object({ workspaceId: uuid, eventId: uuid, idempotencyKey: idemKey }).safeParse({
    workspaceId: form.get("workspaceId"),
    eventId: form.get("eventId"),
    idempotencyKey: form.get("idempotencyKey"),
  });
  if (!ids.success) return reload;
  const denied = await authorize(ids.data.workspaceId);
  if (denied) return denied;

  const values = read(form);
  // The zone is the event's (its own, else the wedding's), read here, never taken from the browser.
  const zone = await eventZone(ids.data.workspaceId, ids.data.eventId);
  if (!zone) return reload;
  const parsed = parseTimelineInput(values, zone);
  if (!parsed.ok) return fail("Please fix the highlighted fields.", parsed.fieldErrors, values);
  const error = await insertItem(ids.data, parsed.value, zone);
  if (error) return fail(friendlyTimelineError(error), {}, values);
  refresh(ids.data.workspaceId);
  return { status: "ok", message: "Added to the agenda." };
}

async function eventZone(workspaceId: string, eventId: string): Promise<string | null> {
  const label = (await loadEventLabels(workspaceId)).find((e) => e.id === eventId);
  return label?.effectiveTimeZone ?? null;
}

/**
 * One insert for the full form and the quick add. The database is told which zone the clock time
 * was read in and refuses the write if the event's zone changed meanwhile; a retry with the same
 * idempotency key returns the first item instead of adding a second.
 */
async function insertItem(
  ids: { workspaceId: string; eventId: string; idempotencyKey: string },
  v: TimelineInput,
  zone: string,
) {
  const supabase = await createUserClient();
  const { error } = await supabase.rpc("create_timeline_item", {
    p_wedding: ids.workspaceId,
    p_event: ids.eventId,
    p_title: v.title,
    p_starts_at: v.startsAt,
    ...(v.endsAt ? { p_ends_at: v.endsAt } : {}),
    ...(v.location ? { p_location: v.location } : {}),
    ...(v.responsibleLabel ? { p_responsible_label: v.responsibleLabel } : {}),
    ...(v.contact ? { p_contact: v.contact } : {}),
    ...(v.notes ? { p_notes: v.notes } : {}),
    ...(v.assignee ? { p_assignee: v.assignee } : {}),
    ...(v.vendor ? { p_vendor: v.vendor } : {}),
    p_status: v.status,
    p_idempotency_key: ids.idempotencyKey,
    p_expected_zone: zone,
  });
  return error;
}

export type QuickAddState =
  | { status: "idle" }
  | { status: "ok"; message: string }
  | {
      status: "error";
      message: string;
      field: "line" | "date" | null;
      values: { line: string; date: string };
    };

/**
 * The agenda's one-line quick add (RF-07D): "4:30 PM Ceremony" on the agenda's day, read in the
 * event's zone on the server. The line is parsed here, never trusted from the browser, and goes
 * through the full form's rules, so a time skipped or repeated by a clock change is refused.
 */
export async function quickAddTimelineItem(
  _: QuickAddState,
  form: FormData,
): Promise<QuickAddState> {
  const line = typeof form.get("line") === "string" ? String(form.get("line")) : "";
  const date = typeof form.get("date") === "string" ? String(form.get("date")).trim() : "";
  const values = { line, date };
  const again = (message: string, field: "line" | "date" | null = null): QuickAddState => ({
    status: "error",
    message,
    field,
    values,
  });
  const ids = z.object({ workspaceId: uuid, eventId: uuid, idempotencyKey: idemKey }).safeParse({
    workspaceId: form.get("workspaceId"),
    eventId: form.get("eventId"),
    idempotencyKey: form.get("idempotencyKey"),
  });
  if (!ids.success) return again("Reload the page and try again.");
  const denied = await authorize(ids.data.workspaceId);
  if (denied?.status === "error") return again(denied.message);

  const zone = await eventZone(ids.data.workspaceId, ids.data.eventId);
  if (!zone) return again("Reload the page and try again.");
  const parsed = quickAddInput(line, date, zone);
  if (!parsed.ok) return again(parsed.message, parsed.field);
  const error = await insertItem(ids.data, parsed.value, zone);
  if (error) return again(friendlyTimelineError(error));
  refresh(ids.data.workspaceId);
  return { status: "ok", message: `Added ${parsed.value.title}.` };
}

export async function updateTimelineItem(
  _: TimelineActionState,
  form: FormData,
): Promise<TimelineActionState> {
  const ids = z.object({ workspaceId: uuid, itemId: uuid, version }).safeParse({
    workspaceId: form.get("workspaceId"),
    itemId: form.get("itemId"),
    version: form.get("version"),
  });
  if (!ids.success) return reload;
  const denied = await authorize(ids.data.workspaceId);
  if (denied) return denied;

  const values = read(form);
  const supabase = await createUserClient();
  // The item's stored zone is authoritative (the database keeps it equal to its event's zone), so it
  // is read here and never taken from the browser. If the zone changed after the form was opened, the
  // item's version changed with it and the save below is refused as a conflict, not misread.
  const stored = await supabase
    .from("timeline_items")
    .select("timezone")
    .eq("id", ids.data.itemId)
    .eq("wedding_id", ids.data.workspaceId)
    .maybeSingle();
  if (stored.error || !stored.data) return reload;
  const parsed = parseTimelineInput(values, stored.data.timezone);
  if (!parsed.ok) return fail("Please fix the highlighted fields.", parsed.fieldErrors, values);
  const v = parsed.value;

  const { error } = await supabase.rpc("update_timeline_item", {
    p_wedding: ids.data.workspaceId,
    p_item: ids.data.itemId,
    p_expected_version: ids.data.version,
    p_title: v.title,
    p_starts_at: v.startsAt,
    ...(v.endsAt ? { p_ends_at: v.endsAt } : {}),
    ...(v.location ? { p_location: v.location } : {}),
    ...(v.responsibleLabel ? { p_responsible_label: v.responsibleLabel } : {}),
    ...(v.contact ? { p_contact: v.contact } : {}),
    ...(v.notes ? { p_notes: v.notes } : {}),
    ...(v.assignee ? { p_assignee: v.assignee } : {}),
    ...(v.vendor ? { p_vendor: v.vendor } : {}),
    p_status: v.status,
  });
  if (error) return fail(friendlyTimelineError(error), {}, values);
  refresh(ids.data.workspaceId);
  return { status: "ok", message: "Saved." };
}

export async function deleteTimelineItem(
  _: TimelineActionState,
  form: FormData,
): Promise<TimelineActionState> {
  const ids = z.object({ workspaceId: uuid, itemId: uuid, version }).safeParse({
    workspaceId: form.get("workspaceId"),
    itemId: form.get("itemId"),
    version: form.get("version"),
  });
  if (!ids.success) return reload;
  const denied = await authorize(ids.data.workspaceId);
  if (denied) return denied;
  const supabase = await createUserClient();
  const { error } = await supabase.rpc("delete_timeline_item", {
    p_wedding: ids.data.workspaceId,
    p_item: ids.data.itemId,
    p_expected_version: ids.data.version,
  });
  if (error) return fail(friendlyTimelineError(error));
  refresh(ids.data.workspaceId);
  return { status: "ok", message: "Removed from the agenda." };
}
