"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { checkSideName, SIDE_MAX } from "@/domain/guests/sides";
import { ForbiddenError, requireCapability } from "@/server/auth/workspace-guard";
import { createUserClient } from "@/server/supabase/server";
import { loadGuestSides } from "./queries";

/**
 * Sides on Wedding details (ADR-077, GC-8). Owners and partners add, rename and remove them; the
 * database checks the same (`add_guest_side`, `rename_guest_side`, `remove_guest_side`).
 */
export type SideActionState =
  | { status: "idle" }
  | { status: "ok"; message: string }
  | { status: "error"; message: string; fieldErrors?: Record<string, string> };

const RELOAD = "Reload the page and try again.";
const STALE =
  "This side changed since you opened the page. Nothing was saved. Reload and try again.";
const DENIED = "Only the couple can change sides.";

async function denied(workspaceId: string): Promise<string | null> {
  try {
    await requireCapability(workspaceId, "settings.edit");
    return null;
  } catch (error) {
    if (error instanceof ForbiddenError) return DENIED;
    throw error;
  }
}

function sideError(error: { code?: string }): SideActionState {
  switch (error.code) {
    case "42501":
      return { status: "error", message: DENIED };
    case "55000":
      return { status: "error", message: STALE };
    case "54000":
      return { status: "error", message: `You can have up to ${SIDE_MAX} sides.` };
    case "23505":
      return {
        status: "error",
        message: "Please check the highlighted details.",
        fieldErrors: { name: "You already have a side with that name." },
      };
    default:
      return { status: "error", message: "We couldn't save this side. Try again." };
  }
}

const refresh = (workspaceId: string) => revalidatePath(`/app/${workspaceId}`, "layout");

/** Adds a side, or renames one when `sideId` and `version` are present. */
export async function saveGuestSide(_: SideActionState, form: FormData): Promise<SideActionState> {
  const ids = z
    .object({
      workspaceId: z.uuid(),
      sideId: z.uuid().optional(),
      version: z.coerce.number().int().min(1).optional(),
    })
    .safeParse({
      workspaceId: form.get("workspaceId"),
      sideId: form.get("sideId") || undefined,
      version: form.get("version") || undefined,
    });
  if (!ids.success) return { status: "error", message: RELOAD };
  const { workspaceId, sideId, version } = ids.data;
  const refusal = await denied(workspaceId);
  if (refusal) return { status: "error", message: refusal };

  const sides = await loadGuestSides(workspaceId);
  if (!sideId && sides.length >= SIDE_MAX)
    return { status: "error", message: `You can have up to ${SIDE_MAX} sides.` };
  const checked = checkSideName(String(form.get("name") ?? ""), sides, sideId ?? null);
  if (!checked.ok)
    return {
      status: "error",
      message: "Please check the highlighted details.",
      fieldErrors: { name: checked.error },
    };

  const supabase = await createUserClient();
  if (sideId) {
    if (version === undefined) return { status: "error", message: RELOAD };
    const { error } = await supabase.rpc("rename_guest_side", {
      p_wedding: workspaceId,
      p_side: sideId,
      p_name: checked.name,
      p_version: version,
    });
    if (error) return sideError(error);
    refresh(workspaceId);
    return { status: "ok", message: `Renamed to ${checked.name}.` };
  }
  const { error } = await supabase.rpc("add_guest_side", {
    p_wedding: workspaceId,
    p_name: checked.name,
  });
  if (error) return sideError(error);
  refresh(workspaceId);
  return { status: "ok", message: `Added ${checked.name}.` };
}

export type SideRemovalPreview =
  { status: "ok"; guests: number } | { status: "error"; message: string };

/** Read-only: how many guests on the list have this side now. */
export async function previewSideRemoval(
  workspaceId: string,
  sideId: string,
): Promise<SideRemovalPreview> {
  const ids = z.object({ workspaceId: z.uuid(), sideId: z.uuid() }).safeParse({
    workspaceId,
    sideId,
  });
  if (!ids.success) return { status: "error", message: RELOAD };
  const refusal = await denied(ids.data.workspaceId);
  if (refusal) return { status: "error", message: refusal };
  const supabase = await createUserClient();
  const { count, error } = await supabase
    .from("guests")
    .select("id", { count: "exact", head: true })
    .eq("wedding_id", ids.data.workspaceId)
    .eq("side_id", ids.data.sideId)
    .is("archived_at", null);
  if (error || count === null) return { status: "error", message: "Could not check this side." };
  return { status: "ok", guests: count };
}

/**
 * Removes a side and clears it from its guests. `guests` is the count the person was shown; the
 * database refuses when it no longer matches, so nobody clears more guests than they agreed to.
 */
export async function removeGuestSide(
  _: SideActionState,
  form: FormData,
): Promise<SideActionState> {
  const parsed = z
    .object({
      workspaceId: z.uuid(),
      sideId: z.uuid(),
      version: z.coerce.number().int().min(1),
      guests: z.coerce.number().int().min(0),
      name: z.string().max(200),
    })
    .safeParse({
      workspaceId: form.get("workspaceId"),
      sideId: form.get("sideId"),
      version: form.get("version"),
      guests: form.get("guests"),
      name: form.get("name") ?? "",
    });
  if (!parsed.success) return { status: "error", message: RELOAD };
  const { workspaceId, sideId, version, guests, name } = parsed.data;
  const refusal = await denied(workspaceId);
  if (refusal) return { status: "error", message: refusal };
  const supabase = await createUserClient();
  const { data, error } = await supabase.rpc("remove_guest_side", {
    p_wedding: workspaceId,
    p_side: sideId,
    p_version: version,
    p_expected_guests: guests,
  });
  if (error) return sideError(error);
  refresh(workspaceId);
  const n = typeof data === "number" ? data : guests;
  return {
    status: "ok",
    message:
      n === 0
        ? `Removed ${name}.`
        : `Removed ${name} and cleared it from ${n} ${n === 1 ? "guest" : "guests"}.`,
  };
}
