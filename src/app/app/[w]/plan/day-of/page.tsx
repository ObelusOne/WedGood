import { chooseColumns } from "@/server/display/columns";
import type { Metadata } from "next";
import Link from "next/link";
import { CalendarDays, CircleAlert, ListOrdered } from "lucide-react";
import { type CollectionColumn, CollectionView, DateTile } from "@/components/ui/collection-view";
import { ViewMenu } from "@/components/ui/view-menu";
import { formatEventDate, formatEventDateShort } from "@/domain/events/event";
import { kindLabel, rangeLabel, timeLabel } from "@/features/timeline/format";
import { agendaDigest, type AgendaDigest } from "@/domain/timeline/digest";
import { hasCapability, requireWorkspace } from "@/server/auth/workspace-guard";
import {
  loadEventLabels,
  loadWeddingTimeline,
  type TimelineRecord,
} from "@/server/timeline/queries";
import { pageView } from "@/server/display/view";
import { PageHeader, PageTemplate } from "@/components/shell/page-template";
import { CollectionEmpty } from "@/components/ui/collection-empty";
import { ButtonLink } from "@/components/ui/button";
import { InfoNote } from "@/components/ui/info-note";

export const metadata: Metadata = { title: "Wedding day" };

const link = "font-semibold text-action-emphasis underline underline-offset-4";

export default async function DayOfIndexPage({
  params,
  searchParams,
}: {
  params: Promise<{ w: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const access = await requireWorkspace((await params).w);
  const query = await searchParams;
  const view = await pageView(access.wedding.id, query, "list");
  const base = `/app/${access.wedding.id}`;
  // Events are added from the Events page's tray, which needs guest access (as there).
  const canAddEvent = hasCapability(access, "guests.manage");
  const [events, timeline] = await Promise.all([
    loadEventLabels(access.wedding.id),
    loadWeddingTimeline(access.wedding.id),
  ]);
  // Each event's agenda at a glance: when it runs, the first few items and what needs a look.
  const byEvent = new Map<string, TimelineRecord[]>();
  for (const item of timeline)
    byEvent.set(item.eventId, [...(byEvent.get(item.eventId) ?? []), item]);
  const digests = new Map(events.map((e) => [e.id, agendaDigest(byEvent.get(e.id) ?? [])]));
  const canExport = hasCapability(access, "exports.create");
  const dayOfColumns: CollectionColumn[] = [
    { key: "date", label: "Date" },
    { key: "items", label: "Agenda" },
  ];
  const dayOfColumnsMenu = await chooseColumns(access.wedding.id, "day-of", dayOfColumns);
  return (
    <PageTemplate
      kind={view === "table" ? "canvas" : "list"}
      header={
        <PageHeader
          title="Wedding day"
          detail="An ordered agenda for each event, with who is in charge and how to reach them. Choose an event to build or print it, or print every event together."
        />
      }
    >
      {events.length === 0 && (
        <CollectionEmpty
          kind="none"
          title="No events to plan yet"
          help={
            canAddEvent
              ? "Add an event first, such as your ceremony or reception, then build its agenda."
              : "Each event's agenda appears here once the owner or a partner adds the event."
          }
          action={
            canAddEvent && (
              <ButtonLink href={`${base}/plan/events?add=1`} variant="outline">
                Add an event
              </ButtonLink>
            )
          }
        />
      )}
      {(events.length > 0 || canExport) && (
        // One toolbar: the wedding-wide agenda and calendar, then the view (it had a row of its own).
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
          <p className="flex flex-wrap items-center gap-x-6 text-body-sm text-ink-muted">
            {events.length > 0 && (
              <Link
                href={`${base}/plan/day-of/agenda`}
                className={`${link} inline-flex min-h-11 items-center`}
              >
                Master agenda: every event on one page
              </Link>
            )}
            {canExport && (
              <span className="inline-flex items-center">
                <a
                  href={`${base}/plan/calendar.ics`}
                  download
                  className={`${link} inline-flex min-h-11 items-center`}
                >
                  Download calendar (.ics)
                </a>
                <InfoNote label="About the calendar file">
                  A snapshot of your event dates and scheduled agenda items. Contacts and notes are
                  left out, and it will not update a calendar that already imported it.
                </InfoNote>
              </span>
            )}
          </p>
          {events.length > 0 && (
            // Stays at the end when the row wraps: its panel hangs from the button's end.
            <div className="relative ml-auto">
              <ViewMenu
                placement="auto"
                label="Wedding day view"
                path={`${base}/plan/day-of`}
                query={query}
                view={view}
                columns={dayOfColumnsMenu}
                titleLabel="Event"
              />
            </div>
          )}
        </div>
      )}
      {events.length > 0 && (
        <CollectionView
          view={view}
          label="Event agendas"
          titleLabel="Event"
          testId="agenda-collection"
          sorting={{ path: `${base}/plan/day-of`, query }}
          columns={dayOfColumns}
          hiddenColumns={dayOfColumnsMenu.hidden}
          items={events.map((event) => {
            const digest = digests.get(event.id)!;
            const n = digest.count;
            const zone = event.effectiveTimeZone;
            const kind = kindLabel(event.kind);
            return {
              key: event.id,
              title: event.name,
              href: `${base}/plan/day-of/${event.id}`,
              visual: <DateTile localDate={event.localDate} />,
              subtitle: kind.toLowerCase() === event.name.toLowerCase() ? null : kind,
              fields: [
                {
                  key: "date",
                  icon: CalendarDays,
                  sort: event.localDate,
                  value: formatEventDate(event.localDate) ?? "Date to be decided",
                  tableValue: formatEventDateShort(event.localDate) ?? "To be decided",
                },
                {
                  key: "items",
                  icon: ListOrdered,
                  sort: n,
                  value:
                    n === 0
                      ? "No agenda yet"
                      : [
                          `${n} ${n === 1 ? "item" : "items"}`,
                          digest.span && rangeLabel(digest.span.startsAt, digest.span.endsAt, zone),
                          digest.cancelled > 0 && `${digest.cancelled} cancelled`,
                        ]
                          .filter(Boolean)
                          .join(" · "),
                  labelled: false,
                },
              ],
              details: n > 0 ? <AgendaPreview digest={digest} zone={zone} /> : undefined,
              actions: (
                <Link
                  href={`${base}/plan/day-of/${event.id}`}
                  className={`${link} inline-flex min-h-11 items-center`}
                >
                  Open the agenda<span className="sr-only"> for {event.name}</span>
                </Link>
              ),
            };
          })}
        />
      )}
    </PageTemplate>
  );
}

/**
 * The first few items of one event's agenda, with their times in the event's zone, then anything
 * that needs a look: an item with nobody in charge, or two needing the same person or vendor at
 * once. The full agenda is one tap away.
 */
function AgendaPreview({ digest, zone }: { digest: AgendaDigest<TimelineRecord>; zone: string }) {
  const flags = [
    digest.unassigned > 0 &&
      `${digest.unassigned} ${digest.unassigned === 1 ? "item has" : "items have"} nobody in charge`,
    digest.overlaps > 0 &&
      `${digest.overlaps} ${digest.overlaps === 1 ? "overlap needs" : "overlaps need"} the same person or vendor`,
  ].filter((f): f is string => typeof f === "string");
  return (
    <div className="space-y-1.5" data-testid="agenda-preview">
      <ol className="space-y-0.5 border-l-2 border-border-hairline pl-3">
        {digest.first.map((item) => (
          <li key={item.id} className="grid grid-cols-[4.75rem_minmax(0,1fr)] gap-x-2">
            <time dateTime={item.startsAt} className="text-ink-muted tabular-nums">
              {timeLabel(item.startsAt, zone)}
            </time>
            <span className="min-w-0 text-ink wrap-anywhere">{item.title}</span>
          </li>
        ))}
        {digest.more > 0 && <li className="text-ink-muted">and {digest.more} more</li>}
      </ol>
      {flags.map((f) => (
        <p key={f} className="flex items-start gap-1.5 font-semibold text-status-pending-fg">
          <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          {f}
        </p>
      ))}
    </div>
  );
}
