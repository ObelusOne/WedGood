import { chooseColumns } from "@/server/display/columns";
import type { Metadata } from "next";
import { withBack } from "@/domain/tasks/return-path";
import { PageHeader, PageTemplate } from "@/components/shell/page-template";
import { CalendarDays, Users, Utensils } from "lucide-react";
import { type BadgeTone } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { CollectionView, DateTile, type CollectionItem } from "@/components/ui/collection-view";
import { ViewMenu } from "@/components/ui/view-menu";
import { todayInZone, type DateOnly } from "@/domain/dates/date-only";
import { eventCountdown } from "@/domain/events/countdown";
import { formatEventDate, formatEventDateShort } from "@/domain/events/event";
import { TotalsHidden } from "@/features/events/count-strip";
import { EventSummaryCard } from "@/features/events/event-summary-card";
import { mealBars } from "@/domain/guests/dashboard-charts";
import { BarList } from "@/features/guests/dashboard-charts";
import { hasCapability, requireWorkspace } from "@/server/auth/workspace-guard";
import { loadEventDemand } from "@/server/events/demand";
import { loadDriftRows } from "@/server/events/guarantee";
import { driftSentence } from "@/domain/events/guarantee";
import { DriftNote } from "@/features/events/drift-note";
import { loadEventLabels } from "@/server/timeline/queries";
import { pageView } from "@/server/display/view";
import { CollectionEmpty } from "@/components/ui/collection-empty";

const COLUMNS = [
  { key: "date", label: "Date" },
  { key: "attending", label: "Attending", numeric: true },
  { key: "noChoice", label: "Not chosen", numeric: true },
  { key: "meals", label: "Meal choices", wrap: true },
  { key: "caterer", label: "Caterer count", wrap: true },
];

const dateLine = (localDate: string | null, today: DateOnly) =>
  [formatEventDate(localDate) ?? "Date to be decided", eventCountdown(localDate, today)]
    .filter(Boolean)
    .join(" · ");

export const metadata: Metadata = { title: "Meals" };

/** Every event's meal plan across the wedding, like the Seating index. Meals are set up per event. */
export default async function MealsIndexPage({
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
  // Opened from here, an event's pages keep Meals marked and their way back leads here (ADR-080).
  const toEvent = (id: string, tool = "") => withBack(`${base}/plan/events/${id}${tool}`, "meals");
  const canManage = hasCapability(access, "guests.manage");

  const [events, demand, driftRows] = await Promise.all([
    loadEventLabels(wid),
    loadEventDemand(wid, {
      canManageGuests: canManage,
      shareGuestTotals: access.wedding.shareGuestTotals,
    }),
    // RD-05F: the locked caterer count beside the live choices, under the same totals rule.
    loadDriftRows(wid, {
      canManageGuests: canManage,
      shareGuestTotals: access.wedding.shareGuestTotals,
    }),
  ]);
  const driftFor = (eventId: string) => driftRows.find((r) => r.eventId === eventId);

  if (!demand.visible) {
    return (
      <PageTemplate kind="reading" header={<PageHeader title="Meals" />}>
        <Card>
          <TotalsHidden />
        </Card>
      </PageTemplate>
    );
  }

  const planned = events.flatMap((event) => {
    const counts = demand.byEvent.get(event.id);
    return counts && counts.meals.length > 0 ? [{ event, counts }] : [];
  });
  const unplanned = events.filter((e) => !planned.some((p) => p.event.id === e.id));
  const today = todayInZone(access.wedding.timezone);
  const view = await pageView(wid, query, "grid");
  const mealRows = (
    counts: (typeof planned)[number]["counts"],
  ): { key: string; label: string; value: number; muted?: boolean }[] => [
    ...counts.meals
      .filter((m) => m.active || m.count > 0)
      .map((m) => ({
        key: m.id,
        label: m.active ? m.name : `${m.name} (no longer offered)`,
        value: m.count,
      })),
    // Always adds up to the number attending.
    ...(counts.yesWithoutMeal > 0
      ? [{ key: "none", label: "Not chosen yet", value: counts.yesWithoutMeal, muted: true }]
      : []),
  ];
  const mealStatus = (
    counts: (typeof planned)[number]["counts"],
  ): { tone: BadgeTone; label: string } =>
    counts.yes === 0
      ? { tone: "neutral", label: "Waiting" }
      : counts.yesWithoutMeal > 0
        ? { tone: "pending", label: `${counts.yesWithoutMeal} to choose` }
        : { tone: "confirmed", label: "All chosen" };

  const plannedItems = planned.map(({ event, counts }): CollectionItem => {
    const status = mealStatus(counts);
    const href = canManage ? toEvent(event.id, "/meals") : toEvent(event.id);
    return {
      key: event.id,
      title: event.name,
      href,
      visual: <DateTile localDate={event.localDate} />,
      status: [status],
      fields: [
        {
          key: "date",
          icon: CalendarDays,
          sort: event.localDate,
          tableValue: formatEventDateShort(event.localDate) ?? "To be decided",
          value: dateLine(event.localDate, today),
        },
        { key: "attending", icon: Users, value: counts.yes },
        { key: "noChoice", value: counts.yesWithoutMeal, tableOnly: true },
        {
          key: "meals",
          icon: Utensils,
          testId: "meal-totals",
          value: (
            <span className="inline-flex flex-wrap gap-x-3">
              {mealRows(counts).map((r) => (
                <span key={r.key} className={r.muted ? "text-ink-muted" : undefined}>
                  {r.label}: <span className="font-semibold tabular-nums">{r.value}</span>
                </span>
              ))}
            </span>
          ),
        },
        {
          key: "caterer",
          testId: "caterer-count",
          value: (() => {
            const d = driftFor(event.id);
            return d ? (
              driftSentence(d.locked, d.yes, d.waiting)
            ) : (
              <span className="text-ink-muted">Not locked yet</span>
            );
          })(),
        },
      ],
      tableActions: canManage ? (
        <ButtonLink href={toEvent(event.id, "/meals")} variant="quiet" size="sm">
          Meal plan<span className="sr-only"> for {event.name}</span>
        </ButtonLink>
      ) : null,
      actions: (
        <>
          {canManage && (
            <ButtonLink href={toEvent(event.id, "/meals")} variant="quiet" size="sm">
              Open the meal plan<span className="sr-only"> for {event.name}</span>
            </ButtonLink>
          )}
          <ButtonLink href={toEvent(event.id)} variant="quiet" size="sm">
            Event page<span className="sr-only"> for {event.name}</span>
          </ButtonLink>
        </>
      ),
    };
  });
  const unplannedItems: CollectionItem[] = unplanned.map((event) => ({
    key: event.id,
    title: event.name,
    href: toEvent(event.id, "/meals"),
    visual: <DateTile localDate={event.localDate} />,
    status: [{ tone: "neutral" as const, label: "Not started" }],
    fields: [
      {
        key: "date",
        icon: CalendarDays,
        sort: event.localDate,
        tableValue: formatEventDateShort(event.localDate) ?? "To be decided",
        value: dateLine(event.localDate, today),
      },
    ],
    tableActions: (
      <ButtonLink href={toEvent(event.id, "/meals")} variant="quiet" size="sm">
        Set up<span className="sr-only"> meals for {event.name}</span>
      </ButtonLink>
    ),
    actions: (
      <>
        <ButtonLink href={toEvent(event.id, "/meals")} variant="quiet" size="sm">
          Set up meals<span className="sr-only"> for {event.name}</span>
        </ButtonLink>
        <ButtonLink href={toEvent(event.id)} variant="quiet" size="sm">
          Event page<span className="sr-only"> for {event.name}</span>
        </ButtonLink>
      </>
    ),
  }));

  const columnMenu = await chooseColumns(wid, "meals", COLUMNS);
  return (
    <PageTemplate
      kind={view === "table" ? "canvas" : "list"}
      header={
        <PageHeader
          title="Meals"
          detail="Every event’s meal choices in one place. Set up meals on each event; guests pick one on their RSVP."
          action={
            <ButtonLink href={`${base}/plan/events`} variant="outline" size="sm">
              View events
            </ButtonLink>
          }
        />
      }
    >
      {events.length > 0 && (
        <div className="flex justify-end">
          <div className="relative">
            <ViewMenu
              placement="auto"
              label="Meals view"
              path={`${base}/plan/meals`}
              query={query}
              view={view}
              columns={columnMenu}
              titleLabel="Event"
            />
          </div>
        </div>
      )}
      {view === "table" && events.length > 0 ? (
        // One sortable run: events without meal choices are rows too, marked "Not started".
        <CollectionView
          view="table"
          label="Meal plans"
          titleLabel="Event"
          testId="meals-index"
          sorting={{ path: `${base}/plan/meals`, query }}
          columns={COLUMNS}
          hiddenColumns={columnMenu.hidden}
          items={[...plannedItems, ...(canManage ? unplannedItems : [])]}
        />
      ) : planned.length === 0 ? (
        <CollectionEmpty
          kind="none"
          title="No meal plans yet"
          help={
            events.length === 0
              ? "Meals belong to an event, so add one first, such as the reception."
              : "Open an event and add its meal choices in the Meals section."
          }
          action={
            canManage &&
            (events.length === 0 ? (
              <ButtonLink href={`${base}/plan/events?add=1`} variant="outline">
                Add an event
              </ButtonLink>
            ) : (
              <ButtonLink href={toEvent(events[0]!.id, "/meals")} variant="outline">
                Set up meals for {events[0]!.name}
              </ButtonLink>
            ))
          }
        />
      ) : view !== "grid" ? (
        <CollectionView
          view={view}
          label="Meal plans"
          titleLabel="Event"
          testId="meals-index"
          columns={COLUMNS}
          hiddenColumns={columnMenu.hidden}
          items={plannedItems}
        />
      ) : (
        <ul className="grid gap-4 md:grid-cols-2" data-testid="meals-index">
          {planned.map(({ event, counts }) => {
            const status = mealStatus(counts);
            return (
              <EventSummaryCard
                key={event.id}
                name={event.name}
                localDate={event.localDate}
                today={today}
                status={status}
                primary={
                  canManage
                    ? { href: toEvent(event.id, "/meals"), label: "Open the meal plan" }
                    : null
                }
                links={[{ href: toEvent(event.id), label: "Event page" }]}
              >
                <p className="text-body-md text-ink-muted">{counts.yes} attending now</p>
                {/* The Guests dashboard's meal bars (ADR-077): every choice on one scale, "Not chosen
                    yet" last, so the bars always add up to the number attending. */}
                <BarList
                  base={base}
                  label={`Meal choices for ${event.name}`}
                  bars={mealBars(counts.meals, counts.yesWithoutMeal)}
                  testId="meal-totals"
                />
                <div className="border-t border-border-hairline pt-2" data-testid="caterer-count">
                  <p className="text-label-md font-semibold text-ink-muted">Caterer count</p>
                  {(() => {
                    const d = driftFor(event.id);
                    return d ? (
                      <DriftNote
                        locked={d.locked}
                        yes={d.yes}
                        waiting={d.waiting}
                        {...(canManage && { href: toEvent(event.id, "/meals#caterer-heading") })}
                        testId="meals-drift-note"
                      />
                    ) : (
                      <p className="text-body-md text-ink-muted">
                        Not locked yet. The counts above change as guests reply.
                      </p>
                    );
                  })()}
                </div>
              </EventSummaryCard>
            );
          })}
        </ul>
      )}
      {canManage && unplanned.length > 0 && view !== "table" && (
        <section aria-labelledby="no-meals-heading" className="space-y-3">
          <h2 id="no-meals-heading" className="text-label-lg font-semibold">
            Events without meal choices
          </h2>
          {view !== "grid" ? (
            <CollectionView
              view={view}
              label="Events without meal choices"
              titleLabel="Event"
              headingLevel={3}
              testId="events-without-meals"
              columns={COLUMNS}
              hiddenColumns={columnMenu.hidden}
              items={unplannedItems}
            />
          ) : (
            <ul className="grid gap-4 md:grid-cols-2" data-testid="events-without-meals">
              {unplanned.map((event) => (
                <EventSummaryCard
                  key={event.id}
                  name={event.name}
                  localDate={event.localDate}
                  today={today}
                  status={{ tone: "neutral", label: "Not started" }}
                  primary={{ href: toEvent(event.id, "/meals"), label: "Set up meals" }}
                  links={[{ href: toEvent(event.id), label: "Event page" }]}
                />
              ))}
            </ul>
          )}
        </section>
      )}
    </PageTemplate>
  );
}
