"use client";

import { Check } from "lucide-react";
import { useId, type ReactNode, type Ref } from "react";
import { Badge } from "@/components/ui/badge";
import { ScrollRegion } from "@/components/ui/scroll-region";
import { guideGroups, type ImportFieldGuide } from "@/domain/imports/guide";
import { cn } from "@/lib/cn";

const disclosure =
  "rounded-card border border-border-hairline bg-surface [&[open]>summary]:border-b [&[open]>summary]:border-border-hairline";
const summaryClass =
  "flex min-h-12 cursor-pointer list-none items-center px-5 text-body-md font-semibold text-action-emphasis underline-offset-4 hover:underline [&::-webkit-details-marker]:hidden";

/** A numbered step heading; a finished step shows a tick instead of its number. */
export function StepTitle({
  number,
  done,
  id,
  children,
  headingRef,
}: {
  number: number;
  done: boolean;
  id: string;
  children: ReactNode;
  headingRef?: Ref<HTMLHeadingElement> | undefined;
}) {
  return (
    <h2
      id={id}
      ref={headingRef}
      tabIndex={-1}
      className="flex items-center gap-3 font-serif text-headline-sm text-ink"
    >
      <span
        aria-hidden="true"
        className={cn(
          "flex size-8 shrink-0 items-center justify-center rounded-full font-sans text-label-lg font-semibold",
          done
            ? "bg-action-secondary text-on-action-secondary"
            : "border border-action-secondary text-action-secondary",
        )}
      >
        {done ? <Check className="size-4" strokeWidth={2.5} /> : number}
      </span>
      <span className="sr-only">{`Step ${number} of 3: `}</span>
      {children}
    </h2>
  );
}

/** The sample sheet as a table, so its columns and example rows can be seen without a download. */
export function SamplePreview({
  rows,
  rowNoun,
}: {
  rows: readonly (readonly string[])[];
  rowNoun: { one: string; many: string };
}) {
  const [header = [], ...body] = rows;
  return (
    <details className={disclosure} data-testid="import-sample-preview">
      <summary className={summaryClass}>Preview the sample sheet</summary>
      <div className="space-y-3 p-5">
        <p className="text-body-sm text-ink-muted">
          One row per {rowNoun.one}, with a header row first. The example rows start with “Example:”
          so they’re easy to spot. Delete them before you import your own.
        </p>
        <ScrollRegion label="Sample sheet">
          <table className="w-max min-w-full border-collapse text-left text-body-sm">
            <caption className="sr-only">
              Sample sheet: {header.length} columns and {body.length} example rows
            </caption>
            <thead>
              <tr>
                {header.map((h) => (
                  <th
                    key={h}
                    scope="col"
                    className="border-b border-border-control bg-surface-sunken px-3 py-2 font-semibold whitespace-nowrap text-ink"
                  >
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {body.map((row, r) => (
                <tr key={r} className="border-b border-border-hairline last:border-b-0">
                  {row.map((cell, c) => (
                    <td key={c} className="max-w-64 px-3 py-2 align-top text-ink">
                      {cell || <span className="text-ink-muted">—</span>}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </ScrollRegion>
      </div>
    </details>
  );
}

/** What each field is, whether it is needed and what a valid value looks like. */
export function FieldGuide<F extends string>({ guide }: { guide: readonly ImportFieldGuide<F>[] }) {
  const ids = useId();
  const groups = guideGroups(guide);
  const required = guide.filter((g) => g.required);
  return (
    <details className={disclosure} data-testid="import-field-guide">
      <summary className={summaryClass}>What goes in each column</summary>
      <div className="space-y-6 p-5">
        <p className="text-body-md">
          {required.length > 0 ? (
            <>
              Only{" "}
              {required.map((g, i) => (
                <span key={g.field}>
                  {i > 0 && (i === required.length - 1 ? " and " : ", ")}
                  <strong>{g.label}</strong>
                </span>
              ))}{" "}
              {required.length === 1 ? "is" : "are"} needed. Leave anything you don’t know blank:
              blank is saved as unknown, never as zero or a guess.
            </>
          ) : (
            "Leave anything you don’t know blank: blank is saved as unknown, never as zero or a guess."
          )}{" "}
          Column names don’t have to match ours; you’ll match them after choosing your file.
        </p>
        {groups.map((group, gi) => (
          <section
            key={group.label ?? gi}
            aria-labelledby={group.label ? `${ids}-g${gi}` : undefined}
            className="space-y-3"
          >
            {group.label && (
              <h3 id={`${ids}-g${gi}`} className="font-serif text-headline-sm text-ink">
                {group.label}
              </h3>
            )}
            <dl className="divide-y divide-border-hairline rounded-card border border-border-hairline">
              {group.fields.map((g) => (
                <div
                  key={g.field}
                  className="grid gap-1 px-4 py-3 sm:grid-cols-[minmax(0,12rem)_minmax(0,1fr)] sm:gap-4"
                >
                  <dt className="space-y-1">
                    <span className="block font-semibold break-words text-ink">{g.label}</span>
                    {g.required && (
                      <span className="block text-body-sm font-semibold break-words text-action-secondary">
                        {g.required}
                      </span>
                    )}
                    {g.private && <Badge tone="neutral">Private</Badge>}
                  </dt>
                  <dd className="min-w-0 space-y-1 text-body-sm">
                    <p className="break-words text-ink">{g.description}</p>
                    <p className="break-words text-ink-muted">
                      <span className="font-semibold text-ink">Accepts:</span> {g.accepts}
                    </p>
                    {g.examples.length > 0 && (
                      <p className="flex flex-wrap items-baseline gap-1.5 text-ink-muted">
                        <span className="font-semibold text-ink">
                          {g.examples.length === 1 ? "Example:" : "Examples:"}
                        </span>
                        {g.examples.map((e) => (
                          <code
                            key={e}
                            className="rounded-control bg-surface-sunken px-1.5 py-0.5 font-mono text-body-sm break-all text-ink"
                          >
                            {e}
                          </code>
                        ))}
                      </p>
                    )}
                    {g.private && (
                      <p className="text-ink-muted">
                        Seen only by people with access to private details.
                      </p>
                    )}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
    </details>
  );
}
