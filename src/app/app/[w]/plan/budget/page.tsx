import { RichNoteContent } from "@/components/ui/rich-note-content";
import type { Metadata } from "next";
import Link from "next/link";
import { WorkspacePageHeading } from "@/components/shell/workspace-page-heading";
import { Badge } from "@/components/ui/badge";
import { Card, CardTitle } from "@/components/ui/card";
import { RecordActions, type RecordAction } from "@/components/ui/record-actions";
import { TrayButton } from "@/components/ui/tray";
import { moneyStanding } from "@/domain/budget/standing";
import { todayInZone } from "@/domain/dates/date-only";
import { paymentsDue } from "@/domain/ledger/payments-due";
import { NextPayment, StandingFigures } from "@/features/budget/money-standing";
import { scheduledPayments, unconfirmedCancellationHref } from "@/features/ledger/view";
import { newItemDefaults, reservePercentText } from "@/domain/budget/input";
import { formatMinor } from "@/domain/money/money";
import { minorToMajorInput } from "@/domain/wedding/settings";
import {
  ArchiveCategoryForm,
  ArchiveItemForm,
  CategoryForm,
  ItemForm,
  ReserveForm,
  SuggestedCategoriesForm,
} from "@/features/budget/budget-forms";
import {
  itemAmountLabel,
  itemBasisLabel,
  itemDriftNote,
  itemTrackingNote,
  type CountContext,
} from "@/features/budget/format";
import { createCategory, createItem, updateCategory, updateItem } from "@/server/budget/actions";
import { loadBudgetInputs, summarizeBudgetInputs } from "@/server/budget/view";
import { loadEventLabels } from "@/server/timeline/queries";
import { loadDriftRows } from "@/server/events/guarantee";
import { DriftNote } from "@/features/events/drift-note";
import { hasCapability, requireWorkspace } from "@/server/auth/workspace-guard";
import { loadWeddingSettings } from "@/server/workspace/queries";
import { PossibleCostsCard } from "@/features/budget/possible-costs-card";
import { lodgingEnabled } from "@/server/lodging/flag";
import { loadPossibleCosts } from "@/server/lodging/queries";

export const metadata: Metadata = { title: "Budget" };

const link = "font-semibold text-action-emphasis underline underline-offset-4";

export default async function BudgetPage({ params }: { params: Promise<{ w: string }> }) {
  const access = await requireWorkspace((await params).w);
  const base = `/app/${access.wedding.id}`;
  const canEdit = hasCapability(access, "budget.manage");
  const [settings, inputs, events, possibleCosts] = await Promise.all([
    loadWeddingSettings(access.wedding.id),
    loadBudgetInputs(access.wedding.id),
    loadEventLabels(access.wedding.id),
    lodgingEnabled() ? loadPossibleCosts(access.wedding.id) : Promise.resolve([]),
  ]);
  const { budget, ledger } = inputs;
  // Locked caterer counts against replies. Only for members who may read guest totals (ADR-031 D2).
  const drift = await loadDriftRows(access.wedding.id, {
    canManageGuests: hasCapability(access, "guests.manage"),
    shareGuestTotals: access.wedding.shareGuestTotals,
  });
  const cur = settings.baseCurrency;
  const money = (n: number) => formatMinor(n, cur);
  const guests = settings.targetGuestCount;
  const s = summarizeBudgetInputs(inputs, settings);
  // Reply counts follow ADR-031 D2: the number and its arithmetic are for owner and partner, or for
  // everyone once the owner shares guest totals. The forecast itself follows replies for all.
  const countCtx: CountContext = {
    guestTarget: guests,
    currency: cur,
    eventNames: new Map(events.map((e) => [e.id, e.name])),
    showCounts: hasCapability(access, "guests.manage") || access.wedding.shareGuestTotals,
  };
  const figures = new Map(s.items.map((f) => [f.itemId, f]));
  // Plan against replies across reply-based costs, for those who may see counts. Prices as entered.
  const tracked = s.items.filter((f) => f.planMinor !== null && f.actualMinor !== null);
  const trackPlan = tracked.reduce((n, f) => n + (f.planMinor ?? 0), 0);
  const trackActual = tracked.reduce((n, f) => n + (f.actualMinor ?? 0), 0);
  const usesTarget = budget.items.some(
    (i) => i.costMode === "per_guest" && (i.countSource ?? "guest_target") === "guest_target",
  );
  // The booking that covers each booked cost, for its "Open the booking" command.
  const bookingOf = new Map(
    ledger.allocations.filter((a) => a.active).map((a) => [a.budgetItemId, a.commitmentId]),
  );
  // A cost with live payments of its own can't be removed until they're marked as mistakes.
  const paidItems = new Set(
    ledger.payments.filter((p) => p.budgetItemId !== null && !p.voided).map((p) => p.budgetItemId),
  );
  const hasBookings = ledger.commitments.some((c) => c.status === "active");
  // A cancelled booking still keeps money in the forecast (FLOW-6, RD-01A).
  const hasCommitted = hasBookings || s.committedMinor > 0;
  const lowerBound = s.incomplete ? "At least " : "";
  const standing = moneyStanding(s, money);
  const due = paymentsDue(scheduledPayments(ledger, todayInZone(settings.timezone)));
  const bookingHref = (id: string) => `${base}/plan/budget/bookings/${id}`;
  const hasPlan = budget.categories.length > 0;
  // An empty budget leads with setup; the summary appears once there is something to summarise.
  const showSummary =
    hasPlan ||
    hasCommitted ||
    s.targetMinor !== null ||
    s.netPaidMinor > 0 ||
    budget.items.length > 0;
  const catOptions = budget.categories.map((c) => ({ id: c.id, name: c.name }));
  const addCategory: RecordAction = {
    key: "category",
    label: "Add a category",
    tray: {
      title: "Add a category",
      description: "A group of costs, like Flowers. The target is guidance, not a limit.",
      content: (
        <CategoryForm
          action={createCategory}
          rotateKey
          workspaceId={access.wedding.id}
          currency={cur}
          defaults={{ name: "", allocation: "" }}
          submitLabel="Add category"
          pendingLabel="Adding…"
        />
      ),
    },
  };

  return (
    <div className="space-y-6">
      <WorkspacePageHeading
        title="Budget"
        description={`Plan costs and track bookings and payments in ${cur}.`}
        actions={
          canEdit && (
            <>
              {hasPlan && (
                <TrayButton
                  label="Add a cost"
                  title="Add a cost"
                  openOnParam="addCost"
                  description="What you expect to spend. Leave the amount blank if you don't know yet."
                >
                  <ItemForm
                    action={createItem}
                    rotateKey
                    workspaceId={access.wedding.id}
                    currency={cur}
                    categories={catOptions}
                    events={events}
                    defaults={newItemDefaults(events)}
                    submitLabel="Add cost"
                    pendingLabel="Adding…"
                  />
                </TrayButton>
              )}
              {/* Promoted while there's nothing to plan in; then one of the page's actions. */}
              <RecordActions
                name="Budget"
                label="Budget actions"
                primary={hasPlan ? null : addCategory}
                groups={
                  hasPlan
                    ? [
                        [
                          addCategory,
                          {
                            key: "target",
                            label: "Change your budget target",
                            href: `${base}/settings/event`,
                          },
                        ],
                      ]
                    : []
                }
                testId="budget-actions"
              />
            </>
          )
        }
      />

      {drift.length > 0 && (
        <section aria-labelledby="caterer-counts" className="space-y-3" data-testid="budget-drift">
          <h2 id="caterer-counts" className="font-serif text-headline-sm">
            Caterer counts
          </h2>
          <Card className="space-y-2">
            <p className="text-body-md text-ink-muted">
              A locked count doesn&apos;t change when guests reply, so a cost booked from it stays
              as signed.
            </p>
            {drift.map((r) => (
              <DriftNote
                key={r.eventId}
                locked={r.locked}
                yes={r.yes}
                waiting={r.waiting}
                eventName={r.eventName}
                href={`${base}/plan/events/${r.eventId}/meals#caterer-heading`}
                testId="budget-drift-note"
              />
            ))}
          </Card>
        </section>
      )}

      <NextPayment
        due={due}
        money={money}
        bookingHref={bookingHref}
        allHref={`${base}/plan/budget/bookings`}
      />

      {showSummary && (
        <section aria-labelledby="summary" className="space-y-3">
          <h2 id="summary" className="font-serif text-headline-sm">
            Where you stand
          </h2>
          <StandingFigures
            standing={standing}
            links={{
              costs: "#cats",
              cancellations: unconfirmedCancellationHref(ledger, base) ?? undefined,
            }}
            extra={
              <details className="border-t border-border-hairline px-3 pb-1 sm:px-4">
                <summary className="min-h-11 cursor-pointer py-2 text-label-lg font-semibold text-action-emphasis">
                  How the forecast is built
                </summary>
                <dl className="grid gap-x-6 gap-y-4 pt-2 sm:grid-cols-2 xl:grid-cols-4">
                  <Figure
                    label="Signed bookings"
                    value={money(s.committedMinor)}
                    note={
                      s.cancelledKeptMinor > 0
                        ? `Signed bookings, with ${money(s.cancelledKeptMinor)} kept for cancellations.`
                        : "Signed bookings, counted once each."
                    }
                  />
                  <Figure
                    label="Not booked yet"
                    value={`${lowerBound}${money(s.uncommittedMinor)}`}
                    note="Your estimates, never less than what's paid on them."
                  />
                  <Figure
                    label="Planned costs"
                    value={`${lowerBound}${money(s.subtotalMinor)}`}
                    note="Booked plus not booked yet, before the reserve."
                  />
                  <Figure
                    label="Reserve"
                    value={money(s.reserveMinor)}
                    note={
                      s.reserveBp === null
                        ? "None planned."
                        : `${reservePercentText(s.reserveBp)}% of planned costs. A plan, not money owed.`
                    }
                  />
                </dl>
                {tracked.length > 0 && (
                  <p className="pt-3 text-body-md" data-testid="plan-summary">
                    Guest-based costs, plan against replies so far: {money(trackPlan)} planned,{" "}
                    {money(trackActual)} at today&apos;s replies (
                    {trackActual === trackPlan
                      ? "on plan"
                      : `${money(Math.abs(trackActual - trackPlan))} ${trackActual > trackPlan ? "above" : "below"} plan`}
                    ).
                  </p>
                )}
                {s.invoicedUnpaidMinor > 0 && (
                  <p className="pt-3 text-body-sm text-ink-muted">
                    Invoices ask for money inside a contract; they never add to the forecast.
                  </p>
                )}
                {canEdit && (
                  <div className="pt-2">
                    <TrayButton triggerStyle="link" label="Change the reserve" title="Reserve">
                      <ReserveForm
                        workspaceId={access.wedding.id}
                        version={budget.settingsVersion}
                        percent={reservePercentText(budget.reserveBp)}
                      />
                    </TrayButton>
                  </div>
                )}
              </details>
            }
          />
          <p className="text-body-sm">
            <Link href={`${base}/plan/budget/bookings`} className={link}>
              Bookings and payments
            </Link>
            <span className="text-ink-muted">
              {" "}
              ·{" "}
              {hasCommitted || s.netPaidMinor > 0 ? "Signed bookings, payments and refunds. " : ""}
              Payments are records you enter; the app never moves money.
            </span>
          </p>
          {s.allocationExceedsTarget && (
            <p role="status" className="text-body-md text-ink">
              <Badge tone="pending">Check</Badge> Your category targets add up to{" "}
              {money(s.allocatedMinor)}, which is more than your target. That&apos;s allowed, but
              they can&apos;t all be met.
            </p>
          )}
          {guests === null && usesTarget && (
            <p role="status" className="text-body-md text-ink-muted">
              Per-guest costs need a guest count. Add one in{" "}
              <Link href={`${base}/settings/event`} className={link}>
                event settings
              </Link>
              .
            </p>
          )}
          {guests !== null && usesTarget && (
            <p className="text-body-sm text-ink-muted">
              Per-guest costs that count your guest target use {guests}.
            </p>
          )}
        </section>
      )}

      <PossibleCostsCard
        rows={possibleCosts}
        categories={new Map(budget.categories.map((c) => [c.id, c.name]))}
        currency={cur}
        lodgingHref={hasCapability(access, "guests.manage") ? `${base}/plan/lodging` : null}
      />

      {!hasPlan ? (
        <Card>
          <CardTitle>Start with some categories</CardTitle>
          <p className="mt-2 text-body-md text-ink-muted">
            Common wedding categories with no amounts. You choose what each one is for, and you can
            rename or remove them.
          </p>
          <div className="mt-4">
            {canEdit ? (
              <SuggestedCategoriesForm
                workspaceId={access.wedding.id}
                label="Add suggested categories"
              />
            ) : (
              <p className="text-body-md text-ink-muted">
                You can view the budget. Ask the workspace owner to set it up.
              </p>
            )}
          </div>
        </Card>
      ) : (
        <section aria-labelledby="cats-heading" className="scroll-mt-24 space-y-3" id="cats">
          <h2 id="cats-heading" className="font-serif text-headline-sm">
            Categories
          </h2>
          <ul className="record-list" aria-labelledby="cats-heading">
            {s.categories.map((row) => {
              const cat = budget.categories.find((c) => c.id === row.id)!;
              const items = budget.items.filter((i) => i.categoryId === row.id);
              const categoryActions: RecordAction[][] = canEdit
                ? [
                    [
                      {
                        key: "edit",
                        label: "Edit category",
                        tray: {
                          title: "Edit category",
                          description: row.name,
                          content: (
                            <CategoryForm
                              action={updateCategory}
                              workspaceId={access.wedding.id}
                              currency={cur}
                              extraHidden={{ categoryId: cat.id, version: cat.version }}
                              defaults={{
                                name: cat.name,
                                allocation:
                                  cat.allocationMinor === null
                                    ? ""
                                    : minorToMajorInput(cat.allocationMinor, cur),
                              }}
                              submitLabel="Save category"
                              pendingLabel="Saving…"
                            />
                          ),
                        },
                      },
                    ],
                    [
                      {
                        key: "remove",
                        label: "Remove category",
                        tone: "danger",
                        tray: {
                          title: `Remove “${row.name}”?`,
                          description:
                            items.length > 0
                              ? "Move or remove its costs first, so nothing drops out of your forecast."
                              : "It leaves your budget. It has no costs.",
                          content:
                            items.length > 0 ? (
                              <p className="text-body-md">
                                {row.name} still has {items.length}{" "}
                                {items.length === 1 ? "cost" : "costs"}.
                              </p>
                            ) : (
                              <ArchiveCategoryForm
                                workspaceId={access.wedding.id}
                                categoryId={cat.id}
                                version={cat.version}
                                name={cat.name}
                              />
                            ),
                        },
                      },
                    ],
                  ]
                : [];
              return (
                <li key={row.id} data-testid="budget-category">
                  <div className="flex items-center justify-between gap-x-3 border-b border-border-hairline bg-surface-sunken py-1 pr-1 pl-3 sm:pl-4">
                    <div className="min-w-0 grow py-1">
                      <h3 className="text-body-md font-semibold wrap-anywhere">{row.name}</h3>
                      <p className="text-body-sm text-ink-muted tabular-nums">
                        {row.unknownItemCount > 0 && row.forecastMinor === 0
                          ? "No amounts yet"
                          : `${row.unknownItemCount > 0 ? "At least " : ""}${money(row.forecastMinor)}`}
                        {row.allocationMinor === null
                          ? " · No target"
                          : ` of ${money(row.allocationMinor)} target`}
                      </p>
                    </div>
                    <RecordActions name={row.name} primary={null} groups={categoryActions} />
                  </div>
                  {row.overAllocationMinor > 0 && (
                    <p
                      role="status"
                      className="border-b border-border-hairline px-3 py-2 text-body-sm sm:px-4"
                    >
                      <Badge tone="pending">Over</Badge> Planned costs are{" "}
                      {row.unknownItemCount > 0 ? "at least " : ""}
                      {money(row.overAllocationMinor)} above this category&apos;s target.
                    </p>
                  )}
                  {items.length === 0 ? (
                    <p className="px-3 py-3 text-body-sm text-ink-muted sm:px-4">
                      No costs in this category yet.
                    </p>
                  ) : (
                    <ul className="divide-y divide-border-hairline">
                      {items.map((item) => {
                        const figure = figures.get(item.id)!;
                        const drift = itemDriftNote(item, figure, countCtx);
                        const tracking = itemTrackingNote(item, figure, countCtx);
                        const booking = bookingOf.get(item.id) ?? null;
                        const costActions: RecordAction[][] = [
                          [
                            ...(booking
                              ? [
                                  {
                                    key: "booking",
                                    label: "Open the booking",
                                    href: bookingHref(booking),
                                  },
                                ]
                              : []),
                            ...(canEdit
                              ? [
                                  {
                                    key: "edit",
                                    label: "Edit cost",
                                    tray: {
                                      title: "Edit cost",
                                      description: item.name,
                                      content: (
                                        <ItemForm
                                          action={updateItem}
                                          workspaceId={access.wedding.id}
                                          currency={cur}
                                          categories={catOptions}
                                          events={events}
                                          idPrefix={`${item.id}-${item.version}`}
                                          extraHidden={{ itemId: item.id, version: item.version }}
                                          defaults={{
                                            name: item.name,
                                            category: item.categoryId,
                                            costMode: item.costMode,
                                            amount:
                                              item.amountMinor === null
                                                ? ""
                                                : minorToMajorInput(item.amountMinor, cur),
                                            quantity:
                                              item.quantity === null ? "" : String(item.quantity),
                                            minQty: item.minQty === null ? "" : String(item.minQty),
                                            notes: item.notes ?? "",
                                            countSource: item.countSource ?? "guest_target",
                                            countEvent: item.countEventId ?? "",
                                            countTyped:
                                              item.countTyped === null ||
                                              item.countTyped === undefined
                                                ? ""
                                                : String(item.countTyped),
                                            need: item.need ?? "",
                                          }}
                                          submitLabel="Save changes"
                                          pendingLabel="Saving…"
                                        />
                                      ),
                                    },
                                  },
                                ]
                              : []),
                          ],
                          // A booked cost belongs to its booking: amend or cancel it there instead.
                          canEdit && !booking
                            ? [
                                {
                                  key: "remove",
                                  label: "Remove cost",
                                  tone: "danger" as const,
                                  tray: {
                                    title: `Remove “${item.name}”?`,
                                    description: paidItems.has(item.id)
                                      ? "It has payments recorded. Mark each one as entered by mistake on Bookings and payments first."
                                      : "It leaves your budget, and its estimate stops counting in the forecast.",
                                    content: paidItems.has(item.id) ? (
                                      <Link
                                        href={`${base}/plan/budget/bookings#direct`}
                                        className={link}
                                      >
                                        See its payments
                                      </Link>
                                    ) : (
                                      <ArchiveItemForm
                                        workspaceId={access.wedding.id}
                                        itemId={item.id}
                                        version={item.version}
                                        name={item.name}
                                      />
                                    ),
                                  },
                                },
                              ]
                            : [],
                        ];
                        return (
                          <li
                            key={item.id}
                            data-testid="budget-cost"
                            className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto_2.75rem] items-start gap-x-2 py-1 pr-1 pl-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,11rem)_2.75rem] sm:gap-x-4 sm:pl-4"
                          >
                            <div className="min-w-0 space-y-0.5 py-1.5">
                              <p className="text-body-md font-semibold wrap-anywhere">
                                {item.name}
                              </p>
                              <p className="text-body-sm text-ink-muted">
                                {booking ? (
                                  <>
                                    <Badge tone="confirmed">Booked</Badge>{" "}
                                  </>
                                ) : null}
                                {item.origin === "booking" && (
                                  <>
                                    <Badge tone="neutral">Added when you booked</Badge>{" "}
                                  </>
                                )}
                                {itemBasisLabel(item, figure, countCtx)}
                              </p>
                              {tracking && (
                                <p
                                  className="text-body-sm text-ink-muted"
                                  data-testid="plan-tracking"
                                >
                                  {tracking}
                                </p>
                              )}
                              {drift && <p className="text-body-sm text-ink-muted">{drift}</p>}
                              {item.notes && (
                                <RichNoteContent
                                  value={item.notes}
                                  className="text-body-sm text-ink-muted"
                                />
                              )}
                            </div>
                            <p
                              className="min-w-0 py-1.5 text-right text-body-md font-semibold wrap-anywhere tabular-nums"
                              data-testid="budget-cost-amount"
                            >
                              {figure.committedMinor !== null
                                ? money(figure.committedMinor)
                                : itemAmountLabel(item, figure, cur)}
                            </p>
                            <div className="justify-self-end">
                              <RecordActions name={item.name} primary={null} groups={costActions} />
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </div>
  );
}

function Figure({ label, value, note }: { label: string; value: string; note?: React.ReactNode }) {
  return (
    <div className="space-y-1">
      <dt className="text-label-lg text-ink-muted">{label}</dt>
      <dd className="font-serif text-headline-sm wrap-anywhere tabular-nums sm:text-headline-md">
        {value}
      </dd>
      {note && <dd className="text-body-sm text-ink-muted">{note}</dd>}
    </div>
  );
}
