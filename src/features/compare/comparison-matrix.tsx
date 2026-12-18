import Link from "next/link";
import type { ReactNode } from "react";
import { ArrowUpRight, TriangleAlert } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { displayHost } from "@/domain/candidates/input";
import type { ComparisonEvaluation, OptionEvaluation } from "@/domain/comparison/evaluate";
import { rankLabels } from "@/domain/comparison/presentation";
import { formatMinor } from "@/domain/money/money";
import { plainNote } from "@/domain/notes/rich-notes";
import { stageLabel, stageTone, type PipelineStage } from "@/domain/proposals/stages";
import { completenessLabel, formatReceived, lineAmountLabel } from "@/features/quotes/format";
import { cn } from "@/lib/cn";
import type { ProposalRecord } from "@/server/proposals/queries";
import { blockerText, fitLabel, scoreLabel } from "./format";

/** What the matrix needs to know about each compared quote besides its evaluation. */
export type MatrixColumn = {
  /** The vendor or venue's name and the quote's own title, kept apart. */
  name: string;
  quoteTitle: string;
  quoteHref: string;
  /** The record's stage, so chosen and booked read separately from the preferred quote. */
  stage: PipelineStage | null;
  preferred: boolean;
  proposal: ProposalRecord;
};

type Row = { key: string; label: string; hint?: string; cell: (o: OptionEvaluation) => ReactNode };

const link = "font-semibold text-action-emphasis underline underline-offset-4";
const muted = (text: string) => <span className="text-ink-muted">{text}</span>;

/**
 * Quotes compared for one scenario (RD-04C). Every row is built once and shown two ways: a table with
 * row labels from tablet width up, and one stacked card per option on phones. Known and unknown stay
 * visibly apart, exclusions and evidence stay with their quote, and a capacity failure stays a hard
 * limit beside (never inside) the preference score.
 */
export function ComparisonMatrix({
  evaluation,
  columns,
  leftToArrange,
}: {
  evaluation: ComparisonEvaluation;
  /** Keyed by option id. */
  columns: ReadonlyMap<string, MatrixColumn>;
  /** "Left to arrange" per option id, when the comparison has needs to show. */
  leftToArrange: ReadonlyMap<string, ReactNode> | null;
}) {
  const { currency, guestCount: guests } = evaluation;
  const options = evaluation.options.filter((o) => columns.has(o.id));
  const col = (o: OptionEvaluation) => columns.get(o.id)!;
  const ranks = rankLabels(options);
  const money = (minor: number) => formatMinor(minor, currency);
  const lowest = new Set(evaluation.lowestKnownCostIds);
  const anyVenue = options.some((o) => o.fit.status !== "not_applicable");
  const anyEstimate = options.some((o) => (o.normalized?.requiredEstimatedMinor ?? 0) > 0);

  const rows: Row[] = [
    {
      key: "known",
      label: "Required costs we know",
      hint: `For ${guests} guests in ${currency}`,
      cell: (o: OptionEvaluation) =>
        o.normalized ? (
          <>
            <span className="font-semibold tabular-nums">
              {money(o.normalized.requiredKnownMinor)}
            </span>
            <span className="block text-body-sm text-ink-muted">
              {completenessLabel(o.normalized)}
            </span>
            {lowest.has(o.id) && (
              <span className="mt-1 flex">
                <Badge tone="confirmed">Lowest known cost</Badge>
              </span>
            )}
          </>
        ) : (
          <span className="font-semibold text-ink-muted">{blockerText("not_comparable")}</span>
        ),
    },
    {
      key: "unknown",
      label: "Not known yet",
      hint: "Required costs without a full amount. Never counted as zero.",
      cell: (o: OptionEvaluation) => {
        const lines =
          o.normalized?.lines.filter(
            (l) => l.required && (l.state === "unknown" || l.state === "partial"),
          ) ?? [];
        if (!o.normalized) return muted("Not compared");
        if (lines.length === 0) return muted("Nothing missing");
        return (
          <ul className="space-y-0.5">
            {lines.map((l) => (
              <li key={l.id}>
                <span className="font-semibold">{l.description}</span>:{" "}
                {l.state === "partial"
                  ? `${lineAmountLabel(l, currency).toLowerCase()}, partly known`
                  : "not known yet"}
              </li>
            ))}
          </ul>
        );
      },
    },
    ...(anyEstimate
      ? [
          {
            key: "estimates",
            label: "Your own estimates",
            hint: "Included above, but not quoted by them.",
            cell: (o: OptionEvaluation) =>
              (o.normalized?.requiredEstimatedMinor ?? 0) > 0
                ? `${money(o.normalized!.requiredEstimatedMinor)} of the known amount`
                : muted("None"),
          },
        ]
      : []),
    {
      key: "excluded",
      label: "Not included",
      hint: "Optional extras, kept out of the amount above.",
      cell: (o: OptionEvaluation) => {
        const extras = o.normalized?.lines.filter((l) => !l.required) ?? [];
        if (extras.length === 0) return muted("No optional extras listed");
        return (
          <ul className="space-y-0.5">
            {extras.map((l) => (
              <li key={l.id}>
                {l.description}: {lineAmountLabel(l, currency)}
              </li>
            ))}
          </ul>
        );
      },
    },
    ...(leftToArrange
      ? [
          {
            key: "left",
            label: "Left to arrange",
            hint: "Needs it doesn't cover, from costs you tagged. Not added to the amount above.",
            cell: (o: OptionEvaluation) => leftToArrange.get(o.id) ?? muted("Nothing on this list"),
          },
        ]
      : []),
    ...(anyVenue
      ? [
          {
            key: "capacity",
            label: "Seats",
            hint: `A hard limit: you're planning for ${guests}.`,
            cell: (o: OptionEvaluation) => {
              if (o.fit.status === "not_applicable") return muted("Not a venue");
              if (o.fit.status === "unknown") return muted("Not entered, so fit is unknown");
              if (o.fit.status === "fits")
                return <span className="tabular-nums">{o.fit.capacity} seated · fits</span>;
              return (
                <span className="flex items-start gap-1 font-semibold text-status-danger-fg">
                  <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
                  <span>{fitLabel(o.fit, guests)}</span>
                </span>
              );
            },
          },
        ]
      : []),
    {
      key: "preference",
      label: "Your preference",
      hint: "From your own ratings and weights only.",
      cell: (o: OptionEvaluation) => (
        <>
          <span>{scoreLabel(o)}</span>
          {o.score.status === "scored" && o.score.lowCoverage && (
            <span className="block text-body-sm text-ink-muted">
              Few criteria rated, so don&apos;t read much into it.
            </span>
          )}
        </>
      ),
    },
    {
      key: "rank",
      label: "Rank",
      cell: (o: OptionEvaluation) => {
        const rank = ranks.get(o.id);
        if (rank)
          return (
            <>
              <span className="font-semibold">{rank.text}</span>
              {rank.tied && (
                <span className="block text-body-sm text-ink-muted">
                  Same score as another option
                </span>
              )}
            </>
          );
        return (
          <ul className="space-y-0.5 text-body-sm text-ink-muted">
            {o.rankBlockers.map((b) => (
              <li key={b}>{blockerText(b)}</li>
            ))}
          </ul>
        );
      },
    },
    {
      key: "evidence",
      label: "Evidence",
      hint: "As you recorded it. Nothing here is confirmed with them.",
      cell: (o: OptionEvaluation) => {
        const q = col(o).proposal;
        const meta = formatReceived(q.validUntil, q.receivedOn);
        const sourced = q.lines.filter((l) => l.evidence);
        if (meta.length === 0 && !q.sourceUrl && sourced.length === 0)
          return muted("No source noted");
        return (
          <div className="space-y-1">
            {meta.length > 0 && <p>{meta.join(" · ")}</p>}
            {q.sourceUrl && (
              <a
                href={q.sourceUrl}
                target="_blank"
                rel="noopener noreferrer nofollow"
                className={cn(link, "wrap-anywhere")}
              >
                Open the quote ({displayHost(q.sourceUrl)})
                <ArrowUpRight aria-hidden="true" className="ml-0.5 inline size-4" />
                <span className="sr-only"> (opens in a new tab)</span>
              </a>
            )}
            {sourced.length > 0 && (
              <ul className="space-y-0.5 text-body-sm text-ink-muted">
                {sourced.map((l) => (
                  <li key={l.id}>
                    {l.description}: {plainNote(l.evidence!)}
                  </li>
                ))}
              </ul>
            )}
          </div>
        );
      },
    },
  ];

  /** Name, quote and the three states that must never blur: preferred, chosen, booked. */
  const head = (o: OptionEvaluation, level: "h3" | "span") => {
    const c = col(o);
    const Name = level;
    return (
      <div className="min-w-0 space-y-1">
        <Name className="block font-serif text-headline-sm leading-tight wrap-anywhere">
          <Link
            href={c.quoteHref}
            aria-label={`${c.name}: ${c.quoteTitle}`}
            className="underline-offset-4 hover:underline"
          >
            {c.name}
          </Link>
        </Name>
        <p className="text-body-sm wrap-anywhere text-ink-muted" aria-hidden="true">
          {c.quoteTitle}
        </p>
        <StateBadges option={o} column={c} />
      </div>
    );
  };

  return (
    <div data-testid="quote-matrix">
      <table className="hidden w-full table-fixed border-separate border-spacing-0 md:table">
        <caption className="sr-only">
          Quotes side by side: {guests} guests, {currency}
        </caption>
        <colgroup>
          <col className="w-40 lg:w-48" />
          {options.map((o) => (
            <col key={o.id} />
          ))}
        </colgroup>
        <thead>
          <tr>
            <td className="border-b border-border-hairline pb-3 align-bottom text-body-sm text-ink-muted">
              {options.length} quotes
            </td>
            {options.map((o) => (
              <th
                key={o.id}
                scope="col"
                className="border-b border-border-hairline px-3 pb-3 text-left align-top font-normal"
              >
                {head(o, "span")}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.key} data-row={row.key}>
              <th
                scope="row"
                className="border-t border-border-hairline bg-surface py-3 pr-3 pl-4 text-left align-top text-body-sm font-semibold text-ink"
              >
                {row.label}
                {row.hint && (
                  <span className="mt-0.5 block font-normal text-ink-muted">{row.hint}</span>
                )}
              </th>
              {options.map((o) => (
                <td
                  key={o.id}
                  className={cn(
                    "border-t border-l border-border-hairline bg-surface px-3 py-3 align-top text-body-md wrap-anywhere",
                    row.key === "capacity" && o.incompatible && "bg-status-danger-bg/40",
                  )}
                >
                  {row.cell(o)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>

      <ul className="space-y-4 md:hidden" aria-label="Quotes">
        {options.map((o) => (
          <li
            key={o.id}
            className="rounded-card border border-border-hairline bg-surface p-4 shadow-ambient-sm"
            data-testid="quote-option"
          >
            {head(o, "h3")}
            <dl className="mt-3 divide-y divide-border-hairline">
              {rows.map((row) => (
                <div key={row.key} className="py-2.5" data-row={row.key}>
                  <dt className="text-label-md font-semibold text-ink-muted">{row.label}</dt>
                  <dd className="mt-0.5 text-body-md wrap-anywhere">{row.cell(o)}</dd>
                </div>
              ))}
            </dl>
          </li>
        ))}
      </ul>
    </div>
  );
}

function StateBadges({ option: o, column: c }: { option: OptionEvaluation; column: MatrixColumn }) {
  const stage = c.stage === "chosen" || c.stage === "booked" ? c.stage : null;
  if (!c.preferred && !stage && !o.incompatible) return null;
  return (
    <p className="flex flex-wrap gap-1.5">
      {c.preferred && <Badge tone="pending">Preferred quote</Badge>}
      {stage && <Badge tone={stageTone(stage)}>{stageLabel(stage)}</Badge>}
      {o.incompatible && <Badge tone="danger">Doesn&apos;t fit</Badge>}
    </p>
  );
}
