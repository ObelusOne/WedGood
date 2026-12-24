import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader, PageTemplate } from "@/components/shell/page-template";
import { buildMasterAgenda } from "@/domain/timeline/master";
import { PrintButton } from "@/features/timeline/agenda-forms";
import { zoneName } from "@/features/timeline/format";
import { PrintAgenda } from "@/features/timeline/print-agenda";
import { requireWorkspace } from "@/server/auth/workspace-guard";
import { loadAgendaVendorNames } from "@/server/events/vendors";
import { loadAssigneeOptions } from "@/server/plan/queries";
import { loadEventLabels, loadWeddingTimeline } from "@/server/timeline/queries";
import { loadWeddingSettings } from "@/server/workspace/queries";

export const metadata: Metadata = { title: "Master agenda" };

const link = "font-semibold text-action-emphasis underline underline-offset-4";

/**
 * Every event's scheduled agenda items on one page, in time order, each named with its event
 * (agenda batch 2). Read-only and print-friendly, like the per-event coordinator handoff, and open
 * to every member for the same reason: no guest names and no budget, only the saved plan.
 */
export default async function MasterAgendaPage({ params }: { params: Promise<{ w: string }> }) {
  const access = await requireWorkspace((await params).w);
  const wid = access.wedding.id;
  const base = `/app/${wid}`;
  const [events, items, members, settings] = await Promise.all([
    loadEventLabels(wid),
    loadWeddingTimeline(wid),
    loadAssigneeOptions(wid),
    loadWeddingSettings(wid),
  ]);
  const vendorName = await loadAgendaVendorNames(
    wid,
    items.flatMap((i) => (i.vendorId ? [i.vendorId] : [])),
  );
  const memberName = new Map(members.map((m) => [m.userId, m.label]));
  const agenda = buildMasterAgenda(events, items);
  const count = agenda.days.reduce((n, d) => n + d.items.length, 0);
  const mixedZones = agenda.zones.length > 1;
  const firstItem = agenda.days[0]?.items[0];
  const zone = agenda.zones[0] ?? events[0]?.effectiveTimeZone;

  return (
    <PageTemplate
      kind="reading"
      header={
        <>
          <p className="text-label-lg text-ink-muted">Master agenda · private to your workspace</p>
          <PageHeader
            title={`${settings.name}: every event`}
            detail={
              <>
                {count === 0
                  ? "No scheduled items yet"
                  : `${count} scheduled ${count === 1 ? "item" : "items"} across ${
                      events.length - agenda.emptyEvents.length
                    } ${events.length - agenda.emptyEvents.length === 1 ? "event" : "events"}, in time order`}
                .{" "}
                {mixedZones
                  ? "Events are in different time zones, so each time shows its zone."
                  : zone
                    ? `All times local to ${zone.replaceAll("_", " ")} (${zoneName(
                        zone,
                        firstItem ? new Date(firstItem.startsAt) : undefined,
                      )}).`
                    : null}{" "}
                It shows the saved plan, not who has arrived. It lists no guest names and no budget.
              </>
            }
            meta={
              <p className="flex flex-wrap items-center gap-x-6 print:hidden">
                <Link
                  href={`${base}/plan/day-of`}
                  className={`${link} inline-flex min-h-11 items-center`}
                >
                  Back to Wedding day
                </Link>
                <PrintButton />
              </p>
            }
          />
        </>
      }
    >
      {count === 0 && (
        <p className="text-body-md text-ink-muted" data-testid="master-agenda-empty">
          {events.length === 0
            ? "Add an event and its agenda, then this page lists every event's items together."
            : "Nothing is scheduled yet. Add items to an event's agenda and they appear here in time order."}
        </p>
      )}

      <PrintAgenda
        days={agenda.days}
        memberName={memberName}
        vendorName={vendorName}
        showEvent
        showZone={mixedZones}
        testId="master-agenda"
      />

      {(agenda.emptyEvents.length > 0 || agenda.cancelledCount > 0) && (
        <section
          aria-labelledby="master-left-out"
          className="space-y-1 border-t border-border-hairline pt-4 text-body-sm break-inside-avoid"
          data-testid="master-agenda-left-out"
        >
          <h2 id="master-left-out" className="text-body-md font-semibold">
            Not on this page
          </h2>
          {agenda.emptyEvents.length > 0 && (
            <p>
              No agenda yet:{" "}
              {agenda.emptyEvents.map((e, i) => (
                <span key={e.id}>
                  {i > 0 && ", "}
                  <Link
                    href={`${base}/plan/day-of/${e.id}`}
                    className="underline underline-offset-4 print:no-underline"
                  >
                    {e.name}
                  </Link>
                </span>
              ))}
              .
            </p>
          )}
          {agenda.cancelledCount > 0 && (
            <p>
              {agenda.cancelledCount} cancelled{" "}
              {agenda.cancelledCount === 1 ? "item is" : "items are"} left out.
            </p>
          )}
        </section>
      )}
    </PageTemplate>
  );
}
