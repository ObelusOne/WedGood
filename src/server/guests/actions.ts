"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { parseCsv } from "@/domain/guests/csv";
import {
  buildPreview,
  cleanBlock,
  guessMapping,
  IMPORT_FIELDS,
  mapsPrivateFields,
  PRIVATE_IMPORT_FIELDS,
  rowsToCommit,
  toGuestPayload,
  validateGuest,
  validateMapping,
  type ColumnMapping,
  type ImportField,
} from "@/domain/guests/import";
import { PRIORITY_LABELS } from "@/domain/guests/priority";
import { columnSamples, type ImportRowView } from "@/domain/imports/review";
import type { RemovalEffects } from "@/domain/guests/removal";
import {
  ForbiddenError,
  hasCapability,
  requireCapability,
  requireWorkspace,
} from "@/server/auth/workspace-guard";
import { createUserClient } from "@/server/supabase/server";
import { friendlyGuestError } from "./errors";
import { sideName, type GuestSide } from "@/domain/guests/sides";
import { loadGuestPrivateDetails, loadGuestSides } from "./queries";
import { readRemovalPreview } from "./removal-read";
import { loadGuestEventsInput } from "./event-lists-read";
import type { GuestEventsInput } from "@/domain/guests/event-lists";

export type GuestActionState =
  | { status: "idle" }
  | { status: "ok"; message: string; id?: string }
  | {
      status: "error";
      message: string;
      fieldErrors: Record<string, string>;
      values: Record<string, string>;
    };

const uuid = z.uuid();
const version = z.coerce.number().int().min(0);
const idemKey = z.string().min(8).max(128);

function fail(
  message: string,
  fieldErrors: Record<string, string> = {},
  values: Record<string, string> = {},
): GuestActionState {
  return { status: "error", message, fieldErrors, values };
}

/** Whether the signed-in member may read and write dietary, access and private notes. */
async function canWritePrivate(workspaceId: string): Promise<boolean> {
  return hasCapability(await requireWorkspace(workspaceId), "guests.sensitive.read");
}

const PRIVATE_IMPORT_MESSAGE =
  "This file has dietary, access or private notes columns, which you don't have access to add. Set those columns to “Don't import”.";

async function authorize(workspaceId: string): Promise<GuestActionState | null> {
  try {
    await requireCapability(workspaceId, "guests.manage");
    return null;
  } catch (e) {
    if (e instanceof ForbiddenError) return fail(friendlyGuestError({ code: "42501" }));
    throw e;
  }
}

const refresh = (workspaceId: string) => revalidatePath(`/app/${workspaceId}`, "layout");

function readValues(form: FormData, fields: readonly string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const f of fields) {
    const v = form.get(f);
    out[f] = typeof v === "string" ? v : "";
  }
  return out;
}

const GUEST_FIELDS = [
  "fullName",
  "email",
  "phone",
  "household",
  "tags",
  "ageGroup",
  "side",
  "weddingParty",
  "dietary",
  "accessibility",
  "notes",
] as const;

/** Creates a guest, or updates one when `guestId` and `version` are present. */
/**
 * Edit guest's event changes (ADR-077 amendment), sent with the fields as one JSON value: events
 * to put the guest on, events to take them off without a link, and link removals with the place
 * and version the removal preview was read from. Absent or all empty: only the fields are saved.
 */
const guestEventChanges = z
  .object({
    add: z.array(uuid).max(12),
    remove: z.array(uuid).max(12),
    links: z
      .array(z.object({ event: uuid, member: uuid, version: z.number().int().min(1) }))
      .max(12),
  })
  .strict();

function readEventChanges(
  raw: FormDataEntryValue | null,
): z.infer<typeof guestEventChanges> | null | "invalid" {
  if (raw === null || raw === "") return null;
  try {
    const parsed = guestEventChanges.safeParse(JSON.parse(String(raw)));
    if (!parsed.success) return "invalid";
    const { add, remove, links } = parsed.data;
    return add.length + remove.length + links.length === 0 ? null : parsed.data;
  } catch {
    return "invalid";
  }
}

export async function saveGuest(_: GuestActionState, form: FormData): Promise<GuestActionState> {
  const values = readValues(form, GUEST_FIELDS);
  const ids = z
    .object({
      workspaceId: uuid,
      guestId: uuid.optional(),
      version: version.optional(),
      key: idemKey.optional(),
    })
    .safeParse({
      workspaceId: form.get("workspaceId"),
      guestId: form.get("guestId") || undefined,
      version: form.get("version") || undefined,
      key: form.get("idempotencyKey") || undefined,
    });
  if (!ids.success) return fail("Reload the page and try again.", {}, values);
  const { workspaceId, guestId } = ids.data;
  const denied = await authorize(workspaceId);
  if (denied) return denied;

  // The form has no priority field, so validateGuest leaves it unset and the payload omits it.
  const checked = validateGuest(values);
  const errors: Record<string, string> = checked.ok ? {} : { ...checked.errors };
  if (!checked.ok || Object.keys(errors).length > 0) {
    return fail("Please check the highlighted details.", errors, values);
  }
  // Side and wedding party (ADR-077) go only when the form has them, so a form without them
  // (Add guests) never clears them on an update.
  const side = values.side ?? "";
  if (side !== "" && !uuid.safeParse(side).success) errors.side = "Choose a side from the list.";
  if (Object.keys(errors).length > 0)
    return fail("Please check the highlighted details.", errors, values);
  const payload = {
    ...toGuestPayload(checked.guest),
    ...(form.has("side") && { side_id: side === "" ? null : side }),
    ...(form.has("side") && { wedding_party: values.weddingParty === "yes" }),
  };
  const supabase = await createUserClient();

  if (guestId) {
    if (ids.data.version === undefined) return fail("Reload the page and try again.", {}, values);
    const events = readEventChanges(form.get("eventChanges"));
    if (events === "invalid") return fail("Reload the page and try again.", {}, values);
    // With event changes, the fields and the events are saved together or not at all.
    const { error } = events
      ? await supabase.rpc("update_guest_and_events", {
          p_wedding: workspaceId,
          p_guest_id: guestId,
          p_expected_version: ids.data.version,
          p_guest: payload,
          p_add: events.add,
          p_remove: events.remove,
          p_remove_links: events.links,
        })
      : await supabase.rpc("update_guest", {
          p_wedding: workspaceId,
          p_guest_id: guestId,
          p_expected_version: ids.data.version,
          p_guest: payload,
        });
    if (error) {
      return fail(
        events && error.code === "55006"
          ? "Nothing was saved. One of these events changed: they now have a link to it, or they're on a multi-event link that has to be revoked first. Reload to see the latest."
          : friendlyGuestError(error),
        {},
        values,
      );
    }
    refresh(workspaceId);
    return { status: "ok", message: "Saved.", id: guestId };
  }
  const { data, error } = await supabase.rpc("create_guest", {
    p_wedding: workspaceId,
    p_guest: payload,
    ...(ids.data.key && { p_idempotency_key: ids.data.key }),
  });
  if (error) return fail(friendlyGuestError(error), {}, values);
  refresh(workspaceId);
  return { status: "ok", message: `Added ${checked.guest.fullName}.`, id: data };
}

export type GuestEditData =
  | {
      status: "ok";
      version: number;
      showPrivate: boolean;
      householdNames: string[];
      sides: GuestSide[];
      /** The guest's events, read now, for Edit guest's Events boxes (ADR-077 amendment). */
      events: GuestEventsInput;
      values: Record<
        | "fullName"
        | "email"
        | "phone"
        | "household"
        | "tags"
        | "ageGroup"
        | "side"
        | "weddingParty"
        | "dietary"
        | "accessibility"
        | "notes",
        string
      >;
    }
  | { status: "error"; message: string };

/**
 * Everything the Edit sheet needs for one guest, read when the sheet opens so the guest list does
 * not carry anyone's private details. The version is the current one, so a stale list cannot
 * overwrite a newer edit. Private notes are included only for callers allowed to read them.
 */
export async function loadGuestForEdit(
  workspaceId: string,
  guestId: string,
): Promise<GuestEditData> {
  const ids = z.object({ workspaceId: uuid, guestId: uuid }).safeParse({ workspaceId, guestId });
  if (!ids.success) return { status: "error", message: "Reload the page and try again." };
  const denied = await authorize(workspaceId);
  if (denied) return { status: "error", message: "You don't have access to edit guests." };
  const supabase = await createUserClient();
  const [guest, households] = await Promise.all([
    supabase
      .from("guests")
      .select(
        "household_id, full_name, email, phone, age_group, side_id, wedding_party, tags, archived_at, version",
      )
      .eq("wedding_id", workspaceId)
      .eq("id", guestId)
      .maybeSingle(),
    supabase
      .from("households")
      .select("id, name")
      .eq("wedding_id", workspaceId)
      .is("archived_at", null)
      .order("name")
      .limit(2500),
  ]);
  if (guest.error || households.error) {
    return { status: "error", message: "Could not load this guest. Try again." };
  }
  if (!guest.data || guest.data.archived_at !== null) {
    return { status: "error", message: "This guest is no longer on your list. Reload the page." };
  }
  const showPrivate = await canWritePrivate(workspaceId);
  const sides = await loadGuestSides(workspaceId);
  const details = showPrivate ? await loadGuestPrivateDetails(workspaceId, guestId) : null;
  let events: GuestEventsInput;
  try {
    events = await loadGuestEventsInput(workspaceId, guestId);
  } catch {
    return { status: "error", message: "Could not load this guest. Try again." };
  }
  const g = guest.data;
  return {
    status: "ok",
    version: g.version,
    showPrivate,
    householdNames: households.data.map((h) => h.name),
    sides,
    events,
    values: {
      fullName: g.full_name,
      email: g.email ?? "",
      phone: g.phone ?? "",
      household: households.data.find((h) => h.id === g.household_id)?.name ?? "",
      tags: g.tags.join(", "),
      ageGroup: g.age_group === "adult" || g.age_group === "child" ? g.age_group : "",
      side: g.side_id ?? "",
      weddingParty: g.wedding_party ? "yes" : "",
      dietary: details?.dietary ?? "",
      accessibility: details?.accessibility ?? "",
      notes: details?.notes ?? "",
    },
  };
}

export async function setGuestArchived(
  _: GuestActionState,
  form: FormData,
): Promise<GuestActionState> {
  const ids = z
    .object({ workspaceId: uuid, guestId: uuid, version, archived: z.enum(["true", "false"]) })
    .safeParse({
      workspaceId: form.get("workspaceId"),
      guestId: form.get("guestId"),
      version: form.get("version"),
      archived: form.get("archived"),
    });
  if (!ids.success) return fail("Reload the page and try again.");
  const denied = await authorize(ids.data.workspaceId);
  if (denied) return denied;
  const archived = ids.data.archived === "true";
  const supabase = await createUserClient();
  const { error } = await supabase.rpc("set_guest_archived", {
    p_wedding: ids.data.workspaceId,
    p_guest_id: ids.data.guestId,
    p_expected_version: ids.data.version,
    p_archived: archived,
  });
  if (error) return fail(friendlyGuestError(error));
  refresh(ids.data.workspaceId);
  return {
    status: "ok",
    message: archived ? "Archived. They no longer count in your guest list." : "Restored.",
  };
}

export type RemovalPreviewData =
  { status: "ok"; effects: RemovalEffects } | { status: "error"; message: string };

/**
 * What "Remove from [event]" (eventId) or "Remove from wedding" (no eventId) will change, read when
 * the confirmation opens (RD-05B). Read-only; the removal itself re-checks versions.
 */
export async function loadRemovalPreview(
  workspaceId: string,
  guestId: string,
  eventId: string | null,
): Promise<RemovalPreviewData> {
  const ids = z
    .object({ workspaceId: uuid, guestId: uuid, eventId: uuid.nullable() })
    .safeParse({ workspaceId, guestId, eventId });
  if (!ids.success) return { status: "error", message: "Reload the page and try again." };
  const denied = await authorize(workspaceId);
  if (denied) return { status: "error", message: "You don't have access to remove guests." };
  try {
    const effects = await readRemovalPreview(
      await createUserClient(),
      workspaceId,
      guestId,
      eventId,
    );
    if (!effects) {
      return {
        status: "error",
        message: eventId
          ? "This guest is no longer on this event's list. Reload the page."
          : "This guest is no longer on your list. Reload the page.",
      };
    }
    return { status: "ok", effects };
  } catch {
    return { status: "error", message: "Could not load what this changes." };
  }
}

export type HouseholdEditData = {
  id: string;
  version: number;
  name: string;
  address: string | null;
  notes: string | null;
};

export async function loadHouseholdForEdit(
  workspaceId: string,
  name: string,
): Promise<
  { status: "ok"; household: HouseholdEditData | null } | { status: "error"; message: string }
> {
  if (!uuid.safeParse(workspaceId).success || name.length > 120)
    return { status: "error", message: "Check the household name." };
  const denied = await authorize(workspaceId);
  if (denied) return { status: "error", message: "You don't have access to edit households." };
  const client = await createUserClient();
  const { data, error } = await client
    .from("households")
    .select("id, version, name, address, notes")
    .eq("wedding_id", workspaceId)
    .is("archived_at", null)
    .ilike("name", name.replace(/[\\%_]/g, "\\$&"))
    .maybeSingle();
  if (error) return { status: "error", message: "Could not load this household. Try again." };
  return { status: "ok", household: data };
}

export async function saveHousehold(
  _: GuestActionState,
  form: FormData,
): Promise<GuestActionState> {
  const values = readValues(form, ["name", "address", "notes"]);
  const ids = z
    .object({ workspaceId: uuid, householdId: uuid.optional(), version: version.optional() })
    .safeParse({
      workspaceId: form.get("workspaceId"),
      householdId: form.get("householdId") || undefined,
      version: form.get("version") || undefined,
    });
  if (!ids.success || (ids.data.householdId && ids.data.version === undefined))
    return fail("Reload the page and try again.", {}, values);
  const denied = await authorize(ids.data.workspaceId);
  if (denied) return denied;
  const name = (values.name ?? "").replace(/\s+/g, " ").trim();
  const address = cleanBlock(values.address ?? "");
  const notes = cleanBlock(values.notes ?? "");
  const errors: Record<string, string> = {};
  if (name === "") errors.name = "Add a household name.";
  else if (name.length > 120) errors.name = "Use 120 characters or fewer.";
  if (address.length > 300) errors.address = "Use 300 characters or fewer.";
  if (notes.length > 500) errors.notes = "Use 500 characters or fewer.";
  if (Object.keys(errors).length > 0) {
    return fail("Please check the highlighted details.", errors, values);
  }
  const supabase = await createUserClient();
  const { error } =
    ids.data.householdId && ids.data.version !== undefined
      ? await supabase.rpc("update_household", {
          p_wedding: ids.data.workspaceId,
          p_household_id: ids.data.householdId,
          p_expected_version: ids.data.version,
          p_name: name,
          p_address: address,
          p_notes: notes,
        })
      : await supabase.rpc("create_household", {
          p_wedding: ids.data.workspaceId,
          p_name: name,
          p_address: address,
          p_notes: notes,
        });
  if (error) {
    return error.code === "23505"
      ? fail(
          "Please check the highlighted details.",
          { name: "You already have a household with that name." },
          values,
        )
      : fail(friendlyGuestError(error), {}, values);
  }
  refresh(ids.data.workspaceId);
  return { status: "ok", message: "Saved." };
}

// ---------------------------------------------------------------- CSV import

/** One row in the review (ADR-079), with the household the import plan needs. */
export type PreviewRowView = ImportRowView<ImportField> & {
  household: string | null;
};
export type ImportPreviewResult =
  | {
      ok: true;
      headers: string[];
      rowCount: number;
      /** The first value in each column, so the column picker can show what it holds. */
      samples: string[];
      mapping: ColumnMapping;
      /** Set when the chosen columns can't be used yet; rows is then empty. */
      mappingError?: string;
      rows: PreviewRowView[];
      counts: { ready: number; duplicate: number; invalid: number };
      /** Active household names, so the review can say which households rows join or create. */
      existingHouseholds?: string[];
    }
  | { ok: false; error: string };

const mappingSchema = z.partialRecord(z.enum(IMPORT_FIELDS), z.number().int().min(0).max(39));
const importInput = z.object({
  workspaceId: uuid,
  csv: z.string().max(400_000),
  mapping: mappingSchema.optional(),
});

/**
 * Parses and validates server-side; nothing is stored. When no mapping is sent the headers are
 * used to suggest one. The client never supplies rows, only the raw text and column choices, so
 * the preview and the later commit cannot disagree.
 */
export async function previewGuestImport(input: {
  workspaceId: string;
  csv: string;
  mapping?: Partial<Record<ImportField, number>>;
}): Promise<ImportPreviewResult> {
  const parsed = importInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Reload the page and try again." };
  const denied = await authorize(parsed.data.workspaceId);
  if (denied) return { ok: false, error: friendlyGuestError({ code: "42501" }) };

  const csv = parseCsv(parsed.data.csv);
  if (!csv.ok) return { ok: false, error: csv.error };
  const mapping = parsed.data.mapping ?? guessMapping(csv.headers);
  const file = {
    headers: csv.headers,
    rowCount: csv.rows.length,
    samples: columnSamples(csv.headers, csv.rows),
  };
  if (mapsPrivateFields(mapping) && !(await canWritePrivate(parsed.data.workspaceId))) {
    const allowed = { ...mapping };
    for (const f of PRIVATE_IMPORT_FIELDS) delete allowed[f];
    return {
      ok: true,
      ...file,
      mapping: allowed,
      mappingError: PRIVATE_IMPORT_MESSAGE,
      rows: [],
      counts: { ready: 0, duplicate: 0, invalid: 0 },
    };
  }
  const mapped = validateMapping(mapping, csv.headers.length);
  if (!mapped.ok) {
    return {
      ok: true,
      ...file,
      mapping,
      mappingError: mapped.error,
      rows: [],
      counts: { ready: 0, duplicate: 0, invalid: 0 },
    };
  }
  const [existing, households, sides] = await Promise.all([
    loadExisting(parsed.data.workspaceId),
    loadHouseholdNames(parsed.data.workspaceId),
    loadGuestSides(parsed.data.workspaceId).catch(() => null),
  ]);
  if (!existing || !households || !sides) return { ok: false, error: friendlyGuestError({}) };
  const preview = buildPreview(csv.rows, mapping, existing, sides);
  return {
    ok: true,
    ...file,
    mapping,
    counts: preview.counts,
    existingHouseholds: households,
    rows: preview.rows.map((r) => {
      const g = r.guest;
      const side = sideName(g?.sideId, sides);
      return {
        line: r.line,
        status: r.status,
        name: g?.fullName ?? r.label,
        summary: g
          ? [
              g.household && `Household: ${g.household}`,
              g.ageGroup && (g.ageGroup === "child" ? "Child" : "Adult"),
              g.priority && `Priority: ${PRIORITY_LABELS[g.priority]}`,
              side && `Side: ${side}`,
              g.email,
              (g.dietary || g.accessibility || g.notes) && "Has private details",
            ]
              .filter(Boolean)
              .join(" · ")
          : "",
        household: g?.household ?? null,
        errors: r.errors,
        warnings: r.warnings,
        duplicateOf: r.duplicateOf,
      };
    }),
  };
}
async function loadExisting(workspaceId: string) {
  const supabase = await createUserClient();
  const { data, error } = await supabase
    .from("guests")
    .select("full_name, email")
    .eq("wedding_id", workspaceId)
    .is("archived_at", null)
    .limit(2500);
  if (error) return null;
  return data.map((g) => ({ fullName: g.full_name, email: g.email }));
}

async function loadHouseholdNames(workspaceId: string) {
  const supabase = await createUserClient();
  const { data, error } = await supabase
    .from("households")
    .select("name")
    .eq("wedding_id", workspaceId)
    .is("archived_at", null)
    .limit(2500);
  return error ? null : data.map((h) => h.name);
}

export type ImportCommitResult =
  | { ok: true; imported: number; skipped: { duplicates: number; invalid: number } }
  | { ok: false; error: string };

/**
 * Re-parses and re-validates the same text and mapping, then commits the ready rows (plus
 * possible duplicates only if the user chose to include them) in one atomic, idempotent RPC.
 */
export async function commitGuestImport(input: {
  workspaceId: string;
  csv: string;
  mapping: Partial<Record<ImportField, number>>;
  includeDuplicates: boolean;
  acknowledged: boolean;
  idempotencyKey: string;
}): Promise<ImportCommitResult> {
  const parsed = importInput
    .extend({
      mapping: mappingSchema,
      includeDuplicates: z.boolean(),
      acknowledged: z.boolean(),
      idempotencyKey: idemKey,
    })
    .safeParse(input);
  if (!parsed.success) return { ok: false, error: "Reload the page and try again." };
  const { workspaceId, includeDuplicates } = parsed.data;
  const denied = await authorize(workspaceId);
  if (denied) return { ok: false, error: friendlyGuestError({ code: "42501" }) };
  if (!parsed.data.acknowledged) {
    return { ok: false, error: "Please confirm the note about guest details before importing." };
  }
  const csv = parseCsv(parsed.data.csv);
  if (!csv.ok) return { ok: false, error: csv.error };
  if (mapsPrivateFields(parsed.data.mapping) && !(await canWritePrivate(workspaceId))) {
    return { ok: false, error: PRIVATE_IMPORT_MESSAGE };
  }
  const mapped = validateMapping(parsed.data.mapping, csv.headers.length);
  if (!mapped.ok) return { ok: false, error: mapped.error };
  const [existing, sides] = await Promise.all([
    loadExisting(workspaceId),
    loadGuestSides(workspaceId).catch(() => null),
  ]);
  if (!existing || !sides) return { ok: false, error: friendlyGuestError({}) };
  const preview = buildPreview(csv.rows, parsed.data.mapping, existing, sides);
  const toStore = rowsToCommit(preview, includeDuplicates);
  if (toStore.length === 0) return { ok: false, error: "There are no rows to import." };

  const supabase = await createUserClient();
  const { error } = await supabase.rpc("commit_guest_import", {
    p_wedding: workspaceId,
    p_rows: toStore.map((g) => toGuestPayload(g)),
    p_idempotency_key: parsed.data.idempotencyKey,
  });
  if (error) return { ok: false, error: friendlyGuestError(error) };
  refresh(workspaceId);
  return {
    ok: true,
    imported: toStore.length,
    skipped: {
      duplicates: includeDuplicates ? 0 : preview.counts.duplicate,
      invalid: preview.counts.invalid,
    },
  };
}
