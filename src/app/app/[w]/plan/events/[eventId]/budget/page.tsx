import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { eventBookings, eventCostItems } from "@/domain/budget/event-costs";
import { todayInZone } from "@/domain/dates/date-only";
import { EventBookings, type EventBookingRow } from "@/features/budget/event-bookings";
import { viewCommitment } from "@/features/ledger/view";
import { loadEventLocations } from "@/server/events/location";
import { loadEventVendorData } from "@/server/events/vendors";
import { EventCostsCard, type EventCost } from "@/features/budget/event-costs-card";
import type { CountContext } from "@/features/budget/format";
import { hasCapability, requireWorkspace } from "@/server/auth/workspace-guard";
import { loadBudgetInputs, summarizeBudgetInputs } from "@/server/budget/view";
import { loadEventLabels } from "@/server/timeline/queries";
import { loadWeddingSettings } from "@/server/workspace/queries";

export const metadata: Metadata = { title: "Event budget" };

/**
 * The event's Budget tab: the costs this event's guests price, read from the budget. Same figures and
 * the same sharing rule for reply counts as the budget page (ADR-031 D2). Costs are edited there.
 */
export default async function EventBudgetPage({
  params,
}: {
  params: Promise<{ w: string; eventId: string }>;
}) {
  const { w, eventId } = await params;
  const access = await requireWorkspace(w);
  const wid = access.wedding.id;
  const base = `/app/${wid}`;
  const canEdit = hasCapability(access, "budget.manage");
  const [labels, settings, budgetInputs, vendorData, locations] = await Promise.all([
    loadEventLabels(wid),
    loadWeddingSettings(wid),
    loadBudgetInputs(wid),
    loadEventVendorData(wid),
    loadEventLocations(wid),
  ]);
  const label = labels.find((e) => e.id === eventId);
  if (!label) notFound();

  const summary = summarizeBudgetInputs(budgetInputs, settings);
  const figures = new Map(summary.items.map((f) => [f.itemId, f]));
  const bookedItems = new Set(
    budgetInputs.ledger.allocations.filter((a) => a.active).map((a) => a.budgetItemId),
  );
  const categoryNames = new Map(budgetInputs.budget.categories.map((c) => [c.id, c.name]));
  const costs: EventCost[] = eventCostItems(budgetInputs.budget.items, eventId).flatMap((item) => {
    const figure = figures.get(item.id);
    return figure
      ? [
          {
            item,
            figure,
            categoryName: categoryNames.get(item.categoryId) ?? "",
            booked: bookedItems.has(item.id),
          },
        ]
      : [];
  });
  const ctx: CountContext = {
    guestTarget: settings.targetGuestCount,
    currency: settings.baseCurrency,
    eventNames: new Map(labels.map((e) => [e.id, e.name])),
    showCounts: hasCapability(access, "guests.manage") || access.wedding.shareGuestTotals,
  };

  // The event's venue and vendors' active bookings, read from the same ledger as Money. Listed, never
  // summed: one booking can serve several events (ADR-080 amendment).
  const venueId = locations.get(eventId)?.venue.id ?? null;
  const vendorIds = vendorData.byEvent.get(eventId) ?? [];
  const roles = new Map<string, string>(
    vendorData.vendors.filter((v) => vendorIds.includes(v.id)).map((v) => [v.id, v.categoryLabel]),
  );
  if (venueId) roles.set(venueId, "Venue");
  const ledger = budgetInputs.ledger;
  const today = todayInZone(settings.timezone);
  const bookings: EventBookingRow[] = eventBookings(ledger.commitments, new Set(roles.keys())).map(
    (c) => {
      const v = viewCommitment(ledger, c, today);
      const next = v.schedule.rows.find((r) => r.status !== "covered");
      return {
        id: c.id,
        title: c.title,
        href: `${base}/plan/budget/bookings/${c.id}`,
        role: roles.get(c.candidateId ?? "") ?? "",
        currency: c.currency,
        amountMinor: c.amountMinor,
        paidMinor: v.netPaidMinor,
        outstandingMinor: v.outstandingMinor,
        next: next
          ? {
              amountMinor: next.amountMinor - next.coveredMinor,
              dueOn: next.dueOn,
              overdue: next.status === "overdue",
            }
          : null,
      };
    },
  );

  return (
    <div className="max-w-3xl space-y-8">
      <EventCostsCard
        eventName={label.name}
        costs={costs}
        ctx={ctx}
        budgetHref={`${base}/plan/budget`}
        canEdit={canEdit}
      />
      <EventBookings rows={bookings} />
    </div>
  );
}
