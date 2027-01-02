import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { CollectionEmpty } from "@/components/ui/collection-empty";
import type { BudgetItem, ItemFigure } from "@/domain/budget/summary";
import { formatMinor } from "@/domain/money/money";
import { eventCostTotal } from "@/domain/budget/event-costs";
import {
  itemAmountLabel,
  itemBasisLabel,
  itemDriftNote,
  itemTrackingNote,
  type CountContext,
} from "./format";

const link = "font-semibold text-action-emphasis underline underline-offset-4";
const linkRow = `${link} inline-flex min-h-11 items-center`;

export type EventCost = {
  item: BudgetItem;
  figure: ItemFigure;
  categoryName: string;
  booked: boolean;
};

/**
 * The costs this event's guests set the price of, read from the budget (UX-10). Wording and numbers
 * come from the same helpers as the budget page, so the two never disagree, and the reply counts
 * follow the same sharing rule (ADR-031 D2). Read-only: costs are edited on the budget page.
 */
export function EventCostsCard({
  eventName,
  costs,
  ctx,
  budgetHref,
  canEdit,
}: {
  eventName: string;
  costs: readonly EventCost[];
  ctx: CountContext;
  budgetHref: string;
  canEdit: boolean;
}) {
  return (
    <section
      aria-labelledby="event-budget-heading"
      className="space-y-3"
      data-testid="event-budget"
    >
      <h2 id="event-budget-heading" className="scroll-mt-24 text-title">
        Budget
      </h2>
      {costs.length === 0 ? (
        // RF-05C: "Open the budget" below is the one way forward; a member who cannot edit the
        // budget reads what will appear here.
        <CollectionEmpty
          kind="none"
          variant="plain"
          title="No cost is priced by this event's guests yet."
          testId="event-budget-empty"
          help={
            canEdit
              ? "Add a per-guest cost on the budget page and count this event's guests."
              : "Costs that this event's guest count sets appear here."
          }
        />
      ) : (
        <>
          {/* What these costs come to: "at least" while one has no amount yet (never counted as 0).
              One cost is its own total, so the line shows from two. */}
          {costs.length > 1 && (
            <p className="text-body-md" data-testid="event-budget-total">
              {(() => {
                const t = eventCostTotal(costs);
                return (
                  <>
                    <span className="text-ink-muted">{`These ${costs.length} costs come to `}</span>
                    <span className="text-title tabular-nums">
                      {t.incomplete ? "at least " : ""}
                      {formatMinor(t.totalMinor, ctx.currency)}
                    </span>
                  </>
                );
              })()}
            </p>
          )}
          <ul
            className="divide-y divide-border-hairline rounded-card border border-border-hairline bg-surface px-4 shadow-ambient-sm"
            data-testid="event-budget-list"
          >
            {costs.map(({ item, figure, categoryName, booked }) => {
              const tracking = itemTrackingNote(item, figure, ctx);
              const drift = itemDriftNote(item, figure, ctx);
              return (
                <li key={item.id} className="space-y-0.5 py-3" data-testid="event-budget-cost">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-4">
                    <p className="text-body-md font-semibold wrap-anywhere">{item.name}</p>
                    <p className="text-body-md font-semibold tabular-nums">
                      {booked && figure.committedMinor !== null
                        ? formatMinor(figure.committedMinor, ctx.currency)
                        : itemAmountLabel(item, figure, ctx.currency)}
                    </p>
                  </div>
                  <p className="text-body-sm text-ink-muted">
                    {booked && (
                      <>
                        <Badge tone="confirmed">Booked</Badge>{" "}
                      </>
                    )}
                    {categoryName} · {itemBasisLabel(item, figure, ctx)}
                  </p>
                  {tracking && <p className="text-body-sm text-ink-muted">{tracking}</p>}
                  {ctx.showCounts && figure.planMinor !== null && figure.actualMinor !== null && (
                    <PlanBars planMinor={figure.planMinor} actualMinor={figure.actualMinor} />
                  )}
                  {drift && <p className="text-body-sm text-ink-muted">{drift}</p>}
                </li>
              );
            })}
          </ul>
        </>
      )}
      <p>
        <Link href={budgetHref} className={linkRow}>
          Open the budget<span className="sr-only"> for {eventName}</span>
        </Link>
      </p>
    </section>
  );
}

/**
 * The plan beside today's replies for one cost, as two bars on one scale. Hidden from screen
 * readers: the tracking note above says the same in words, with both amounts.
 */
function PlanBars({ planMinor, actualMinor }: { planMinor: number; actualMinor: number }) {
  const scale = Math.max(planMinor, actualMinor, 1);
  const bar = (n: number, cls: string) => (
    <span className="block h-2 overflow-hidden rounded-full bg-chart-track">
      <span
        className={`block h-full rounded-full ${cls}`}
        style={{ width: `${(n / scale) * 100}%` }}
      />
    </span>
  );
  return (
    <div
      aria-hidden="true"
      className="grid max-w-sm grid-cols-[4.5rem_minmax(0,1fr)] items-center gap-x-2 gap-y-1 pt-1 text-label-sm text-ink-muted"
      data-testid="event-budget-plan-bars"
    >
      <span>Plan</span>
      {bar(planMinor, "bg-chart-bar/45")}
      <span>So far</span>
      {bar(actualMinor, actualMinor > planMinor ? "bg-chart-waiting" : "bg-chart-bar")}
    </div>
  );
}
