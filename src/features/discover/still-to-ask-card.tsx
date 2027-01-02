import { Card } from "@/components/ui/card";
import { TrayButton } from "@/components/ui/tray";
import {
  isAnswerKey,
  openQuestions,
  questionsText,
  type AnswerKey,
  type AskRow,
  type SavedAnswer,
} from "@/domain/candidates/still-to-ask";
import { AnswersForm, CopyQuestionsButton } from "./still-to-ask-controls";

const BY: Record<NonNullable<AskRow["closed"]>["by"], string> = {
  answer: "Their answer",
  none: "Their answer",
  record: "Saved on the record",
  quote: "From a quote",
};

/**
 * Still to ask on a record's Overview (INTAKE-4): what a comparison still needs from this venue or
 * vendor, to copy into a reply, and what is already settled and how. Answers are the couple's own
 * notes of what they were told; nothing is sent.
 */
export function StillToAskCard({
  workspaceId,
  candidateId,
  name,
  rows,
  answers,
  canManage,
}: {
  workspaceId: string;
  candidateId: string;
  name: string;
  rows: readonly AskRow[];
  answers: readonly SavedAnswer[];
  canManage: boolean;
}) {
  const open = openQuestions(rows);
  const closed = rows.filter((r) => r.closed !== null);
  const answerable = rows
    .filter((r): r is AskRow & { key: AnswerKey } => isAnswerKey(r.key))
    .map((r) => ({ key: r.key, ask: r.ask }));
  const answer =
    canManage && answerable.length > 0 ? (
      <TrayButton
        label="Add their answers"
        variant="outline"
        size="sm"
        title={`What ${name} told you`}
        confirmDiscard
      >
        <AnswersForm
          workspaceId={workspaceId}
          candidateId={candidateId}
          questions={answerable}
          saved={answers}
        />
      </TrayButton>
    ) : null;
  return (
    <Card
      as="section"
      aria-labelledby="still-to-ask-heading"
      className="min-w-0 space-y-3"
      data-testid="still-to-ask"
    >
      <h2 id="still-to-ask-heading" className="text-title">
        Still to ask
      </h2>
      {open.length > 0 ? (
        <>
          <p className="text-body-md text-ink-muted">What a comparison still needs from {name}.</p>
          <ol className="list-decimal space-y-1 pl-5 text-body-md" data-testid="still-to-ask-open">
            {open.map((r) => (
              <li key={r.key}>{r.ask}</li>
            ))}
          </ol>
        </>
      ) : (
        <p className="text-body-md">Nothing left to ask for a comparison.</p>
      )}
      {open.length > 0 ? (
        <CopyQuestionsButton text={questionsText(rows)} count={open.length} beside={answer} />
      ) : (
        answer
      )}
      {closed.length > 0 && (
        <div className="space-y-1 border-t border-border-hairline pt-3">
          <h3 className="text-label-lg font-semibold text-ink-muted">Already known</h3>
          <dl className="space-y-1.5 text-body-md" data-testid="still-to-ask-known">
            {closed.map((r) => (
              <div key={r.key}>
                <dt className="inline font-semibold">{r.label}: </dt>
                <dd className="inline">
                  {r.closed!.text}
                  <span className="block text-body-sm text-ink-muted">{BY[r.closed!.by]}</span>
                </dd>
              </div>
            ))}
          </dl>
        </div>
      )}
    </Card>
  );
}
