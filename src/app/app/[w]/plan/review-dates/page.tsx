import type { Metadata } from "next";
import Link from "next/link";
import { Card, CardTitle } from "@/components/ui/card";
import { previewReschedule } from "@/domain/tasks/schedule";
import { shortDate } from "@/features/plan/format";
import { toScheduled } from "@/features/plan/mappers";
import { ApplyRescheduleForm } from "@/features/plan/plan-actions";
import { loadTasks } from "@/server/plan/queries";
import { hasCapability, requireWorkspace } from "@/server/auth/workspace-guard";
import { loadWeddingSettings } from "@/server/workspace/queries";

export const metadata: Metadata = { title: "Review checklist dates" };

const link = "font-semibold text-action-emphasis underline underline-offset-4";

/**
 * Review before any date moves (ADR-017, RD-03C): the flexible tasks that would follow the wedding
 * date, each from and to, and separately the deadlines a person chose, which stay as they are.
 * One confirmation applies exactly what is listed; a stale review is refused and shown again.
 */
export default async function ReviewDatesPage({ params }: { params: Promise<{ w: string }> }) {
  const access = await requireWorkspace((await params).w);
  const base = `/app/${access.wedding.id}`;
  const canEdit = hasCapability(access, "plan.edit");
  const [settings, tasks] = await Promise.all([
    loadWeddingSettings(access.wedding.id),
    loadTasks(access.wedding.id),
  ]);
  const { moves, unchanged, kept } = previewReschedule(settings.date, tasks.map(toScheduled));

  return (
    <div className="max-w-3xl space-y-6">
      <header className="space-y-1">
        <h1 className="font-serif text-headline-mobile wrap-anywhere md:text-headline-lg">
          Review checklist dates
        </h1>
        <p className="text-body-md text-ink-muted">
          {settings.date
            ? `Flexible tasks follow your wedding date, ${shortDate(settings.date)}.`
            : "Your wedding date isn't set, so flexible tasks would become undated."}{" "}
          Nothing changes until you confirm.
        </p>
      </header>

      {moves.length === 0 ? (
        <Card>
          <CardTitle>Everything is up to date</CardTitle>
          <p className="mt-2 text-body-md text-ink-muted">No flexible task needs a new date.</p>
        </Card>
      ) : (
        <p
          data-testid="review-summary"
          className="rounded-card border border-border-control bg-surface px-4 py-3 text-body-md"
        >
          <strong className="font-semibold">
            {moves.length} flexible {moves.length === 1 ? "task moves" : "tasks move"}
          </strong>
          {kept.length > 0
            ? `. ${kept.length} ${kept.length === 1 ? "date" : "dates"} you chose ${kept.length === 1 ? "stays" : "stay"} as ${kept.length === 1 ? "it is" : "they are"}.`
            : "."}{" "}
          {canEdit ? "Confirm at the end of the list." : ""}
        </p>
      )}

      {moves.length > 0 && (
        <section aria-labelledby="review-moves" className="space-y-2">
          <h2 id="review-moves" className="font-serif text-headline-sm">
            Will move <span className="text-body-md text-ink-muted">({moves.length})</span>
          </h2>
          <ul className="record-list" aria-label="Proposed date changes" data-testid="review-moves">
            {moves.map((m) => (
              <li key={m.task.id} className="space-y-0.5 px-4 py-2.5">
                <p className="text-body-md font-semibold wrap-anywhere">{m.task.title}</p>
                <p className="text-body-sm text-ink-muted">
                  {m.from ? shortDate(m.from) : "No date"} <span aria-hidden="true">→</span>
                  <span className="sr-only"> changes to </span>{" "}
                  <strong className="font-semibold text-ink">
                    {m.to ? shortDate(m.to) : "No date"}
                  </strong>
                </p>
              </li>
            ))}
          </ul>
        </section>
      )}

      {kept.length > 0 && (
        <section aria-labelledby="review-kept" className="space-y-2">
          <h2 id="review-kept" className="font-serif text-headline-sm">
            Staying as you set them{" "}
            <span className="text-body-md text-ink-muted">({kept.length})</span>
          </h2>
          <p className="text-body-sm text-ink-muted">
            Dates you chose, such as a contract or payment deadline, never move with the wedding
            date. Change one from the checklist if it should.
          </p>
          <ul className="record-list" aria-label="Dates that stay" data-testid="review-kept">
            {kept.map((t) => (
              <li key={t.id} className="space-y-0.5 px-4 py-2.5">
                <p className="text-body-md font-semibold wrap-anywhere">{t.title}</p>
                <p className="text-body-sm text-ink-muted">{shortDate(t.dueDate!)} · stays</p>
              </li>
            ))}
          </ul>
        </section>
      )}

      {unchanged.completed > 0 && (
        <p className="text-body-md text-ink-muted">
          {unchanged.completed} completed{" "}
          {unchanged.completed === 1 ? "task doesn't" : "tasks don't"} move.
        </p>
      )}

      {moves.length > 0 &&
        (canEdit ? (
          <ApplyRescheduleForm
            workspaceId={access.wedding.id}
            weddingDate={settings.date}
            moves={moves.map((m) => ({ id: m.task.id, version: m.task.version, to: m.to }))}
          />
        ) : (
          <p className="text-body-md text-ink-muted">
            Only an owner or partner can apply these changes.
          </p>
        ))}

      <p>
        <Link href={`${base}/plan`} className={`${link} inline-flex min-h-11 items-center`}>
          Back to the checklist
        </Link>
      </p>
    </div>
  );
}
