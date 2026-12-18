"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { expandDateRange, MAX_AVAILABLE_DATES } from "@/domain/candidates/available-dates";
import { AVAILABILITY_OPTIONS } from "@/domain/candidates/input";
import { isDateOnly } from "@/domain/dates/date-only";
import { ForbiddenError, requireCapability } from "@/server/auth/workspace-guard";
import { createUserClient } from "@/server/supabase/server";
import { friendlyCandidateError } from "./errors";

export type AvailabilityActionState =
  | { status: "idle" }
  | { status: "ok"; message: string }
  | {
      status: "error";
      message: string;
      fieldErrors: { from?: string; to?: string };
      values: { from: string; to: string };
    };

const uuid = z.uuid();
const version = z.coerce.number().int().min(1);

const noValues = { from: "", to: "" };

function fail(
  message: string,
  fieldErrors: { from?: string; to?: string } = {},
  values: { from: string; to: string } = noValues,
): AvailabilityActionState {
  return { status: "error", message, fieldErrors, values };
}

async function authorize(workspaceId: string): Promise<boolean> {
  try {
    await requireCapability(workspaceId, "vendors.manage");
    return true;
  } catch (error) {
    if (error instanceof ForbiddenError) return false;
    throw error;
  }
}

function refresh(workspaceId: string) {
  revalidatePath(`/app/${workspaceId}`, "layout");
}

function formText(form: FormData, name: string): string {
  const v = form.get(name);
  return typeof v === "string" ? v : "";
}

const DENIED = friendlyCandidateError({ code: "42501" });

/** The status alone, from the Planning card. A blank choice goes back to "not checked yet". */
export async function setCandidateAvailability(
  _: AvailabilityActionState,
  form: FormData,
): Promise<AvailabilityActionState> {
  const chosen = formText(form, "availability");
  const parsed = z
    .object({
      workspaceId: uuid,
      candidateId: uuid,
      version,
      availability: z.enum(["", ...AVAILABILITY_OPTIONS.map((o) => o.value)]),
    })
    .safeParse({
      workspaceId: form.get("workspaceId"),
      candidateId: form.get("candidateId"),
      version: form.get("version"),
      availability: chosen,
    });
  if (!parsed.success) return fail("Reload the page and try again.");
  if (!(await authorize(parsed.data.workspaceId))) return fail(DENIED);

  const supabase = await createUserClient();
  const { error } = await supabase.rpc("set_candidate_availability", {
    p_wedding: parsed.data.workspaceId,
    p_candidate: parsed.data.candidateId,
    p_expected_version: parsed.data.version,
    ...(parsed.data.availability !== "" && { p_availability: parsed.data.availability }),
  });
  if (error) return fail(friendlyCandidateError(error));
  refresh(parsed.data.workspaceId);
  return { status: "ok", message: "Availability updated." };
}

/**
 * Adds one date, or every date from the first to the last. A range is stored as the individual
 * dates it covers, so each can be removed on its own.
 */
export async function addAvailableDates(
  _: AvailabilityActionState,
  form: FormData,
): Promise<AvailabilityActionState> {
  const values = { from: formText(form, "from"), to: formText(form, "to") };
  const ids = z.object({ workspaceId: uuid, candidateId: uuid }).safeParse({
    workspaceId: form.get("workspaceId"),
    candidateId: form.get("candidateId"),
  });
  if (!ids.success) return fail("Reload the page and try again.", {}, values);
  if (!(await authorize(ids.data.workspaceId))) return fail(DENIED, {}, values);

  const range = expandDateRange(values.from, values.to);
  if (!range.ok)
    return fail("Please check the highlighted dates.", { [range.field]: range.error }, values);

  const supabase = await createUserClient();
  const { data: added, error } = await supabase.rpc("add_candidate_available_dates", {
    p_wedding: ids.data.workspaceId,
    p_candidate: ids.data.candidateId,
    p_dates: range.dates,
  });
  if (error) {
    if (error.code === "54000")
      return fail(
        `A venue or vendor can hold up to ${MAX_AVAILABLE_DATES.toLocaleString("en-US")} available dates. Remove some first.`,
        {},
        values,
      );
    return fail(friendlyCandidateError(error), {}, values);
  }
  refresh(ids.data.workspaceId);
  const count = added ?? 0;
  return {
    status: "ok",
    message:
      count === 0
        ? range.dates.length === 1
          ? "That date was already saved."
          : "Those dates were already saved."
        : count === range.dates.length
          ? `Added ${count} ${count === 1 ? "date" : "dates"}.`
          : `Added ${count} new ${count === 1 ? "date" : "dates"}. The rest were already saved.`,
  };
}

export async function removeAvailableDate(
  _: AvailabilityActionState,
  form: FormData,
): Promise<AvailabilityActionState> {
  const date = formText(form, "date");
  const ids = z.object({ workspaceId: uuid, candidateId: uuid }).safeParse({
    workspaceId: form.get("workspaceId"),
    candidateId: form.get("candidateId"),
  });
  if (!ids.success || !isDateOnly(date)) return fail("Reload the page and try again.");
  if (!(await authorize(ids.data.workspaceId))) return fail(DENIED);

  const supabase = await createUserClient();
  const { error } = await supabase.rpc("remove_candidate_available_dates", {
    p_wedding: ids.data.workspaceId,
    p_candidate: ids.data.candidateId,
    p_dates: [date],
  });
  if (error) return fail(friendlyCandidateError(error));
  refresh(ids.data.workspaceId);
  return { status: "ok", message: "Date removed." };
}
