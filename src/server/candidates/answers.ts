import "server-only";
import { isAnswerKey, type SavedAnswer } from "@/domain/candidates/still-to-ask";
import { createUserClient } from "@/server/supabase/server";

/** The couple's Still to ask answers for one record (INTAKE-4). Member-readable, like quotes. */
export async function loadCandidateAnswers(
  workspaceId: string,
  candidateId: string,
): Promise<SavedAnswer[]> {
  const supabase = await createUserClient();
  const { data, error } = await supabase
    .from("candidate_answers")
    .select("question, status, answer, version")
    .eq("wedding_id", workspaceId)
    .eq("candidate_id", candidateId)
    .limit(20);
  if (error) throw new Error("Could not load the answers");
  return data.flatMap((a) =>
    isAnswerKey(a.question) && (a.status === "answered" || a.status === "not_charged")
      ? [{ question: a.question, status: a.status, answer: a.answer, version: a.version }]
      : [],
  );
}
