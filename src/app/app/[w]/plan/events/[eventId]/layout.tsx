import type { ReactNode } from "react";
import { CalendarDays, ChevronDown, Users } from "lucide-react";
import { notFound } from "next/navigation";
import { NavRecord } from "@/components/shell/nav-record";
import { Badge } from "@/components/ui/badge";
import { TrayButton } from "@/components/ui/tray";
import { forEvent } from "@/domain/attention/attention";
import { formatEventDateMedium, formatEventDateShort } from "@/domain/events/event";
import { eventConflicts, eventDetailsSummary } from "@/domain/events/event-workspace";
import { CAPACITY_SOURCE_LABELS, capacityFit, effectiveCapacity } from "@/domain/events/location";
import { buildReplyStrip, replyByLabel } from "@/domain/home/reply-strip";
import { listTimeZones } from "@/domain/wedding/settings";
import { AttentionList } from "@/features/attention/attention-list";
import { RelatedTasks } from "@/features/plan/related-tasks";
import { loadTasks } from "@/server/plan/queries";
import { EventForm } from "@/features/events/event-forms";
import { CANVAS_TOOLS, EVENT_TABS } from "@/features/events/event-tab-list";
import { EventChooser, EventTabNav } from "@/features/events/event-tabs";
import { ZonedDate } from "@/features/events/zoned-date";
import { kindLabel, rangeLabel, zoneName } from "@/features/timeline/format";
import { loadAttention } from "@/server/attention/queries";
import { hasCapability, requireWorkspace } from "@/server/auth/workspace-guard";
import { loadEventDemand } from "@/server/events/demand";
import { loadEventLocations } from "@/server/events/location";
import { loadEventRecords } from "@/server/events/queries";
import { loadReplyDeadlines } from "@/server/events/reply-dates";
import { shuttlesEnabled } from "@/server/shuttles/flag";
import { loadEventLabels, loadTimeline } from "@/server/timeline/queries";
import { loadWeddingSettings } from "@/server/workspace/queries";
import { PageHeader } from "@/components/shell/page-template";
import { EventFrame } from "@/features/events/event-frame";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The event workspace (RD-05E): a compact header that keeps the event, its date and time, replies,
 * the planning number and any conflict in view, with the rest folded into Event details; then the
 * event and tool switcher, then the open tool. Each tool is a child route, so switching swaps only
 * the panel below. Server actions revalidate the whole workspace layout, so the header follows.
 */
export default async function EventLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ w: string; eventId: string }>;
}) {
  const { w, eventId } = await params;
  const access = await requireWorkspace(w);
  if (!UUID.test(eventId)) notFound();
  const wid = access.wedding.id;
  const base = `/app/${wid}`;
  const canManage = hasCapability(access, "guests.manage");

  const about = { kind: "event", id: eventId.toLowerCase() } as const;
  const [labels, records, demand, items, settings, locations, attention, replyDeadlines, todos] =
    await Promise.all([
      loadEventLabels(wid),
      // Capacity, planned attendance and planning settings are manager-only.
      canManage ? loadEventRecords(wid) : Promise.resolve([]),
      loadEventDemand(wid, {
        canManageGuests: canManage,
        shareGuestTotals: access.wedding.shareGuestTotals,
      }),
      loadTimeline(wid, eventId),
      loadWeddingSettings(wid),
      loadEventLocations(wid),
      loadAttention(access, access.wedding.timezone),
      // Invitations are owner and partner only (RLS); anyone else gets no dates.
      canManage ? loadReplyDeadlines(wid) : Promise.resolve(new Map<string, readonly string[]>()),
      loadTasks(wid, about),
    ]);
  const openTodos = todos.filter((t) => t.status === "open").length;
  const label = labels.find((e) => e.id === eventId);
  if (!label) notFound();
  const record = records.find((e) => e.id === eventId) ?? null;
  const counts = demand.byEvent.get(eventId) ?? null;
  const date = formatEventDateMedium(label.localDate);
  const tz = label.effectiveTimeZone;

  // The time frame is read from the agenda: its first start to its last end, in the event's zone.
  const scheduled = items.filter((i) => i.status === "scheduled");
  const first = scheduled[0];
  const lastEnd = scheduled.reduce<string | null>((latest, i) => {
    const end = i.endsAt ?? i.startsAt;
    return latest === null || Date.parse(end) > Date.parse(latest) ? end : latest;
  }, null);
  const timeFrame = first
    ? `${rangeLabel(first.startsAt, lastEnd === first.startsAt ? null : lastEnd, tz)} ${zoneName(tz, new Date(first.startsAt))}`
    : null;

  const place = locations.get(eventId) ?? null;
  const capacity = effectiveCapacity({
    eventCapacity: record?.capacity ?? null,
    eventKind: label.kind,
    venue: place
      ? {
          seatedCapacity: place.venue.seatedCapacity,
          ceremonyCapacity: place.venue.ceremonyCapacity,
          archived: place.venue.archived,
        }
      : null,
    space: place?.space
      ? { seatedCapacity: place.space.seatedCapacity, archived: place.space.archived }
      : null,
  });
  const planning = counts && counts.invited > 0 ? counts.planningNumber : null;
  const fit = capacityFit(planning, capacity);

  const replyRow = counts
    ? buildReplyStrip(
        [{ id: eventId, name: label.name, localDate: label.localDate, timeZone: tz }],
        demand.byEvent,
        replyDeadlines,
        new Date(),
      ).rows[0]
    : undefined;
  const replyBy = replyRow?.nextReplyBy && replyByLabel(replyRow) ? replyRow : null;
  const eventAttention = forEvent(attention.visible, eventId);

  const subtitle = [
    // Don't repeat the kind when the event is simply named after it.
    kindLabel(label.kind).toLowerCase() === label.name.toLowerCase() ? null : kindLabel(label.kind),
    record?.invitationsFinal ? "Guest list final" : null,
  ]
    .filter(Boolean)
    .join(" · ");

  // Kept in view: date and time, replies and the planning number, and anything in conflict. The
  // rest (where, planned attendance, to-dos) folds into Event details with a short summary.
  const conflicts = eventConflicts({
    fit,
    staleVenue: place?.venue.archived === true,
    staleSpace: place?.space?.archived === true,
  });
  const detailsSummary = eventDetailsSummary({
    venue: place?.venue.name ?? null,
    space: place?.space?.name ?? null,
    tentative: place !== null && !place.venue.booked,
    openTodos,
  });

  const details: { term: string; detail: ReactNode; testId: string }[] = [
    {
      term: "Venue",
      detail: place ? (
        <>
          {[place.venue.name, place.space?.name].filter(Boolean).join(" · ")}
          {!place.venue.booked && (
            <span className="block text-body-sm text-ink-muted">Tentative, not booked yet</span>
          )}
        </>
      ) : (
        <span className="text-ink-muted">Not chosen yet</span>
      ),
      testId: "fact-venue",
    },
    ...(record
      ? [
          {
            term: "Planned attendance",
            detail:
              record.targetAttendance !== null ? (
                String(record.targetAttendance)
              ) : (
                <span className="text-ink-muted">Not set</span>
              ),
            testId: "fact-target",
          },
        ]
      : []),
    ...(capacity !== null
      ? [
          {
            term: "Room for",
            detail: `${capacity.value} (${CAPACITY_SOURCE_LABELS[capacity.source]})`,
            testId: "fact-capacity",
          },
        ]
      : []),
  ];

  const tabs =
    shuttlesEnabled() && canManage
      ? [...EVENT_TABS, { segment: "shuttles", label: "Shuttles" }]
      : EVENT_TABS;

  // "Switch event" sits in the title row, beside the event it changes (ADR-080).
  const eventChooser = (
    <EventChooser
      base={base}
      eventId={eventId}
      tabs={tabs}
      events={labels.map((e) => ({
        id: e.id,
        name: e.name,
        date: formatEventDateShort(e.localDate),
      }))}
    />
  );

  // The one-line header on a canvas tool from 768px (RF-06C): name, date, time and replies.
  const slimLine = [
    date ?? "Date not set yet",
    timeFrame,
    counts && counts.invited > 0 ? `${counts.yes} attending of ${counts.invited} invited` : null,
  ]
    .filter(Boolean)
    .join(" · ");
  const slimHeader = (
    // The full header, mounted beside it for phones, names the trail.
    <header
      className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-0.5"
      data-testid="event-header-slim"
    >
      <h1 className="font-serif text-headline-sm wrap-anywhere">{label.name}</h1>
      <p className="text-body-sm text-ink-muted">{slimLine}</p>
      <div className="ml-auto self-center">{eventChooser}</div>
    </header>
  );

  return (
    <EventFrame
      canvasTools={hasCapability(access, "seating.manage") ? CANVAS_TOOLS : []}
      header={
        <>
          {/* The trail names this event instead of "Event details" (RF-01B). */}
          <NavRecord labels={{ [`plan/events/${eventId}`]: label.name }} />
          <PageHeader
            title={label.name}
            detail={subtitle || undefined}
            action={
              // Nothing at all for a member with one event who can't edit it.
              (labels.length > 1 || record) && (
                <>
                  {eventChooser}
                  {record && (
                    <TrayButton
                      label="Edit event"
                      variant="outline"
                      size="sm"
                      title="Edit event"
                      description={record.name}
                    >
                      <EventForm
                        workspaceId={wid}
                        event={{ id: record.id, version: record.version }}
                        initial={{
                          name: record.name,
                          kind: record.kind,
                          localDate: record.localDate ?? "",
                          targetAttendance:
                            record.targetAttendance === null ? "" : String(record.targetAttendance),
                          capacity: record.capacity === null ? "" : String(record.capacity),
                          planningBasis: record.planningBasis,
                          planOpenPlusOnes: record.planOpenPlusOnes ? "true" : "",
                          invitationsFinal: record.invitationsFinal ? "true" : "",
                          timeZone: record.timeZone ?? "",
                          startTime: record.startTime ?? "",
                        }}
                        submitLabel="Save event"
                        weddingZone={settings.timezone}
                        timeZones={listTimeZones()}
                        agenda={
                          first
                            ? {
                                count: scheduled.length,
                                title: first.title,
                                startsAt: first.startsAt,
                              }
                            : null
                        }
                      />
                    </TrayButton>
                  )}
                </>
              )
            }
          />
        </>
      }
      slimHeader={slimHeader}
      glance={
        <div className="space-y-3" data-testid="event-header">
          <ul className="space-y-1.5 text-body-md" aria-label="At a glance">
            <li className="flex items-start gap-2">
              <CalendarDays aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-ink-muted" />
              <span className="min-w-0 wrap-anywhere">
                <span className="sr-only">When: </span>
                <span data-testid="fact-date">{date ?? "Date not set yet"}</span>
                {" · "}
                <span data-testid="fact-time">
                  {timeFrame ?? <span className="text-ink-muted">Time set by the agenda</span>}
                </span>
              </span>
            </li>
            <li className="flex items-start gap-2">
              <Users aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-ink-muted" />
              <span className="min-w-0 wrap-anywhere">
                <span className="sr-only">Replies: </span>
                {!counts ? (
                  <span data-testid="fact-rsvps" className="text-ink-muted">
                    Totals not shared with you
                  </span>
                ) : counts.invited === 0 ? (
                  <span data-testid="fact-rsvps" className="text-ink-muted">
                    No one invited yet
                  </span>
                ) : (
                  <span data-testid="fact-rsvps">
                    {counts.yes} attending · {counts.waiting} waiting
                    {counts.notSent > 0 && ` · ${counts.notSent} not sent yet`} · {counts.no} not
                    attending
                    <span className="text-ink-muted">
                      {" "}
                      of {counts.invited} invited
                      {replyBy && (
                        <>
                          {" "}
                          · {replyByLabel(replyBy)}{" "}
                          <ZonedDate iso={replyBy.nextReplyBy!} timeZone={tz} month="short" />
                        </>
                      )}
                    </span>
                  </span>
                )}
                {counts && (
                  <span data-testid="fact-planning" className="mt-0.5 block">
                    Planning for {counts.planningNumber}{" "}
                    {counts.planningNumber === 1 ? "person" : "people"}
                    {capacity !== null && (
                      <span className="text-ink-muted">, room for {capacity.value}</span>
                    )}
                    {capacity !== null && planning !== null && fit.state === "fits" && (
                      <Badge tone="confirmed" className="ml-2 py-0 align-[1px]">
                        Fits
                      </Badge>
                    )}
                  </span>
                )}
              </span>
            </li>
          </ul>

          {conflicts.length > 0 && (
            <ul
              className="flex flex-wrap gap-2"
              aria-label="Conflicts"
              data-testid="event-conflicts"
            >
              {conflicts.map((c) => (
                <li key={c}>
                  <Badge tone="pending" sentence>
                    {c}
                  </Badge>
                </li>
              ))}
            </ul>
          )}

          {eventAttention.length > 0 && (
            <details
              className="rounded-control border border-border-hairline px-4"
              data-testid="event-attention"
            >
              <summary className="flex min-h-11 cursor-pointer items-center gap-2 font-semibold">
                <Badge tone="pending">{eventAttention.length}</Badge>
                {eventAttention.length === 1 ? "Thing needs attention" : "Things need attention"}
              </summary>
              <div className="pb-4">
                <AttentionList
                  items={eventAttention}
                  base={base}
                  workspaceId={wid}
                  actKinds={attention.actKinds}
                  testId="event-attention-list"
                />
              </div>
            </details>
          )}

          <details
            className="rounded-control border border-border-hairline px-4"
            data-testid="event-details"
          >
            <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 py-2 [&::-webkit-details-marker]:hidden">
              <span className="min-w-0">
                <span className="font-semibold">Event details</span>
                <span className="text-body-sm text-ink-muted"> · {detailsSummary}</span>
              </span>
              <ChevronDown aria-hidden="true" className="size-5 shrink-0" />
            </summary>
            <div className="space-y-4 pb-4">
              <dl className="grid grid-cols-1 gap-x-6 gap-y-3 min-[400px]:grid-cols-2 lg:grid-cols-3">
                {details.map((f) => (
                  <div key={f.term} className="min-w-0" data-testid={f.testId}>
                    <dt className="text-label-lg font-semibold text-ink-muted">{f.term}</dt>
                    <dd className="text-body-md wrap-anywhere">{f.detail}</dd>
                  </div>
                ))}
              </dl>
              <section aria-labelledby="event-todos-heading" data-testid="event-todos">
                <h2 id="event-todos-heading" className="mb-2 text-label-lg font-semibold">
                  {openTodos === 1 ? "To-do for this event" : "To-dos for this event"}
                </h2>
                <RelatedTasks
                  access={access}
                  about={about}
                  name={label.name}
                  group="Events"
                  showHeading={false}
                  tasks={todos}
                />
              </section>
            </div>
          </details>
        </div>
      }
      switcher={<EventTabNav base={base} eventId={eventId} eventName={label.name} tabs={tabs} />}
    >
      {children}
    </EventFrame>
  );
}
