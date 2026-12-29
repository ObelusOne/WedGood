import { chooseColumns } from "@/server/display/columns";
import type { Metadata } from "next";
import Link from "next/link";
import { Card, CardTitle } from "@/components/ui/card";
import { CalendarClock, Receipt, Store } from "lucide-react";
import { type CollectionColumn, CollectionView, IconTile } from "@/components/ui/collection-view";
import { ViewMenu } from "@/components/ui/view-menu";
import { formatDateOnly, todayInZone } from "@/domain/dates/date-only";
import { formatMinor, formatMinorDisplay } from "@/domain/money/money";
import { InfoNote } from "@/components/ui/info-note";
import { PaymentForm } from "@/features/ledger/ledger-forms";
import { netPaid, payableCosts, viewCommitment } from "@/features/ledger/view";
import { cancellationOutcome } from "@/domain/ledger/cancellation";
import { hasCapability, requireWorkspace } from "@/server/auth/workspace-guard";
import { PageHeader, PageTemplate } from "@/components/shell/page-template";
import { moneyStanding } from "@/domain/budget/standing";
import { paymentsDue } from "@/domain/ledger/payments-due";
import { NextPayment, StandingFigures } from "@/features/budget/money-standing";
import { scheduledPayments, unconfirmedCancellationHref } from "@/features/ledger/view";
import { loadBudgetInputs, summarizeBudgetInputs } from "@/server/budget/view";
import { loadCandidatesByIds } from "@/server/candidates/queries";
import { loadWeddingSettings } from "@/server/workspace/queries";
import { pageView } from "@/server/display/view";
import { CollectionEmpty } from "@/components/ui/collection-empty";
import { ButtonLink } from "@/components/ui/button";

export const metadata: Metadata = { title: "Bookings and payments" };

const link = "font-semibold text-action-emphasis underline underline-offset-4";

export default async function BookingsPage({
  params,
  searchParams,
}: {
  params: Promise<{ w: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const access = await requireWorkspace((await params).w);
  const query = await searchParams;
  const wid = access.wedding.id;
  const base = `/app/${wid}`;
  const canEdit = hasCapability(access, "budget.manage");
  const [settings, inputs, view] = await Promise.all([
    loadWeddingSettings(wid),
    loadBudgetInputs(wid),
    pageView(wid, query, "list"),
  ]);
  const { budget, ledger } = inputs;
  const cur = settings.baseCurrency;
  // Cards and the summary drop ".00" on whole amounts (RF-07G); the table keeps both digits so its
  // right-aligned columns line up.
  const money = (n: number) =>
    view === "table" ? formatMinor(n, cur) : formatMinorDisplay(n, cur);
  const today = todayInZone(settings.timezone);
  const active = ledger.commitments.filter((c) => c.status === "active");
  const views = active.map((c) => viewCommitment(ledger, c, today));
  const candidates = await loadCandidatesByIds(
    wid,
    active.flatMap((c) => (c.candidateId ? [c.candidateId] : [])),
  );
  const nameOf = (id: string | null) => candidates.find((c) => c.id === id)?.name ?? null;
  const direct = ledger.payments.filter((p) => p.budgetItemId !== null);
  const itemName = (id: string | null) => budget.items.find((i) => i.id === id)?.name ?? "A cost";
  const costs = payableCosts(budget.items, budget.categories, ledger);

  const committed = views.reduce((s, v) => s + v.commitment.amountMinor, 0);
  const paid = views.reduce((s, v) => s + v.netPaidMinor, 0);
  const owed = views.reduce((s, v) => s + v.outstandingMinor, 0);
  // The page figures come from the same summary as Money and Budget, so the three agree (RD-06C).
  const standing = moneyStanding(summarizeBudgetInputs(inputs, settings), money);
  const due = paymentsDue(scheduledPayments(ledger, today));
  // Cancelled bookings keep what's owed and their payments (FLOW-6); mistakes count nowhere.
  const cancelled = ledger.commitments
    .filter((c) => c.status === "cancelled")
    .map((c) => {
      const net = netPaid(ledger.payments.filter((p) => p.commitmentId === c.id));
      return {
        commitment: c,
        net,
        outcome: cancellationOutcome({
          contractMinor: c.amountMinor,
          paidMinor: net,
          owedMinor: c.cancelOwedMinor,
        }),
      };
    });
  const mistakes = ledger.commitments.filter((c) => c.status === "voided");
  const candidatesAll = await loadCandidatesByIds(
    wid,
    [...cancelled.map((c) => c.commitment), ...mistakes].flatMap((c) =>
      c.candidateId ? [c.candidateId] : [],
    ),
  );
  const closedName = (id: string | null) => candidatesAll.find((c) => c.id === id)?.name ?? null;

  const bookingColumns: CollectionColumn[] = [
    { key: "vendor", label: "Vendor" },
    { key: "amount", label: "Committed", numeric: true },
    { key: "paid", label: "Paid", numeric: true },
    { key: "owed", label: "Owed", numeric: true },
    { key: "next", label: "Next payment" },
  ];
  const bookingColumnsMenu = await chooseColumns(wid, "bookings", bookingColumns);
  return (
    <PageTemplate
      kind={view === "table" ? "canvas" : "list"}
      header={
        <PageHeader
          title="Bookings and payments"
          detail={
            <>
              What you&apos;ve signed, paid and still owe, in {cur}.
              <InfoNote label="What a payment record means">
                Payments are records you enter. The app never moves money.
              </InfoNote>
            </>
          }
        />
      }
    >
      <NextPayment
        due={due}
        money={money}
        bookingHref={(id) => `${base}/plan/budget/bookings/${id}`}
      />

      <StandingFigures
        standing={standing}
        only={["paid", "outstanding"]}
        links={{ cancellations: unconfirmedCancellationHref(ledger, base) ?? undefined }}
        testId="bookings-standing"
      />

      <section aria-labelledby="bookings" className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="bookings" className="font-serif text-headline-sm">
            Your bookings
          </h2>
          {views.length > 0 && (
            <div className="relative">
              <ViewMenu
                placement="auto"
                label="Bookings view"
                path={`${base}/plan/budget/bookings`}
                query={query}
                view={view}
                columns={bookingColumnsMenu}
                titleLabel="Booking"
              />
            </div>
          )}
        </div>
        {views.length === 0 ? (
          <CollectionEmpty
            kind="none"
            title={cancelled.length > 0 ? "No active bookings" : "Nothing booked yet"}
            help={`${cancelled.length > 0 ? "Cancelled bookings are listed below. " : ""}Once you’ve signed with someone, open them from My team and choose “Record the booking”.`}
            action={
              <ButtonLink href={`${base}/vendors`} variant="outline">
                Go to My team
              </ButtonLink>
            }
          />
        ) : (
          <CollectionView
            view={view}
            label="Your bookings"
            titleLabel="Booking"
            headingLevel={3}
            testId="bookings-collection"
            sorting={{ path: `${base}/plan/budget/bookings`, query }}
            totals={{ amount: money(committed), paid: money(paid), owed: money(owed) }}
            columns={bookingColumns}
            hiddenColumns={bookingColumnsMenu.hidden}
            items={views.map((v) => {
              const next = v.schedule.rows.find((r) => r.status !== "covered");
              return {
                key: v.commitment.id,
                title: v.commitment.title,
                href: `${base}/plan/budget/bookings/${v.commitment.id}`,
                visual: <IconTile icon={Receipt} />,
                status: [
                  ...(v.overpaidMinor > 0
                    ? [{ tone: "pending" as const, label: `Overpaid by ${money(v.overpaidMinor)}` }]
                    : []),
                  ...(v.schedule.rows.some((r) => r.status === "overdue")
                    ? [{ tone: "pending" as const, label: "Past due" }]
                    : []),
                ],
                fields: [
                  {
                    key: "vendor",
                    icon: Store,
                    value: nameOf(v.commitment.candidateId) ?? "No vendor linked",
                  },
                  {
                    key: "amount",
                    value: money(v.commitment.amountMinor),
                    sort: v.commitment.amountMinor,
                  },
                  { key: "paid", value: money(v.netPaidMinor), sort: v.netPaidMinor },
                  { key: "owed", value: money(v.outstandingMinor), sort: v.outstandingMinor },
                  {
                    key: "next",
                    icon: CalendarClock,
                    sort: next?.dueOn ?? null,
                    value: next
                      ? `${money(next.amountMinor - next.coveredMinor)} due ${formatDateOnly(next.dueOn)}`
                      : v.schedule.state === "none"
                        ? "No payment schedule yet"
                        : "Schedule fully covered",
                  },
                ],
              };
            })}
          />
        )}
      </section>

      {cancelled.length > 0 && (
        <section aria-labelledby="cancelled" className="space-y-3">
          <h2 id="cancelled" className="font-serif text-headline-sm">
            Cancelled bookings
          </h2>
          <Card>
            <ul className="divide-y divide-border-hairline">
              {cancelled.map(({ commitment: c, net, outcome }) => (
                <li key={c.id} className="space-y-1 py-3">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-4">
                    <Link href={`${base}/plan/budget/bookings/${c.id}`} className={link}>
                      {c.title}
                    </Link>
                    {outcome.known ? (
                      <span className="font-semibold">Keeps {money(outcome.keptMinor)}</span>
                    ) : (
                      <span className="font-semibold">Cancellation amount not confirmed</span>
                    )}
                  </div>
                  <p className="text-body-sm text-ink-muted">
                    {[
                      closedName(c.candidateId),
                      outcome.known ? null : `${money(outcome.unconfirmedMinor)} held in forecast`,
                      `${money(net)} paid`,
                      outcome.expectedBackMinor > 0
                        ? `${money(outcome.expectedBackMinor)} expected back`
                        : outcome.stillToPayMinor > 0
                          ? `${money(outcome.stillToPayMinor)} still to pay`
                          : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                </li>
              ))}
            </ul>
          </Card>
        </section>
      )}

      {mistakes.length > 0 && (
        <details className="rounded-card border border-border-hairline px-4 py-2">
          <summary className="min-h-11 cursor-pointer py-2 text-label-lg font-semibold text-action-emphasis">
            Entered by mistake ({mistakes.length})
          </summary>
          <p className="text-body-sm text-ink-muted">These don&apos;t count anywhere.</p>
          <ul className="divide-y divide-border-hairline">
            {mistakes.map((c) => (
              <li key={c.id} className="py-2">
                <Link href={`${base}/plan/budget/bookings/${c.id}`} className={link}>
                  {c.title}
                </Link>
                {c.closeReason && (
                  <span className="text-body-sm text-ink-muted"> · {c.closeReason}</span>
                )}
              </li>
            ))}
          </ul>
        </details>
      )}

      {(direct.length > 0 || (canEdit && costs.length > 0)) && (
        <section aria-labelledby="direct" className="space-y-4">
          <h2 id="direct" className="font-serif text-headline-sm">
            Payments on costs with no booking
          </h2>
          <p className="text-body-md text-ink-muted">
            For things you paid for without a contract, like a dress. A cost you later book
            can&apos;t have payments of its own, so void them first and record them on the booking.
          </p>
          {direct.length > 0 && (
            <Card>
              <ul className="divide-y divide-border-hairline">
                {direct.map((p) => (
                  <li
                    key={p.id}
                    className="flex flex-wrap items-baseline justify-between gap-x-4 py-2"
                  >
                    <span className={p.voided ? "text-ink-muted line-through" : undefined}>
                      {itemName(p.budgetItemId)} · {formatDateOnly(p.paidOn as never)}
                      {p.kind === "refund" ? " · refund" : ""}
                      {p.voided && " · entered by mistake"}
                    </span>
                    <span className="font-semibold">
                      {p.kind === "refund" ? "−" : ""}
                      {money(p.amountMinor)}
                    </span>
                  </li>
                ))}
              </ul>
            </Card>
          )}
          {canEdit && costs.length > 0 && (
            <Card>
              <CardTitle>Record a payment on a cost</CardTitle>
              <div className="mt-4">
                <PaymentForm
                  workspaceId={wid}
                  costs={costs}
                  currency={cur}
                  today={today}
                  idPrefix="direct"
                />
              </div>
            </Card>
          )}
        </section>
      )}
    </PageTemplate>
  );
}
