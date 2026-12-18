import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { formatDateOnly } from "@/domain/dates/date-only";
import type { Standing, StandingKey } from "@/domain/budget/standing";
import type { DueRow, PaymentsDue } from "@/domain/ledger/payments-due";

const link = "font-semibold text-action-emphasis underline underline-offset-4";
const linkRow = `${link} inline-flex min-h-11 items-center`;

const dueText = (row: DueRow) => `${row.overdue ? "Was due" : "Due"} ${formatDateOnly(row.dueOn)}`;

/**
 * The next confirmed payment, leading Money, Budget and Bookings (RD-06C). Past due comes first.
 * Only active bookings' schedules feed it, so an unconfirmed cancellation never appears as due.
 * Opens the booking, where "Record a payment" is the next action for members who may record one.
 */
export function NextPayment({
  due,
  money,
  bookingHref,
  allHref,
  headingLevel = 2,
}: {
  due: PaymentsDue;
  money: (minor: number) => string;
  bookingHref: (commitmentId: string) => string;
  /** Where every scheduled payment is listed; omitted on that page itself. */
  allHref?: string;
  headingLevel?: 2 | 3;
}) {
  const next = due.next;
  if (!next) return null;
  const H = `h${headingLevel}` as const;
  return (
    <section
      aria-labelledby="next-payment"
      className="space-y-3 rounded-card border border-border-hairline bg-surface p-4 sm:p-5"
      data-testid="next-payment"
    >
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <H id="next-payment" className="text-label-lg font-semibold text-ink-muted">
          {next.overdue ? "Past due" : "Next payment"}
        </H>
        {due.overdueCount > 1 && (
          <Badge tone="pending">
            {due.overdueCount} past due · {money(due.overdueMinor)}
          </Badge>
        )}
      </div>
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
        <div className="min-w-0 space-y-1">
          <p className="font-serif text-headline-md tabular-nums" data-testid="next-payment-amount">
            {money(next.outstandingMinor)}
          </p>
          <p className="text-body-md wrap-anywhere">
            <span className="font-semibold">{next.bookingTitle}</span>
            {next.label ? ` · ${next.label}` : ""}
          </p>
          <p className="text-body-sm text-ink-muted">{dueText(next)}</p>
        </div>
        <Link href={bookingHref(next.commitmentId)} className={linkRow}>
          Open the booking<span className="sr-only"> {next.bookingTitle}</span>
        </Link>
      </div>
      {due.following.length > 0 && (
        <div className="border-t border-border-hairline pt-2">
          <p className="text-label-md text-ink-muted">Then</p>
          <ul className="divide-y divide-border-hairline">
            {due.following.map((row) => (
              <li key={row.id}>
                <Link
                  href={bookingHref(row.commitmentId)}
                  className="flex min-h-11 flex-wrap items-center justify-between gap-x-3 py-1 text-body-sm"
                >
                  <span className="min-w-0 font-semibold text-action-emphasis wrap-anywhere">
                    {row.bookingTitle}
                    {row.label ? ` · ${row.label}` : ""}
                  </span>
                  <span className="tabular-nums">
                    {money(row.outstandingMinor)} · {dueText(row)}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}
      {allHref && due.count > 1 + due.following.length && (
        <p className="text-body-sm">
          <Link href={allHref} className={linkRow}>
            All {due.count} scheduled payments
          </Link>
        </p>
      )}
    </section>
  );
}

/**
 * Forecast, reserve, paid and confirmed outstanding side by side, then anything still unknown
 * (RD-06C). The same words and figures on Money, Budget and Bookings (`domain/budget/standing.ts`).
 */
export function StandingFigures({
  standing,
  only,
  links = {},
  extra,
  testId = "money-standing",
}: {
  standing: Standing;
  /** A subset, in this order; default all four. */
  only?: readonly StandingKey[];
  /** Where each unknown is resolved. */
  links?: { costs?: string | undefined; cancellations?: string | undefined };
  /** Shown under the figures, inside the same block (e.g. "How the forecast is built"). */
  extra?: React.ReactNode;
  testId?: string;
}) {
  const figures = only
    ? only.flatMap((k) => standing.figures.filter((f) => f.key === k))
    : standing.figures;
  return (
    <div className="rounded-card border border-border-hairline bg-surface" data-testid={testId}>
      <dl
        className={`grid grid-cols-2 gap-px bg-border-hairline [&>*]:min-w-0 [&>*]:bg-surface [&>*]:p-3 sm:[&>*]:p-4 ${figures.length >= 4 ? "xl:grid-cols-4" : figures.length === 3 ? "sm:grid-cols-3" : ""}`}
      >
        {figures.map((f) => (
          <div key={f.key} className="space-y-1" data-figure={f.key}>
            <dt className="text-label-lg text-ink-muted">{f.label}</dt>
            <dd className="font-serif text-headline-sm wrap-anywhere tabular-nums sm:text-headline-md">
              {f.value}
            </dd>
            <dd className="text-body-sm text-ink-muted">{f.note}</dd>
          </div>
        ))}
      </dl>
      {standing.unknowns.length > 0 && (
        <div
          className="space-y-1 border-t border-border-hairline px-3 py-2 sm:px-4"
          data-testid="money-unknowns"
        >
          <p className="text-label-lg font-semibold">Still unknown</p>
          <ul className="space-y-1">
            {standing.unknowns.map((u) => (
              <li key={u.key} className="text-body-sm">
                <Badge tone="pending">Unknown</Badge> {u.text}{" "}
                {links[u.key] && (
                  <Link href={links[u.key]!} className={link}>
                    {u.key === "costs" ? "See the costs" : "Review the cancellation"}
                  </Link>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
      {extra}
    </div>
  );
}
