import type { Prefill } from "@/domain/intake/prefill";
import type { ReadingRun } from "@/server/intake/queries";

const FLAG_LABELS: Record<string, string> = {
  seasonal_table: "Prices by season or day",
  tiered: "Prices in tiers",
  starting_at: "A “starting at” price",
  range: "A price range",
  other_currency: "Another currency",
  conditional: "A price that depends on something",
  percent_bases_differ: "Percentages on different costs",
  percent_of_percent: "A percentage on a percentage",
  base_not_tagged: "A percentage with no base",
};

/**
 * What a reading found but didn't fill in (INTAKE-6): values it couldn't confirm in the file,
 * pricing the cost types can't hold, and instructions found in the file, which were ignored.
 */
export function ReadingFindings({ prefill }: { prefill: Prefill }) {
  return (
    <div className="space-y-3">
      {prefill.instructionsInFile && (
        <p className="text-body-md" data-testid="reading-instructions">
          <span className="font-semibold">
            This file contains instructions aimed at whoever reads it.
          </span>{" "}
          They were ignored, and nothing was filled in from them.
        </p>
      )}
      {prefill.couldntConfirm.length > 0 && (
        <div className="space-y-1" data-testid="couldnt-confirm">
          <h3 className="text-label-lg font-semibold">Couldn&apos;t confirm</h3>
          <p className="text-body-sm text-ink-muted">
            Not filled in: these weren&apos;t found in the file as stated. Enter them yourself if
            the file says so.
          </p>
          <ul className="list-disc space-y-1 pl-5 text-body-md">
            {prefill.couldntConfirm.map((c, i) => (
              <li key={i}>
                {c.label}: {c.value} <span className="text-body-sm text-ink-muted">({c.why})</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {prefill.pricingNotes.length > 0 && (
        <div className="space-y-1" data-testid="pricing-notes">
          <h3 className="text-label-lg font-semibold">Pricing to check</h3>
          <ul className="list-disc space-y-1 pl-5 text-body-md">
            {prefill.pricingNotes.map((n, i) => (
              <li key={i}>
                <span className="font-semibold">{FLAG_LABELS[n.flag] ?? n.flag}</span>
                {n.option !== null ? ` (option ${n.option + 1})` : ""}: {n.words}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

const usd = (n: number | null) => (n === null ? "no estimate" : `$${n.toFixed(4)}`);

/**
 * "How this was read" (INTAKE-6): for testing reading outside production. The page renders it only
 * when AI_DEBUG is on and the server isn't a production build; the configuration refuses it there.
 */
export function HowThisWasRead({ run }: { run: ReadingRun }) {
  return (
    <details
      className="rounded-card border border-border-hairline p-4 text-body-sm"
      data-testid="how-read"
    >
      <summary className="cursor-pointer text-label-lg font-semibold">How this was read</summary>
      <dl className="mt-3 grid gap-x-4 gap-y-1 sm:grid-cols-[auto_1fr]">
        <dt className="font-semibold">Provider, model, effort</dt>
        <dd>
          {run.provider}, {run.model}
          {run.fallbackUsed ? " (fallback)" : ""}, {run.effort}
        </dd>
        <dt className="font-semibold">Prompt, schema, reader</dt>
        <dd>
          v{run.promptVersion}, v{run.schemaVersion}, {run.reader ?? "?"}
        </dd>
        <dt className="font-semibold">Parts sent</dt>
        <dd>
          {run.partsSent ?? "?"}
          {run.cut ? " (only the first pages)" : ""}
        </dd>
        <dt className="font-semibold">Tokens</dt>
        <dd>
          {run.tokens.input} in, {run.tokens.output} out, {run.tokens.cacheRead} cache reads,{" "}
          {run.tokens.cacheWrite} cache writes
        </dd>
        <dt className="font-semibold">Estimated cost, time</dt>
        <dd>
          {usd(run.estimatedCostUsd)}, {run.ms ?? "?"} ms
        </dd>
        <dt className="font-semibold">Outcome</dt>
        <dd>
          {run.outcome ?? run.status}
          {run.reason ? ` (${run.reason})` : ""}
        </dd>
      </dl>
      {run.validationErrors.length > 0 && (
        <ul className="mt-3 list-disc pl-5">
          {run.validationErrors.map((e, i) => (
            <li key={i}>{e}</li>
          ))}
        </ul>
      )}
      {run.evidence.length > 0 && (
        <table className="mt-3 min-w-full text-left">
          <thead>
            <tr>
              <th className="pr-3">Value</th>
              <th className="pr-3">Check</th>
              <th>Words</th>
            </tr>
          </thead>
          <tbody>
            {run.evidence.map((e) => (
              <tr key={e.path} className="border-t border-border-hairline align-top">
                <td className="pr-3">
                  {e.label}: {String(e.value)}
                </td>
                <td className="pr-3">{e.status}</td>
                <td className="wrap-anywhere">{e.quote ? `part ${e.part}: “${e.quote}”` : "-"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {run.answer && (
        <pre className="mt-3 max-h-96 overflow-auto rounded-control bg-surface-sunken p-3 text-body-sm whitespace-pre-wrap wrap-anywhere">
          {JSON.stringify(run.answer, null, 2)}
        </pre>
      )}
    </details>
  );
}
