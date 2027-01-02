"use client";

import { Check, Copy } from "lucide-react";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { TextField } from "@/components/ui/text-field";
import { TrayFooter, useTrayActionState } from "@/components/ui/tray";
import {
  noneLabel,
  questionLabel,
  type AnswerKey,
  type SavedAnswer,
} from "@/domain/candidates/still-to-ask";
import { saveCandidateAnswers, type AnswersActionState } from "@/server/candidates/answer-actions";

/**
 * Copies the open questions as a numbered list for the couple's own reply. Nothing is sent. When the
 * browser refuses the clipboard, the text is shown selected so it can be copied by hand.
 */
export function CopyQuestionsButton({
  text,
  count,
  beside,
}: {
  text: string;
  count: number;
  /** Another action kept on the same row, above the copy status. */
  beside?: ReactNode;
}) {
  // The result is kept with the text it was for, so a changed list starts again from idle.
  const [result, setResult] = useState<{ for: string; state: "copied" | "refused" } | null>(null);
  const state = result?.for === text ? result.state : "idle";
  const area = useRef<HTMLTextAreaElement>(null);
  const areaId = useId();

  useEffect(() => {
    if (state === "refused") {
      area.current?.focus();
      area.current?.select();
    }
  }, [state]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setResult({ for: text, state: "copied" });
    } catch {
      setResult({ for: text, state: "refused" });
    }
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-start gap-3">
        <Button type="button" variant="outline" size="sm" onClick={copy} disabled={count === 0}>
          {state === "copied" ? (
            <Check aria-hidden className="size-4" />
          ) : (
            <Copy aria-hidden className="size-4" />
          )}
          Copy the questions
        </Button>
        {beside}
      </div>
      <p role="status" className="text-body-sm text-ink-muted">
        {state === "copied"
          ? `Copied ${count} ${count === 1 ? "question" : "questions"}. Paste them into your reply; nothing is sent from here.`
          : ""}
      </p>
      {state === "refused" && (
        <div className="space-y-1.5">
          <label htmlFor={areaId} className="block text-body-sm">
            Your browser didn’t allow copying. Select this text and copy it yourself.
          </label>
          <textarea
            id={areaId}
            ref={area}
            readOnly
            value={text}
            rows={Math.min(count + 1, 10)}
            className="w-full rounded-control border border-border-control bg-surface p-3 text-body-md text-ink"
          />
        </div>
      )}
    </div>
  );
}

/** One answer row: words, or "Not charged" (which clears and locks the words so both can't be sent). */
function AnswerRow({
  question,
  ask,
  saved,
  error,
}: {
  question: AnswerKey;
  ask: string;
  saved: SavedAnswer | undefined;
  error: string | undefined;
}) {
  const none = noneLabel(question);
  const [notCharged, setNotCharged] = useState(saved?.status === "not_charged");
  const [text, setText] = useState(saved?.status === "answered" ? (saved.answer ?? "") : "");
  const boxId = useId();
  return (
    <div className="space-y-2">
      <input type="hidden" name={`version-${question}`} value={saved?.version ?? 0} />
      <TextField
        label={questionLabel(question)}
        name={`answer-${question}`}
        value={notCharged ? "" : text}
        disabled={notCharged}
        maxLength={300}
        autoComplete="off"
        hint={ask}
        error={error}
        onChange={(e) => setText(e.target.value)}
      />
      {none && (
        <label htmlFor={boxId} className="flex min-h-11 items-center gap-3 text-body-md">
          <input
            id={boxId}
            type="checkbox"
            name={`none-${question}`}
            checked={notCharged}
            onChange={(e) => setNotCharged(e.target.checked)}
            className="size-5 shrink-0 accent-action-secondary"
          />
          <span>{none}</span>
        </label>
      )}
    </div>
  );
}

/** The Answer tray: what the venue or vendor told the couple, for each question its kind asks. */
export function AnswersForm({
  workspaceId,
  candidateId,
  questions,
  saved,
}: {
  workspaceId: string;
  candidateId: string;
  questions: readonly { key: AnswerKey; ask: string }[];
  saved: readonly SavedAnswer[];
}) {
  const [state, action, pending] = useTrayActionState<AnswersActionState>(saveCandidateAnswers, {
    status: "idle",
  });
  const errors = state.status === "error" ? state.fieldErrors : {};
  return (
    <form action={action} noValidate className="space-y-5" data-testid="answers-form">
      <input type="hidden" name="workspaceId" value={workspaceId} />
      <input type="hidden" name="candidateId" value={candidateId} />
      <p className="text-body-md text-ink-muted">
        Write down what they told you. Leave a question blank while you don’t know yet; it stays on
        the list.
      </p>
      {questions.map((q) => (
        <AnswerRow
          key={q.key}
          question={q.key}
          ask={q.ask}
          saved={saved.find((a) => a.question === q.key)}
          error={errors[q.key]}
        />
      ))}
      {state.status === "error" && (
        <p role="alert" className="text-body-md text-danger">
          {state.message}
        </p>
      )}
      <TrayFooter>
        <Button type="submit" disabled={pending}>
          {pending ? "Saving…" : "Save answers"}
        </Button>
      </TrayFooter>
    </form>
  );
}
