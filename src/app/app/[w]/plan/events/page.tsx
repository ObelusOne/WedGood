import { chooseColumns } from "@/server/display/columns";
import type { Metadata } from "next";
import { PageHeader, PageTemplate } from "@/components/shell/page-template";
import { CalendarDays, MapPin, Users } from "lucide-react";
import { type BadgeTone } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import {
  type CollectionColumn,
  CollectionView,
  DateTile,
  type CollectionItem,
} from "@/components/ui/collection-view";
import { ViewMenu } from "@/components/ui/view-menu";
import { TrayButton } from "@/components/ui/tray";
import type { EventDemand } from "@/domain/events/demand";
import { todayInZone } from "@/domain/dates/date-only";
import { eventCountdown } from "@/domain/events/countdown";
import { formatEventDate, formatEventDateShort } from "@/domain/events/event";
import { MAX_EVENTS } from "@/domain/events/several";
import { eventsSummary } from "@/domain/events/span";
import { replySplit, type ReplyPart } from "@/domain/guests/dashboard-charts";
import { ReplyBar, ReplySwatch } from "@/features/guests/dashboard-charts";
import { listTimeZones } from "@/domain/wedding/settings";
import { AddSeveralEventsForm } from "@/features/events/add-several-events-form";
import { EventForm } from "@/features/events/event-forms";
import { EventSummaryCard } from "@/features/events/event-summary-card";
import { kindLabel } from "@/features/timeline/format";
import { hasCapability, requireWorkspace } from "@/server/auth/workspace-guard";
import { loadEventDemand } from "@/server/events/demand";
import { loadEventLocations } from "@/server/events/location";
import { loadEventLabels } from "@/server/timeline/queries";
import { pageView } from "@/server/display/view";
import { CollectionEmpty } from "@/components/ui/collection-empty";

export const metadata: Metadata = { title: "Events" };

/** Where the event's replies stand, in words; colour is never the only signal. */
function replyStatus(counts: EventDemand): { tone: BadgeTone; label: string } {
  if (counts.invited === 0) return { tone: "neutral", label: "No guests" };
  if (counts.waiting > 0) return { tone: "pending", label: `${counts.waiting} waiting` };
  if (counts.notSent > 0) return { tone: "neutral", label: `${counts.notSent} not sent yet` };
  return { tone: "confirmed", label: "All replied" };
}

/** Attending, still waiting (only when someone is) and the number to plan for. */
function guestLine(counts: EventDemand): string {
  return [
    `${counts.yes} attending`,
    counts.waiting > 0 ? `${counts.waiting} waiting` : null,
    counts.notSent > 0 ? `${counts.notSent} not sent yet` : null,
    `planning for ${counts.planningNumber}`,
  ]
    .filter(Boolean)
    .join(" · ");
}

/** Every wedding event as a card, like the Seating and Meals indexes; each opens the event page
 * and links straight to its seating and meals for people who can use them. */
export default async function EventsPage({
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
  const canManage = hasCapability(access, "guests.manage");
  const canSeat = hasCapability(access, "seating.manage");
  const today = todayInZone(access.wedding.timezone);
  const [events, demand, locations] = await Promise.all([
    loadEventLabels(wid),
    loadEventDemand(wid, {
      canManageGuests: canManage,
      shareGuestTotals: access.wedding.shareGuestTotals,
    }),
    loadEventLocations(wid),
  ]);
  const view = await pageView(wid, query, "grid");

  const eventColumns: CollectionColumn[] = [
    { key: "date", label: "Date" },
    { key: "venue", label: "Venue" },
    { key: "attending", label: "Attending", numeric: true },
    { key: "waiting", label: "Waiting", numeric: true },
    { key: "planning", label: "Planning for", numeric: true },
  ];
  const eventColumnsMenu = await chooseColumns(wid, "events", eventColumns);
  return (
    <PageTemplate
      kind={view === "table" ? "canvas" : "list"}
      header={
        <PageHeader
          title="Events"
          detail="Each event’s venue, guests, meals, seating, agenda and budget."
          action={
            canManage && (
              <>
                {events.length < MAX_EVENTS && (
                  <TrayButton
                    label="Add several events"
                    variant="outline"
                    title="Add several events"
                    openOnParam="several"
                    description="Choose from the usual ones or type your own. Dates are optional; add the details on each event's page."
                  >
                    <AddSeveralEventsForm
                      workspaceId={wid}
                      existing={events.map((event) => event.name)}
                    />
                  </TrayButton>
                )}
                <TrayButton
                  label="Add an event"
                  title="Add an event"
                  openOnParam="add"
                  description="Such as your ceremony or reception. Guests are invited to each event separately."
                >
                  <EventForm
                    workspaceId={wid}
                    submitLabel="Add event"
                    weddingZone={access.wedding.timezone}
                    timeZones={listTimeZones()}
                  />
                </TrayButton>
              </>
            )
          }
        />
      }
    >
      {events.length === 0 ? (
        <CollectionEmpty
          kind="none"
          title="No events yet"
          help={
            canManage
              ? "Add your first event, such as the ceremony or reception, to start inviting guests."
              : "The ceremony, reception and other events your planners add will appear here."
          }
          action={
            canManage && (
              <ButtonLink href={`${base}/plan/events?add=1`} variant="outline">
                Add your first event
              </ButtonLink>
            )
          }
        />
      ) : (
        <section aria-label="Your events" className="space-y-3">
          {/* What the events add up to, beside the view (which had a row of its own). */}
          <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
            <p className="text-body-md text-ink-muted" data-testid="events-summary-line">
              {eventsSummary(events.map((e) => e.localDate))}
            </p>
            {/* Stays at the end when the row wraps: its panel hangs from the button's end. */}
            <div className="relative ml-auto">
              <ViewMenu
                placement="auto"
                label="Events view"
                path={`${base}/plan/events`}
                query={query}
                view={view}
                columns={eventColumnsMenu}
                titleLabel="Event"
              />
            </div>
          </div>
          {view === "grid" ? (
            <ul className="grid gap-4 md:grid-cols-2" data-testid="events-index">
              {events.map((event) => {
                const counts = demand.byEvent.get(event.id);
                const place = locations.get(event.id);
                const eventPath = `${base}/plan/events/${event.id}`;
                const links = [
                  ...(canSeat ? [{ href: `${eventPath}/seating`, label: "Seating" }] : []),
                  ...(demand.visible ? [{ href: `${eventPath}/meals`, label: "Meals" }] : []),
                ];
                return (
                  <EventSummaryCard
                    key={event.id}
                    name={event.name}
                    kind={kindLabel(event.kind)}
                    localDate={event.localDate}
                    today={today}
                    status={counts ? replyStatus(counts) : null}
                    primary={{ href: eventPath, label: "Open the event page" }}
                    links={links}
                  >
                    <ul className="space-y-1.5 text-body-md">
                      <li className="flex items-start gap-2">
                        <MapPin
                          aria-hidden="true"
                          className="mt-0.5 size-4 shrink-0 text-ink-muted"
                        />
                        <span className="sr-only">Venue: </span>
                        <span className={place ? "wrap-anywhere" : "text-ink-muted"}>
                          {place
                            ? [place.venue.name, place.space?.name].filter(Boolean).join(" · ") +
                              (place.venue.booked ? "" : " (tentative)")
                            : "Venue not chosen yet"}
                        </span>
                      </li>
                      {counts && counts.invited === 0 && (
                        <li className="flex items-start gap-2" data-testid="event-card-counts">
                          <Users
                            aria-hidden="true"
                            className="mt-0.5 size-4 shrink-0 text-ink-muted"
                          />
                          <span className="sr-only">Guests: </span>
                          <span className="text-ink-muted">No guests invited yet</span>
                        </li>
                      )}
                    </ul>
                    {counts && counts.invited > 0 && (
                      <EventReplies name={event.name} counts={counts} />
                    )}
                  </EventSummaryCard>
                );
              })}
            </ul>
          ) : (
            <CollectionView
              view={view}
              label="Events"
              titleLabel="Event"
              testId="events-index"
              sorting={{ path: `${base}/plan/events`, query }}
              columns={eventColumns}
              hiddenColumns={eventColumnsMenu.hidden}
              items={events.map((event): CollectionItem => {
                const counts = demand.byEvent.get(event.id);
                const place = locations.get(event.id);
                const eventPath = `${base}/plan/events/${event.id}`;
                const status = counts ? replyStatus(counts) : null;
                const kind = kindLabel(event.kind);
                return {
                  key: event.id,
                  title: event.name,
                  href: eventPath,
                  visual: <DateTile localDate={event.localDate} />,
                  subtitle: kind.toLowerCase() !== event.name.toLowerCase() ? kind : null,
                  status: status ? [status] : [],
                  fields: [
                    {
                      key: "date",
                      icon: CalendarDays,
                      sort: event.localDate,
                      tableValue: formatEventDateShort(event.localDate) ?? "To be decided",
                      value: [
                        formatEventDate(event.localDate) ?? "Date to be decided",
                        eventCountdown(event.localDate, today),
                      ]
                        .filter(Boolean)
                        .join(" · "),
                    },
                    {
                      key: "venue",
                      icon: MapPin,
                      value: place
                        ? [place.venue.name, place.space?.name].filter(Boolean).join(" · ") +
                          (place.venue.booked ? "" : " (tentative)")
                        : "Not chosen yet",
                    },
                    {
                      key: "guests",
                      icon: Users,
                      value: counts ? guestLine(counts) : null,
                      testId: "event-card-counts",
                    },
                    { key: "attending", value: counts?.yes ?? null, tableOnly: true },
                    { key: "waiting", value: counts?.waiting ?? null, tableOnly: true },
                    { key: "planning", value: counts?.planningNumber ?? null, tableOnly: true },
                  ],
                  actions: (
                    <>
                      {canSeat && (
                        <ButtonLink href={`${eventPath}/seating`} variant="quiet" size="sm">
                          Seating<span className="sr-only"> for {event.name}</span>
                        </ButtonLink>
                      )}
                      {demand.visible && (
                        <ButtonLink href={`${eventPath}/meals`} variant="quiet" size="sm">
                          Meals<span className="sr-only"> for {event.name}</span>
                        </ButtonLink>
                      )}
                    </>
                  ),
                };
              })}
            />
          )}
        </section>
      )}
    </PageTemplate>
  );
}

/**
 * Replies at one event as the Guests dashboard draws them (ADR-077): one bar of attending, waiting,
 * not sent yet and declined, with every part printed beside its swatch, then the number to plan
 * for. No room marker here: the event page holds the capacity and its source.
 */
function EventReplies({ name, counts }: { name: string; counts: EventDemand }) {
  const split = replySplit(
    {
      attending: counts.yes,
      waiting: counts.waiting,
      notSent: counts.notSent,
      declined: counts.no,
    },
    null,
    null,
  );
  if (!split) return null;
  const parts: { key: ReplyPart; label: string; count: number }[] = [
    { key: "attending", label: "attending", count: counts.yes },
    { key: "waiting", label: "waiting", count: counts.waiting },
    { key: "notSent", label: "not sent yet", count: counts.notSent },
    { key: "declined", label: "declined", count: counts.no },
  ];
  return (
    <div className="space-y-2" data-testid="event-card-counts">
      <ReplyBar split={split} eventName={name} />
      <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-body-sm">
        <span className="sr-only">Guests: </span>
        {parts
          .filter((p) => p.count > 0 || p.key === "attending")
          .map((p) => (
            <span key={p.key} className="inline-flex items-center gap-1.5">
              <ReplySwatch part={p.key} />
              <span className="font-semibold text-ink tabular-nums">{p.count}</span>
              <span className="text-ink-muted">{p.label}</span>
              <span className="sr-only">,</span>
            </span>
          ))}
        <span className="inline-flex items-center gap-1.5">
          <Users aria-hidden="true" className="size-4 shrink-0 text-ink-muted" />
          <span className="text-ink-muted">planning for</span>
          <span className="font-semibold text-ink tabular-nums">{counts.planningNumber}</span>
        </span>
      </p>
    </div>
  );
}
