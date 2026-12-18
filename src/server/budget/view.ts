import "server-only";
import {
  apportion,
  summarizeBudget,
  type BudgetSummary,
  type CancelledBooking,
  type ItemCounts,
} from "@/domain/budget/summary";
import { loadBudget, loadItemCounts, type BudgetData } from "@/server/budget/queries";
import { loadLedger, type LedgerData } from "@/server/ledger/queries";

export type BudgetInputs = {
  budget: BudgetData;
  ledger: LedgerData;
  eventCounts: ReadonlyMap<string, ItemCounts>;
};

/** What the forecast is built from. RLS limits every read to members; callers still guard the page. */
export async function loadBudgetInputs(workspaceId: string): Promise<BudgetInputs> {
  const [budget, ledger] = await Promise.all([loadBudget(workspaceId), loadLedger(workspaceId)]);
  const eventCounts = await loadItemCounts(workspaceId, budget.items);
  return { budget, ledger, eventCounts };
}

/**
 * The one place the budget page and the event page turn stored rows into a forecast, so a cost reads
 * the same on both. Active bookings only; voided payments are dropped.
 */
export function summarizeBudgetInputs(
  inputs: BudgetInputs,
  settings: { targetBudgetMinor: number | null; targetGuestCount: number | null },
): BudgetSummary {
  const { budget, ledger, eventCounts } = inputs;
  return summarizeBudget({
    targetMinor: settings.targetBudgetMinor,
    reserveBp: budget.reserveBp,
    guestCount: settings.targetGuestCount,
    eventCounts,
    categories: budget.categories,
    items: budget.items,
    commitments: ledger.commitments
      .filter((c) => c.status === "active")
      .map((c) => ({ id: c.id, amountMinor: c.amountMinor, status: c.status })),
    allocations: ledger.allocations
      .filter((a) => a.active)
      .map((a) => ({
        commitmentId: a.commitmentId,
        budgetItemId: a.budgetItemId,
        amountMinor: a.amountMinor,
      })),
    payments: ledger.payments
      .filter((p) => !p.voided)
      .map((p) => ({
        id: p.id,
        commitmentId: p.commitmentId,
        budgetItemId: p.budgetItemId,
        kind: p.kind,
        amountMinor: p.amountMinor,
        invoiceId: p.invoiceId,
      })),
    cancelled: cancelledBookings(ledger, budget.items),
    invoices: ledger.invoices.map((i) => ({
      id: i.id,
      commitmentId: i.commitmentId,
      amountMinor: i.amountMinor,
      voided: i.voided,
    })),
  });
}

/**
 * Cancelled bookings for the forecast (FLOW-6): what each keeps (the whole contract while not known),
 * shared over the categories of the costs it covered, by their amounts. A cost removed since then no
 * longer names a category; its share still counts in the totals.
 */
export function cancelledBookings(
  ledger: LedgerData,
  items: readonly { id: string; categoryId: string }[],
): CancelledBooking[] {
  const category = new Map(items.map((i) => [i.id, i.categoryId]));
  return ledger.commitments
    .filter((c) => c.status === "cancelled")
    .map((c) => {
      const keptMinor = c.cancelOwedMinor ?? c.amountMinor;
      const known = ledger.allocations.filter(
        (a) => a.commitmentId === c.id && category.has(a.budgetItemId),
      );
      const total = ledger.allocations
        .filter((a) => a.commitmentId === c.id)
        .reduce((sum, a) => sum + a.amountMinor, 0);
      // The share of the kept amount that belongs to costs still in the budget.
      const placed =
        total === 0
          ? 0
          : Math.round((keptMinor * known.reduce((s, a) => s + a.amountMinor, 0)) / total);
      const shares = apportion(
        placed,
        known.map((a) => a.amountMinor),
      );
      return {
        id: c.id,
        keptMinor,
        known: c.cancelOwedMinor !== null,
        categoryShares: known.map((a, n) => ({
          categoryId: category.get(a.budgetItemId) as string,
          amountMinor: shares[n] as number,
        })),
      };
    });
}
