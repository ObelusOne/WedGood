import { RichNoteContent } from "@/components/ui/rich-note-content";
import { quoteHref } from "@/features/quotes/quote-list";
import type { Metadata } from "next";
import { randomUUID } from "node:crypto";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader, PageTemplate } from "@/components/shell/page-template";
import { Card } from "@/components/ui/card";
import { evaluateComparison } from "@/domain/comparison/evaluate";
import { decisionWarnings } from "@/domain/comparison/figures";
import { repriceSuggestion } from "@/domain/comparison/reprice";
import { STALE_REASON_TEXT, staleReasons } from "@/domain/comparison/staleness";
import { canChoose } from "@/domain/proposals/stages";
import { ButtonLink } from "@/components/ui/button";
import {
  ArchiveForm,
  PreferForm,
  RatingsForm,
  RepriceForm,
  SettingsForm,
  type PreferChoice,
} from "@/features/compare/compare-forms";
import { ComparisonMatrix, type MatrixColumn } from "@/features/compare/comparison-matrix";
import { decisionSteps } from "@/domain/comparison/presentation";
import { TrayButton } from "@/components/ui/tray";
import { isRemoved, optionLabel, toOptionInputs } from "@/features/compare/mappers";
import { shortDate } from "@/features/plan/format";
import { CommentsSection } from "@/features/comments/comments-section";
import { hasCapability, requireWorkspace } from "@/server/auth/workspace-guard";
import { loadLiveCounts } from "@/server/comparisons/live-count";
import { loadComparison } from "@/server/comparisons/queries";
import { loadCandidates } from "@/server/candidates/queries";
import { loadNeedsComparison } from "@/server/inclusions/comparison";
import { needLabel } from "@/domain/inclusions/needs";
import { formatMinor } from "@/domain/money/money";

export const metadata: Metadata = { title: "Comparison" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const link = "font-semibold text-action-emphasis underline underline-offset-4";
const GONE = "a quote that is no longer available";

export default async function ComparisonPage({
  params,
}: {
  params: Promise<{ w: string; comparisonId: string }>;
}) {
  const { w, comparisonId } = await params;
  const access = await requireWorkspace(w);
  if (!UUID.test(comparisonId)) notFound();
  const cmp = await loadComparison(access.wedding.id, comparisonId);
  if (!cmp) notFound();
  const base = `/app/${access.wedding.id}`;
  const canManage = hasCapability(access, "vendors.manage");

  // Replies may have moved since this count was saved. The saved comparison never changes; we only
  // offer a copy. Only shown to those who may see guest totals (ADR-031 D2).
  const counts = cmp.countEventId ? await loadLiveCounts(access) : null;
  const followed = counts?.events.find((e) => e.eventId === cmp.countEventId) ?? null;
  const suggested = followed ? repriceSuggestion(cmp.guestCount, followed.planningNumber) : null;

  const evaluation = evaluateComparison({
    guestCount: cmp.guestCount,
    currency: cmp.currency,
    criteria: cmp.criteria,
    options: toOptionInputs(cmp),
    acceptsUnknowns: cmp.acceptsUnknowns,
  });
  const live = cmp.options.filter((o) => !isRemoved(o));

  // Needs each quote leaves to someone else, priced from the couple's tagged budget costs (VEN-2).
  const needOptions = live.flatMap((o) =>
    o.candidate && o.proposal
      ? [{ key: o.id, candidate: o.candidate, quoteId: o.proposal.id, label: optionLabel(o) }]
      : [],
  );
  const needs =
    needOptions.length > 0
      ? await loadNeedsComparison(
          access.wedding.id,
          needOptions,
          await loadCandidates(access.wedding.id),
          cmp.guestCount,
        )
      : null;
  const money = (amount: number) => formatMinor(amount, cmp.currency);
  const removed = cmp.options.length - live.length;
  const hidden = { workspaceId: access.wedding.id, comparisonId: cmp.id, version: cmp.version };
  const nameOf = (proposalId: string) => {
    const o = cmp.options.find((x) => x.proposal?.id === proposalId);
    return o ? optionLabel(o) : GONE;
  };

  const decision = cmp.decision;
  const stale = decision ? staleReasons(decision.sourceState, cmp.currentState) : [];
  // A preferred quote is not choosing: the couple marks the record as chosen in one more step (VEN-1).
  const decided = decision
    ? (cmp.options.find((o) => o.proposal?.id === decision.chosenProposalId)?.candidate ?? null)
    : null;

  const preferredId = decision?.chosenProposalId ?? null;
  const columns = new Map<string, MatrixColumn>(
    live.flatMap((o) =>
      o.proposal && o.candidate
        ? [
            [
              o.id,
              {
                name: o.candidate.name,
                quoteTitle: o.proposal.title,
                quoteHref: quoteHref(base, o.candidate.id, o.proposal.id),
                stage: o.candidate.stage,
                preferred: o.proposal.id === preferredId,
                proposal: o.proposal,
              },
            ] as const,
          ]
        : [],
    ),
  );
  const leftToArrange =
    needs && needs.needs.length > 0
      ? new Map(
          needOptions.map((o) => {
            const u = needs.uncovered.get(o.key)!;
            const cells = needs.cells.get(o.key)!;
            return [
              o.key,
              u.needs.length === 0 ? (
                <span className="text-ink-muted">Covers everything on this list</span>
              ) : (
                <div data-testid="left-to-arrange">
                  <ul className="space-y-0.5">
                    {u.needs.map((key) => {
                      const e = cells.get(key)!.estimate;
                      return (
                        <li key={key}>
                          <span className="font-semibold">{needLabel(key)}</span>
                          {": "}
                          {e && e.amountMinor !== null
                            ? `${e.state === "partial" ? "at least " : "about "}${money(e.amountMinor)} (${e.sources.join(", ")})`
                            : "price unknown"}
                        </li>
                      );
                    })}
                  </ul>
                  <p className="font-semibold">
                    {u.knownMinor > 0
                      ? `About ${money(u.knownMinor)} more${u.unknownCount > 0 ? ", plus unknown costs" : ""}`
                      : "Cost unknown"}
                  </p>
                </div>
              ),
            ] as const;
          }),
        )
      : null;

  const steps = decided ? decisionSteps(decided.stage) : null;
  const canBook = canManage && hasCapability(access, "budget.manage");
  const preferChoices: PreferChoice[] = evaluation.options.map((o) => ({
    proposalId: o.proposalId,
    label: o.label,
    blocked: o.comparable ? null : "Priced in a different currency, so it can't be preferred here.",
    warnings: decisionWarnings(evaluation, o.proposalId).map((x) =>
      x === "capacity_short"
        ? "this venue seats fewer than your guest count"
        : "some required costs are still unknown",
    ),
  }));
  const scope = [
    `${cmp.guestCount} guests`,
    cmp.currency,
    ...(followed ? [`Count from ${followed.eventName}`] : []),
  ];

  return (
    <PageTemplate
      kind="canvas"
      header={
        <PageHeader
          title={cmp.title}
          detail={
            <>
              <span className="block font-semibold text-ink" data-testid="comparison-scope">
                {scope.join(" · ")}
              </span>
              <span className="block">
                Every option is priced for {cmp.guestCount} guests in {cmp.currency}.
                {followed && ` The count started from replies to ${followed.eventName}.`}
              </span>
            </>
          }
        />
      }
    >
      {followed && suggested !== null && (
        <Card as="section" aria-labelledby="reprice-heading" className="space-y-3">
          <h2 id="reprice-heading" className="font-serif text-headline-sm">
            Replies now suggest {suggested} guests
          </h2>
          <p className="text-body-md">
            This comparison is priced for {cmp.guestCount}. The planning number for{" "}
            {followed.eventName} is {suggested} now.
          </p>
          {canManage && (
            <RepriceForm
              hidden={{ workspaceId: access.wedding.id, comparisonId: cmp.id }}
              suggested={suggested}
              idempotencyKey={randomUUID()}
            />
          )}
        </Card>
      )}

      {decision && (
        <Card as="section" aria-labelledby="decision-heading" className="space-y-3">
          <h2 id="decision-heading" className="font-serif text-headline-sm">
            Preferred quote
          </h2>
          <p className="text-body-md">
            <span className="font-semibold">{nameOf(decision.chosenProposalId)}</span>, since{" "}
            {shortDate(decision.decidedAt.slice(0, 10))}. A preference only: nothing is chosen or
            booked by it.
          </p>
          {decision.note && (
            <RichNoteContent value={decision.note} className="text-body-md text-ink-muted" />
          )}
          {steps && decided && (
            <ol
              className="flex flex-wrap gap-x-4 gap-y-1 text-body-sm"
              data-testid="decision-steps"
            >
              {steps.steps.map((s) => (
                <li
                  key={s.key}
                  className={s.done ? "font-semibold text-status-confirmed-fg" : "text-ink-muted"}
                >
                  {s.done ? "✓ " : "○ "}
                  {s.label}
                  <span className="sr-only">{s.done ? " (done)" : " (not yet)"}</span>
                </li>
              ))}
            </ol>
          )}
          {decided && steps?.next === "choose" && canManage && canChoose(decided.stage) ? (
            <ButtonLink href={`${base}/discover/${decided.id}?choose=1`} variant="outline">
              Mark {decided.name} as chosen
            </ButtonLink>
          ) : decided && steps?.next === "book" ? (
            <p className="text-body-md">
              <Link href={`${base}/discover/${decided.id}`} className={link}>
                {decided.name}
              </Link>{" "}
              is marked as chosen.{" "}
              {canBook && (
                <Link
                  href={`${base}/discover/${decided.id}/book?proposal=${decision.chosenProposalId}`}
                  className={link}
                >
                  Record the booking
                </Link>
              )}
            </p>
          ) : null}
          {stale.length > 0 && (
            <p role="status" className="text-body-md font-semibold text-danger">
              This preference may be out of date:{" "}
              {stale.map((r) => STALE_REASON_TEXT[r]).join("; ")} since you made it. It hasn&apos;t
              been changed. Look again, then pick again if you want to.
              {stale.includes("vendor_changed") && steps?.steps[1]?.done && (
                <span className="block font-normal text-ink">
                  Marking {decided?.name} as chosen counts as a change too, so check whether
                  anything else changed.
                </span>
              )}
            </p>
          )}
        </Card>
      )}

      {removed > 0 && (
        <p role="status" className="text-body-md text-ink-muted">
          {removed === 1 ? "One quote was" : `${removed} quotes were`} removed after this comparison
          was made, so {removed === 1 ? "it isn't" : "they aren't"} shown.
        </p>
      )}

      <section aria-labelledby="options-heading" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="options-heading" className="font-serif text-headline-sm">
            Side by side
          </h2>
          {canManage && evaluation.options.length > 0 && (
            <div className="flex flex-wrap gap-2">
              <TrayButton
                label={decision ? "Change preferred quote" : "Pick a preferred quote"}
                variant={decision ? "outline" : "primary"}
                size="sm"
                title={decision ? "Change preferred quote" : "Pick a preferred quote"}
                description={cmp.title}
              >
                <PreferForm
                  hidden={hidden}
                  choices={preferChoices}
                  current={preferredId}
                  idempotencyKey={randomUUID()}
                />
              </TrayButton>
              <TrayButton
                label="Rate options"
                variant="outline"
                size="sm"
                title="Your ratings"
                description="From 0 to 100 on each criterion. Leave a box empty if you haven't judged it yet."
              >
                {cmp.criteria.length === 0 ? (
                  <p className="text-body-md text-ink-muted">
                    Add a criterion in Weights and settings first.
                  </p>
                ) : (
                  <RatingsForm
                    hidden={hidden}
                    criteria={cmp.criteria}
                    options={live.map((o) => ({
                      id: o.id,
                      label: optionLabel(o),
                      ratings: o.ratings,
                    }))}
                  />
                )}
              </TrayButton>
              <TrayButton
                label="Weights and settings"
                variant="outline"
                size="sm"
                title="Weights and settings"
                description={cmp.title}
              >
                <SettingsForm
                  hidden={hidden}
                  title={cmp.title}
                  guestCount={cmp.guestCount}
                  criteria={cmp.criteria}
                  acceptsUnknowns={cmp.acceptsUnknowns}
                />
              </TrayButton>
            </div>
          )}
        </div>
        {!evaluation.costsFullyKnown && (
          <p className="text-body-sm text-ink-muted">
            Some required costs are unknown, so we can&apos;t say which option is cheapest. Totals
            show only what&apos;s known.
          </p>
        )}
        {evaluation.options.length === 0 ? (
          <p className="text-body-md text-ink-muted">There are no quotes left to compare.</p>
        ) : (
          <ComparisonMatrix
            evaluation={evaluation}
            columns={columns}
            leftToArrange={leftToArrange}
          />
        )}
        <p className="text-body-sm text-ink-muted">
          Preference scores come only from the ratings and weights you enter. Prices and
          availability are as you recorded them; nothing here is confirmed with the vendor.
        </p>
      </section>

      {!canManage && (
        <p className="text-body-md text-ink-muted">
          You can view this. Ask the workspace owner to change it.
        </p>
      )}

      {cmp.history.length > 0 && (
        <section aria-labelledby="history-heading" className="space-y-2">
          <h2 id="history-heading" className="font-serif text-headline-sm">
            Earlier preferred quotes
          </h2>
          <ul className="list-disc pl-5 text-body-md text-ink-muted">
            {cmp.history.map((h) => (
              <li key={h.id}>
                {shortDate(h.decidedAt.slice(0, 10))}: {nameOf(h.chosenProposalId)}
              </li>
            ))}
          </ul>
        </section>
      )}

      <CommentsSection
        workspaceId={access.wedding.id}
        role={access.membership.role}
        kind="comparison"
        subjectId={cmp.id}
      />
      {canManage && (
        <div className="space-y-2 border-t border-border-hairline pt-6">
          <ArchiveForm hidden={hidden} />
        </div>
      )}
      <p>
        <Link href={`${base}/discover/compare`} className={link}>
          Back to comparisons
        </Link>
      </p>
    </PageTemplate>
  );
}
