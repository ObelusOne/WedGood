"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import {
  ANSWER_KEYS,
  answerKeysFor,
  parseAnswer,
  type AnswerChange,
  type AnswerKey,
} from "@/domain/candidates/still-to-ask";
import { ForbiddenError, requireCapability } from "@/server/auth/workspace-guard";
import { friendlyProposalError } from "@/server/proposals/errors";
import { createUserClient } from "@/server/supabase/server";

/**
 * Still to ask answers (INTAKE-4, ADR-082): the couple writes down what a venue or vendor told them,
 * or that something is not charged. Saved for one record in one call, each answer checked against
 * the version the page showed. Nothing is sent to anyone.
 */

export type AnswersActionState =
  | { status: "idle" }
  | { status: "ok"; message: string }
  | { status: "error"; message: string; fieldErrors: Partial<Record<AnswerKey, string>> };

const ids = z.object({ workspaceId: z.uuid(), candidateId: z.uuid() });
const version = z.coerce.number().int().min(0).max(1_000_000_000);

const str = (form: FormData, name: string) => {
  const v = form.get(name);
  return typeof v === "string" ? v : "";
};

export async function saveCandidateAnswers(
  _: AnswersActionState,
  form: FormData,
): Promise<AnswersActionState> {
  const parsedIds = ids.safeParse({
    workspaceId: str(form, "workspaceId"),
    candidateId: str(form, "candidateId"),
  });
  if (!parsedIds.success)
    return {
      status: "error",
      message: "Something went wrong. Reload and try again.",
      fieldErrors: {},
    };
  const { workspaceId, candidateId } = parsedIds.data;
  try {
    await requireCapability(workspaceId, "vendors.manage");
  } catch (e) {
    if (e instanceof ForbiddenError)
      return {
        status: "error",
        message: "Only members who manage vendors can save answers.",
        fieldErrors: {},
      };
    throw e;
  }

  const supabase = await createUserClient();
  const { data: candidate, error: loadError } = await supabase
    .from("candidates")
    .select("category, archived_at")
    .eq("wedding_id", workspaceId)
    .eq("id", candidateId)
    .maybeSingle();
  if (loadError) throw new Error("Could not load this record");
  if (!candidate || candidate.archived_at !== null)
    return { status: "error", message: "This record is no longer available.", fieldErrors: {} };

  // Only the questions this kind asks, and only those the form showed (it sends their version).
  const allowed = new Set<AnswerKey>(answerKeysFor(candidate.category));
  const fieldErrors: Partial<Record<AnswerKey, string>> = {};
  const entries: (AnswerChange & { version: number })[] = [];
  for (const key of ANSWER_KEYS) {
    const rawVersion = form.get(`version-${key}`);
    if (rawVersion === null) continue;
    const v = version.safeParse(rawVersion);
    if (!allowed.has(key) || !v.success)
      return {
        status: "error",
        message: "Something went wrong. Reload and try again.",
        fieldErrors: {},
      };
    const parsed = parseAnswer({
      question: key,
      answer: str(form, `answer-${key}`),
      notCharged: form.get(`none-${key}`) === "on",
    });
    if (!parsed.ok) {
      fieldErrors[key] = parsed.error;
      continue;
    }
    entries.push({ ...parsed.value, version: v.data });
  }
  if (Object.keys(fieldErrors).length > 0)
    return { status: "error", message: "Please check the highlighted answers.", fieldErrors };
  if (entries.length === 0)
    return { status: "error", message: "There's nothing to save here.", fieldErrors: {} };

  const { data, error } = await supabase.rpc("save_candidate_answers", {
    p_wedding: workspaceId,
    p_candidate: candidateId,
    p_answers: entries,
  });
  if (error) {
    const message =
      error.code === "55000"
        ? "Someone changed these answers while you were looking. Close this, reload to see theirs, then try again."
        : error.code === "42501"
          ? "You don't have permission to change this. Ask the workspace owner."
          : friendlyProposalError(error);
    return { status: "error", message, fieldErrors: {} };
  }
  revalidatePath(`/app/${workspaceId}`, "layout");
  const changed = z.object({ changed: z.number() }).safeParse(data);
  return {
    status: "ok",
    message: changed.success && changed.data.changed === 0 ? "Nothing changed." : "Answers saved.",
  };
}
