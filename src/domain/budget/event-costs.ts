import { isReplyBased, type BudgetItem, type ItemFigure } from "./summary";

/**
 * The costs an event's guests set the price of (UX-10): per-guest items whose count follows this
 * event's replies or planning number. A fixed cost, a typed number or the wedding's guest target
 * belongs to no one event, so it is not listed here. Pure; order is the order given.
 */
export function eventCostItems(items: readonly BudgetItem[], eventId: string): BudgetItem[] {
  return items.filter(
    (i) => i.costMode === "per_guest" && isReplyBased(i.countSource) && i.countEventId === eventId,
  );
}

/**
 * What the costs this event's guests set come to (ADR-080 amendment, 2026-12-30): a booked cost
 * counts as booked, the rest as estimated. A cost with no amount yet makes the total a lower bound
 * ("at least"); it is never counted as zero. Each item is its own budget line, so the sum counts
 * nothing twice.
 */
export function eventCostTotal(
  costs: readonly { figure: Pick<ItemFigure, "estimate" | "committedMinor">; booked: boolean }[],
): { totalMinor: number; incomplete: boolean } {
  let totalMinor = 0;
  let incomplete = false;
  for (const { figure, booked } of costs) {
    if (booked && figure.committedMinor !== null) totalMinor += figure.committedMinor;
    else if (figure.estimate.state === "known") totalMinor += figure.estimate.amountMinor;
    else incomplete = true;
  }
  return { totalMinor, incomplete };
}

/**
 * The active bookings with this event's venue or vendors. A booking can serve more than one event,
 * so its amount isn't split between them and these are never added up as the event's cost.
 */
export function eventBookings<C extends { status: string; candidateId: string | null }>(
  commitments: readonly C[],
  candidateIds: ReadonlySet<string>,
): C[] {
  return commitments.filter(
    (c) => c.status === "active" && c.candidateId !== null && candidateIds.has(c.candidateId),
  );
}
