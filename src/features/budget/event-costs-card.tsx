import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { CollectionEmpty } from "@/components/ui/collection-empty";
import type { BudgetItem, ItemFigure } from "@/domain/budget/summary";
import { formatMinor } from "@/domain/money/money";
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
      <h2 id="event-budget-heading" className="scroll-mt-24 font-serif text-headline-sm">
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
        <ul
          className="divide-y divide-border-hairline border-y border-border-hairline"
          data-testid="event-budget-list"
        >
          {costs.map(({ item, figure, categoryName, booked }) => {
            const tracking = itemTrackingNote(item, figure, ctx);
            const drift = itemDriftNote(item, figure, ctx);
            return (
              <li key={item.id} className="space-y-0.5 py-2" data-testid="event-budget-cost">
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
                {drift && <p className="text-body-sm text-ink-muted">{drift}</p>}
              </li>
            );
          })}
        </ul>
      )}
      <p>
        <Link href={budgetHref} className={linkRow}>
          Open the budget<span className="sr-only"> for {eventName}</span>
        </Link>
      </p>
    </section>
  );
}
