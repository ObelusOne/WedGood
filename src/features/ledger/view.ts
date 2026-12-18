import type { DateOnly } from "@/domain/dates/date-only";
import { bookingLadder, invoiceRows, type InvoiceRow, type Ladder } from "@/domain/ledger/invoices";
import { reconcileSchedule, type ScheduleSummary } from "@/domain/ledger/schedule";
import type {
  AllocationRecord,
  CommitmentRecord,
  InstallmentRecord,
  LedgerData,
  PaymentRow,
} from "@/server/ledger/queries";

export type CommitmentView = {
  commitment: CommitmentRecord;
  allocations: AllocationRecord[];
  payments: PaymentRow[];
  netPaidMinor: number;
  outstandingMinor: number;
  overpaidMinor: number;
  schedule: ScheduleSummary;
  installments: InstallmentRecord[];
  /** This booking's invoices, oldest first, with what each has been paid. Voided ones included. */
  invoices: InvoiceRow[];
  ladder: Ladder;
};

/** Net paid counts recorded charges minus refunds, ignoring payments marked as mistakes. */
export function netPaid(payments: readonly PaymentRow[]): number {
  return payments
    .filter((p) => !p.voided)
    .reduce((sum, p) => sum + (p.kind === "charge" ? p.amountMinor : -p.amountMinor), 0);
}

export function viewCommitment(
  ledger: LedgerData,
  commitment: CommitmentRecord,
  today: DateOnly,
): CommitmentView {
  const payments = ledger.payments.filter((p) => p.commitmentId === commitment.id);
  const installments = ledger.installments.filter((i) => i.commitmentId === commitment.id);
  const net = netPaid(payments);
  const invoices = invoiceRows(
    ledger.invoices.filter((i) => i.commitmentId === commitment.id),
    payments,
    today,
  );
  return {
    commitment,
    allocations: ledger.allocations.filter((a) => a.commitmentId === commitment.id),
    payments,
    netPaidMinor: net,
    outstandingMinor: Math.max(commitment.amountMinor - net, 0),
    overpaidMinor: Math.max(net - commitment.amountMinor, 0),
    schedule: reconcileSchedule(commitment.amountMinor, installments, net, today),
    installments,
    invoices,
    ladder: bookingLadder(commitment.amountMinor, net, invoices),
  };
}

export type FreeCost = {
  id: string;
  label: string;
  categoryId: string;
  /** Net paid on the cost itself, before any booking. Only non-zero with `includePaid`. */
  paidMinor: number;
  hasPayments: boolean;
};

/**
 * Planned costs a booking could cover: not covered by another booking. Costs with payments of their
 * own are left out unless `includePaid` (a new booking moves those payments onto itself, FLOW-1;
 * an amendment can't).
 */
export function freeCosts(
  items: readonly { id: string; name: string; categoryId: string }[],
  categories: readonly { id: string; name: string }[],
  ledger: LedgerData,
  ignoreCommitment?: string,
  options: { includePaid?: boolean } = {},
): FreeCost[] {
  const covered = new Set(
    ledger.allocations
      .filter((a) => a.active && a.commitmentId !== ignoreCommitment)
      .map((a) => a.budgetItemId),
  );
  const direct = ledger.payments.filter((p) => p.budgetItemId !== null);
  const live = new Set(direct.filter((p) => !p.voided).map((p) => p.budgetItemId));
  const any = new Set(direct.map((p) => p.budgetItemId));
  const cat = new Map(categories.map((c) => [c.id, c.name]));
  return items
    .filter((i) => !covered.has(i.id) && (options.includePaid || !live.has(i.id)))
    .map((i) => ({
      id: i.id,
      label: `${cat.get(i.categoryId) ?? "Other"} · ${i.name}`,
      categoryId: i.categoryId,
      paidMinor: netPaid(direct.filter((p) => p.budgetItemId === i.id)),
      hasPayments: any.has(i.id),
    }));
}

/** Unbooked costs a standalone payment could be recorded against (no booking covers them). */
export function payableCosts(
  items: readonly { id: string; name: string; categoryId: string }[],
  categories: readonly { id: string; name: string }[],
  ledger: LedgerData,
): { id: string; label: string }[] {
  const covered = new Set(ledger.allocations.filter((a) => a.active).map((a) => a.budgetItemId));
  const cat = new Map(categories.map((c) => [c.id, c.name]));
  return items
    .filter((i) => !covered.has(i.id))
    .map((i) => ({ id: i.id, label: `${cat.get(i.categoryId) ?? "Other"} · ${i.name}` }));
}

/** Every schedule row of the active bookings, with what recorded payments leave uncovered (FLOW-3). */
export function scheduledPayments(ledger: LedgerData, today: DateOnly) {
  return ledger.commitments
    .filter((c) => c.status === "active")
    .flatMap((c) => {
      const view = viewCommitment(ledger, c, today);
      const labels = new Map(view.installments.map((i) => [i.id, i.label]));
      return view.schedule.rows.map((r) => ({
        id: r.id,
        commitmentId: c.id,
        bookingTitle: c.title,
        currency: c.currency,
        dueOn: r.dueOn,
        label: labels.get(r.id) ?? null,
        outstandingMinor: r.amountMinor - r.coveredMinor,
        overdue: r.status === "overdue",
      }));
    });
}

/**
 * Where to review unconfirmed cancellation amounts: the booking itself when there is one, else the
 * cancelled list on Bookings and payments (RD-06C). Null when every cancellation is confirmed.
 */
export function unconfirmedCancellationHref(ledger: LedgerData, base: string): string | null {
  const open = ledger.commitments.filter(
    (c) => c.status === "cancelled" && c.cancelOwedMinor === null,
  );
  if (open.length === 0) return null;
  return open.length === 1
    ? `${base}/plan/budget/bookings/${open[0]!.id}`
    : `${base}/plan/budget/bookings#cancelled`;
}
