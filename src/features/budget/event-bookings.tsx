import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { formatDateOnly, type DateOnly } from "@/domain/dates/date-only";
import { formatMinor } from "@/domain/money/money";

export type EventBookingRow = {
  id: string;
  title: string;
  href: string;
  /** "Venue" or the vendor's category. */
  role: string;
  currency: string;
  amountMinor: number;
  paidMinor: number;
  outstandingMinor: number;
  next: { amountMinor: number; dueOn: DateOnly; overdue: boolean } | null;
};

const link = "font-semibold text-action-emphasis underline underline-offset-4";

/**
 * The event's venue and vendors' bookings (ADR-080 amendment, 2026-12-30): each with its amount,
 * what's paid as a thin meter and the next payment. Deliberately no total: a booking can serve
 * more than one event, and its amount isn't split between them.
 */
export function EventBookings({ rows }: { rows: readonly EventBookingRow[] }) {
  if (rows.length === 0) return null;
  return (
    <section
      aria-labelledby="event-bookings-heading"
      className="space-y-3"
      data-testid="event-bookings"
    >
      <div className="space-y-1">
        <h2 id="event-bookings-heading" className="text-title">
          Bookings for this event
        </h2>
        <p className="text-body-sm text-ink-muted">
          The venue and vendors booked for it. A booking can cover more than one event, so these
          aren&rsquo;t added up or split here.
        </p>
      </div>
      <ul className="divide-y divide-border-hairline rounded-card border border-border-hairline bg-surface px-4 shadow-ambient-sm">
        {rows.map((b) => {
          const money = (n: number) => formatMinor(n, b.currency);
          const paidPct =
            b.amountMinor > 0 ? Math.min(100, (b.paidMinor / b.amountMinor) * 100) : 0;
          return (
            <li key={b.id} className="space-y-1.5 py-3" data-testid="event-booking">
              <div className="flex flex-wrap items-baseline justify-between gap-x-4">
                <p className="min-w-0 wrap-anywhere">
                  <Link href={b.href} className={link}>
                    {b.title}
                  </Link>
                  <span className="text-body-sm text-ink-muted"> · {b.role}</span>
                </p>
                <p className="font-semibold tabular-nums">{money(b.amountMinor)}</p>
              </div>
              <span
                aria-hidden="true"
                className="block h-1.5 w-full max-w-sm overflow-hidden rounded-full bg-chart-track"
              >
                <span
                  className="block h-full rounded-full bg-action-secondary"
                  style={{ width: `${paidPct}%` }}
                />
              </span>
              <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-body-sm">
                <span className="tabular-nums text-ink-muted">
                  {money(b.paidMinor)} paid · {money(b.outstandingMinor)} still to pay
                </span>
                {b.outstandingMinor === 0 ? (
                  <Badge tone="confirmed">Paid in full</Badge>
                ) : (
                  b.next && (
                    <Badge tone={b.next.overdue ? "danger" : "pending"}>
                      {b.next.overdue ? "Past due" : "Next"} {money(b.next.amountMinor)} ·{" "}
                      {formatDateOnly(b.next.dueOn)}
                    </Badge>
                  )
                )}
              </p>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
