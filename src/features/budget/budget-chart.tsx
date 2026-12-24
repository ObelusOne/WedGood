import { Badge } from "@/components/ui/badge";
import type { BudgetSummary } from "@/domain/budget/summary";

type Row = Pick<
  BudgetSummary["categories"][number],
  "id" | "name" | "forecastMinor" | "allocationMinor" | "unknownItemCount"
>;

/**
 * One bar comparing the forecast with the budget target (RF-07C), with the same fact in words and
 * a table of the categories behind it. Display only: every figure comes from `summarizeBudget`,
 * so the chart can never disagree with "Where you stand".
 *
 * - The fill is the forecast; the tick is the target. Past the target the fill changes colour and
 *   the text says by how much, so colour is never the only signal.
 * - While any cost has no amount the forecast is a lower bound ("At least"), and a cost with no
 *   amount is "Not known yet" in the table, never $0.
 * - With no target there is nothing to compare, so the chart is left out.
 */
export function BudgetChart({
  forecastMinor,
  targetMinor,
  incomplete,
  categories,
  money,
}: {
  forecastMinor: number;
  targetMinor: number | null;
  incomplete: boolean;
  categories: readonly Row[];
  money: (minor: number) => string;
}) {
  if (targetMinor === null || targetMinor <= 0) return null;
  const atLeast = incomplete ? "At least " : "";
  const scale = Math.max(forecastMinor, targetMinor);
  const pct = (n: number) => Math.min(100, Math.round((n / scale) * 1000) / 10);
  const over = forecastMinor > targetMinor;
  const summary = over
    ? `${atLeast}${money(forecastMinor)} planned, ${atLeast.toLowerCase()}${money(forecastMinor - targetMinor)} over your ${money(targetMinor)} target.`
    : `${atLeast}${money(forecastMinor)} planned of your ${money(targetMinor)} target.`;
  // A category with only unknown costs stays in the table, saying so, rather than vanishing.
  const rows = categories.filter(
    (c) => c.forecastMinor > 0 || c.allocationMinor !== null || c.unknownItemCount > 0,
  );
  const amount = (c: Row) =>
    c.unknownItemCount > 0 && c.forecastMinor === 0
      ? "Not known yet"
      : `${c.unknownItemCount > 0 ? "At least " : ""}${money(c.forecastMinor)}`;

  return (
    <figure className="space-y-2" data-testid="budget-chart">
      <figcaption className="text-body-md" data-testid="budget-chart-summary">
        {over && <Badge tone="pending">Over</Badge>} {summary}
      </figcaption>
      <div role="img" aria-label={summary} className="relative h-3 rounded-full bg-progress-track">
        <div
          className={`absolute inset-y-0 left-0 rounded-full ${over ? "bg-action-primary" : "bg-progress-fill"}`}
          style={{ width: `${pct(forecastMinor)}%` }}
        />
        {over && (
          // The part up to the target keeps the within-budget colour, so the overshoot is the part
          // in the other colour rather than the whole bar.
          <div
            className="absolute inset-y-0 left-0 rounded-l-full bg-progress-fill"
            style={{ width: `${pct(targetMinor)}%` }}
          />
        )}
        <div
          className="absolute -inset-y-1 w-0.5 rounded-full bg-ink"
          // Centred on the target, but never past the bar's end: at 100% it would spill 1px.
          style={{ left: `min(calc(${pct(targetMinor)}% - 1px), calc(100% - 2px))` }}
          aria-hidden="true"
        />
      </div>
      <p className="flex justify-between gap-3 text-body-sm text-ink-muted tabular-nums">
        <span>{money(0)}</span>
        <span>Target {money(targetMinor)}</span>
      </p>
      <details className="max-w-xl">
        <summary className="flex min-h-11 cursor-pointer items-center text-label-lg font-semibold text-action-emphasis">
          Show as a table
        </summary>
        <div className="overflow-x-auto">
          <table className="w-full text-body-sm" data-testid="budget-chart-table">
            <caption className="sr-only">Forecast and target by category</caption>
            <thead>
              <tr className="border-b border-border-hairline text-left text-ink-muted">
                <th scope="col" className="py-2 pr-3 font-semibold">
                  Category
                </th>
                <th scope="col" className="px-3 py-2 text-right font-semibold">
                  Planned
                </th>
                <th scope="col" className="py-2 pl-3 text-right font-semibold">
                  Target
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border-hairline">
              {rows.map((c) => (
                <tr key={c.id}>
                  <th scope="row" className="py-2 pr-3 text-left font-normal wrap-anywhere">
                    {c.name}
                  </th>
                  <td className="px-3 py-2 text-right tabular-nums">{amount(c)}</td>
                  <td className="py-2 pl-3 text-right tabular-nums">
                    {c.allocationMinor === null ? "No target" : money(c.allocationMinor)}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t border-border-hairline font-semibold">
                <th scope="row" className="py-2 pr-3 text-left">
                  Forecast, with reserve
                </th>
                <td className="px-3 py-2 text-right tabular-nums">
                  {atLeast}
                  {money(forecastMinor)}
                </td>
                <td className="py-2 pl-3 text-right tabular-nums">{money(targetMinor)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      </details>
    </figure>
  );
}
