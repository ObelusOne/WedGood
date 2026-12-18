"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { isDateOnly } from "@/domain/dates/date-only";
import { ForbiddenError, hasCapability, requireCapability } from "@/server/auth/workspace-guard";
import { friendlyProposalError } from "@/server/proposals/errors";
import { createUserClient } from "@/server/supabase/server";

/**
 * Choosing a venue or vendor, and courtesy holds (VEN-1, ADR-049). Chosen is never a commitment:
 * nothing here touches the budget, and booking stays its own reviewed flow. Nothing is sent to
 * anyone; the optional to-do is a reminder for the couple.
 */

export type ChoiceActionState =
  { status: "idle" } | { status: "ok"; message: string } | { status: "error"; message: string };

const uuid = z.uuid();
const version = z.coerce.number().int().min(1);

const fail = (message: string): ChoiceActionState => ({ status: "error", message });

async function authorize(workspaceId: string) {
  try {
    return await requireCapability(workspaceId, "vendors.manage");
  } catch (e) {
    if (e instanceof ForbiddenError) return null;
    throw e;
  }
}

function friendlyChoiceError(error: { code?: string; message?: string }): string {
  if (error.code === "23P01")
    return "Another venue is already chosen for that event. Tick “Replace it” to choose this one instead.";
  if (error.code === "22023" && error.message === "choose an event")
    return "Choose the event or events this venue is for.";
  if (error.code === "22023" && error.message === "stage not available")
    return "This one is booked or cancelled, so it can't be chosen or held here.";
  if (error.code === "42501") return "You don't have permission to change this. Ask the owner.";
  // The per-event key can only clash if two choices land at once; the page is out of date then.
  if (error.code === "23505") return friendlyProposalError({ code: "55000" });
  return friendlyProposalError(error);
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export async function chooseCandidate(
  _: ChoiceActionState,
  form: FormData,
): Promise<ChoiceActionState> {
  const parsed = z
    .object({
      workspaceId: uuid,
      candidateId: uuid,
      version,
      events: z.array(uuid).max(50),
      pass: z.array(uuid).max(500),
      replace: z.boolean(),
      addTask: z.boolean(),
    })
    .safeParse({
      workspaceId: form.get("workspaceId"),
      candidateId: form.get("candidateId"),
      version: form.get("version"),
      events: form.getAll("events"),
      pass: form.getAll("pass"),
      replace: form.get("replace") === "yes",
      addTask: form.get("addTask") === "yes",
    });
  if (!parsed.success) return fail("Reload the page and try again.");
  const v = parsed.data;
  const access = await authorize(v.workspaceId);
  if (!access) return fail(friendlyChoiceError({ code: "42501" }));
  if (v.addTask && !hasCapability(access, "plan.edit"))
    return fail("You can't add to-dos in this wedding. Untick “Add a to-do” and try again.");

  const supabase = await createUserClient();
  const { data, error } = await supabase.rpc("choose_candidate", {
    p_wedding: v.workspaceId,
    p_candidate: v.candidateId,
    p_expected_version: v.version,
    p_events: v.events,
    p_replace: v.replace,
    p_pass: v.pass,
    p_add_task: v.addTask,
  });
  if (error) return fail(friendlyChoiceError(error));
  const result = z
    .object({ passed: z.number(), replaced: z.number(), task: z.uuid().nullable() })
    .safeParse(data);

  revalidatePath(`/app/${v.workspaceId}`, "layout");
  const parts = ["Marked as chosen. Nothing is booked yet."];
  if (result.success) {
    const r = result.data;
    if (r.replaced > 0)
      parts.push(`${plural(r.replaced, "venue", "venues")} moved back to Considering.`);
    if (r.passed > 0) parts.push(`${plural(r.passed, "other", "others")} marked as passed.`);
    if (r.task) parts.push("To-do added.");
  }
  return { status: "ok", message: parts.join(" ") };
}

export async function setCandidateHold(
  _: ChoiceActionState,
  form: FormData,
): Promise<ChoiceActionState> {
  const parsed = z
    .object({
      workspaceId: uuid,
      candidateId: uuid,
      version,
      heldUntil: z.union([z.literal(""), z.string().refine(isDateOnly)]),
      clear: z.boolean(),
    })
    .safeParse({
      workspaceId: form.get("workspaceId"),
      candidateId: form.get("candidateId"),
      version: form.get("version"),
      heldUntil: form.get("heldUntil") ?? "",
      clear: form.get("clear") === "yes",
    });
  if (!parsed.success) return fail("Enter the date as a full date, or leave it empty.");
  const v = parsed.data;
  if (!(await authorize(v.workspaceId))) return fail(friendlyChoiceError({ code: "42501" }));

  const heldUntil = v.clear || v.heldUntil === "" ? null : v.heldUntil;
  const supabase = await createUserClient();
  const { error } = await supabase.rpc("set_candidate_hold", {
    p_wedding: v.workspaceId,
    p_candidate: v.candidateId,
    p_expected_version: v.version,
    // Left out, the date defaults to null, which clears the hold.
    ...(heldUntil !== null && { p_held_until: heldUntil }),
  });
  if (error) return fail(friendlyChoiceError(error));
  revalidatePath(`/app/${v.workspaceId}`, "layout");
  return { status: "ok", message: heldUntil ? "Hold date saved." : "Hold cleared." };
}
