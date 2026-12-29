import { chooseColumns } from "@/server/display/columns";
import type { Metadata } from "next";
import Link from "next/link";
import { CalendarDays, ListOrdered } from "lucide-react";
import { type CollectionColumn, CollectionView, DateTile } from "@/components/ui/collection-view";
import { ViewMenu } from "@/components/ui/view-menu";
import { formatEventDate, formatEventDateShort } from "@/domain/events/event";
import { kindLabel } from "@/features/timeline/format";
import { hasCapability, requireWorkspace } from "@/server/auth/workspace-guard";
import { loadEventLabels, loadTimelineCounts } from "@/server/timeline/queries";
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
  const [events, counts] = await Promise.all([
    loadEventLabels(access.wedding.id),
    loadTimelineCounts(access.wedding.id),
  ]);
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
          meta={
            <p className="flex flex-wrap items-center gap-x-6 text-body-sm text-ink-muted">
              {events.length > 0 && (
                <Link
                  href={`${base}/plan/day-of/agenda`}
                  className={`${link} inline-flex min-h-11 items-center`}
                >
                  Master agenda: every event on one page
                </Link>
              )}
              {hasCapability(access, "exports.create") && (
                <span className="inline-flex items-center">
                  <a
                    href={`${base}/plan/calendar.ics`}
                    download
                    className={`${link} inline-flex min-h-11 items-center`}
                  >
                    Download calendar (.ics)
                  </a>
                  <InfoNote label="About the calendar file">
                    A snapshot of your event dates and scheduled agenda items. Contacts and notes
                    are left out, and it will not update a calendar that already imported it.
                  </InfoNote>
                </span>
              )}
            </p>
          }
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
      {events.length > 0 && (
        <div className="flex justify-end">
          <div className="relative">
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
            const n = counts.get(event.id) ?? 0;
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
                  value: n === 0 ? "No agenda yet" : `${n} ${n === 1 ? "item" : "items"}`,
                  labelled: false,
                },
              ],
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
