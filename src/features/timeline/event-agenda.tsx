import { RichNoteContent } from "@/components/ui/rich-note-content";
import { randomUUID } from "node:crypto";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { CollectionEmpty } from "@/components/ui/collection-empty";
import { TrayButton } from "@/components/ui/tray";
import { cn } from "@/lib/cn";
import { DayStrip } from "@/features/timeline/day-strip";
import { durationLabel } from "@/domain/timeline/digest";
import { findResourceConflicts, itemToFormValues } from "@/domain/timeline/timeline";
import { agendaPosition } from "@/domain/timeline/now";
import { groupAgendaByDay } from "@/domain/timeline/master";
import { NowStrip } from "@/features/timeline/now-strip";
import {
  AgendaItemForm,
  DeleteAgendaItemForm,
  QuickAddForm,
} from "@/features/timeline/agenda-forms";
import {
  dayLabel,
  endLabel,
  kindLabel,
  shortDateLabel,
  timeLabel,
  zoneName,
} from "@/features/timeline/format";
import { hasCapability, type WorkspaceAccess } from "@/server/auth/workspace-guard";
import { vendorLabel } from "@/domain/events/vendors";
import { loadAgendaVendorOptions, loadEventVendorData } from "@/server/events/vendors";
import { checkInEnabled } from "@/server/checkin/flag";
import { loadAssigneeOptions } from "@/server/plan/queries";
import { loadEventLabels, loadTimeline } from "@/server/timeline/queries";
import { loadWeddingSettings } from "@/server/workspace/queries";
import { PageHeader, PageTemplate } from "@/components/shell/page-template";

const link = "font-semibold text-action-emphasis underline underline-offset-4";

/**
 * One event's agenda: a one-line quick add, then every item by day as a vertical timeline, each
 * with its full form in a tray (RF-07D). Shown on the wedding-day timeline ("page", with its own
 * heading) and as the event page's Agenda tab ("tab", under the event's header).
 */
export async function EventAgenda({
  access,
  eventId,
  variant,
}: {
  access: WorkspaceAccess;
  eventId: string;
  variant: "page" | "tab";
}) {
  const wid = access.wedding.id;
  const base = `/app/${wid}`;
  const canEdit = hasCapability(access, "plan.edit");
  const [events, items, members, settings, vendorData] = await Promise.all([
    loadEventLabels(wid),
    loadTimeline(wid, eventId),
    loadAssigneeOptions(wid),
    loadWeddingSettings(wid),
    loadEventVendorData(wid),
  ]);
  const agendaVendors = await loadAgendaVendorOptions(
    wid,
    eventId,
    items.flatMap((i) => (i.vendorId ? [i.vendorId] : [])),
  );
  const event = events.find((e) => e.id === eventId);
  if (!event) notFound();

  const tz = event.effectiveTimeZone;
  // Abbreviations such as EDT depend on the date, so name the zone as it is on the agenda's first day.
  const zoneAt = items[0] ? new Date(items[0].startsAt) : undefined;
  const memberName = new Map(members.map((m) => [m.userId, m.label]));
  const vendorName = agendaVendors.names;
  const memberOptions = members.map((m) => ({ id: m.userId, label: m.label }));
  const vendorOptions = { atEvent: agendaVendors.atEvent, others: agendaVendors.others };
  const atThisEvent = vendorData.vendors.filter((v) =>
    (vendorData.byEvent.get(eventId) ?? []).includes(v.id),
  );
  const now = new Date();
  const position = agendaPosition(items, now);
  const underway = new Set(position.kind === "during" ? position.current.map((i) => i.id) : []);
  const conflicts = findResourceConflicts(items);
  const conflictFor = (id: string) =>
    conflicts
      .filter((c) => c.aId === id || c.bId === id)
      .map(
        (c) => items.find((i) => i.id === (c.aId === id ? c.bId : c.aId))?.title ?? "another item",
      );
  const sharedWord = {
    person: "the same team member",
    vendor: "the same vendor",
    responsible: "the same person",
  };

  const days = groupAgendaByDay(items).map((d) => ({
    ...d,
    label: dayLabel(d.items[0]!.startsAt, d.items[0]!.timezone),
  }));
  const defaultDate = event.localDate ?? settings.date ?? "";

  const zoneLine: ReactNode = (
    <p className="text-body-md text-ink-muted">
      {kindLabel(event.kind)} agenda · times are local to {tz.replaceAll("_", " ")} (
      {zoneName(tz, zoneAt)}){event.timeZone ? ", this event's own zone" : ""}.
    </p>
  );
  const toolLinks: ReactNode = (
    <p className="flex flex-wrap items-center gap-x-6 gap-y-1">
      {checkInEnabled() && (
        <ButtonLink
          href={`${base}/plan/day-of/${event.id}/check-in`}
          variant="primary"
          size="sm"
          className="min-h-11"
        >
          Check-in on the day
        </ButtonLink>
      )}
      <Link
        href={`${base}/plan/day-of/${event.id}/handoff`}
        className={`${link} inline-flex min-h-11 items-center`}
      >
        Printable coordinator handoff
      </Link>
      <Link href={`${base}/plan/day-of`} className={`${link} inline-flex min-h-11 items-center`}>
        {variant === "page" ? "All events" : "Wedding day timeline"}
      </Link>
    </p>
  );
  const vendorsLine: ReactNode = atThisEvent.length > 0 && (
    <p className="text-body-md text-ink-muted" data-testid="agenda-vendors">
      Vendors at this event:{" "}
      {atThisEvent.map((v, i) => (
        <span key={v.id}>
          {i > 0 && ", "}
          {vendorLabel(v)}
        </span>
      ))}
      .{" "}
      <Link href={`${base}/plan/events/${eventId}/vendors`} className={link}>
        Change on the event page
      </Link>
    </p>
  );

  const blank = {
    title: "",
    date: defaultDate,
    startTime: "",
    endDate: "",
    endTime: "",
    location: "",
    responsibleLabel: "",
    contact: "",
    notes: "",
    assignee: "",
    vendor: "",
    status: "scheduled",
  };
  const quickDay = defaultDate ? shortDateLabel(defaultDate) : null;

  // RF-07D: a one-line quick add first, with the full form a tray away; then the day as a vertical
  // timeline, times down the left. Each entry's full form opens in a tray from its Edit button.
  const adder: ReactNode = canEdit && (
    <section aria-labelledby="add-heading" className="space-y-2" data-testid="agenda-add">
      <div className="flex flex-wrap items-center justify-between gap-x-3">
        <h2 id="add-heading" className="text-title">
          Add to the agenda
        </h2>
        <TrayButton
          label="Add with details"
          triggerStyle="link"
          title="Add to the agenda"
          description={`Times in ${zoneName(tz, zoneAt)}`}
        >
          <AgendaItemForm
            mode="create"
            members={memberOptions}
            vendors={vendorOptions}
            timezoneLabel={zoneName(tz, zoneAt)}
            defaults={blank}
            hidden={{ workspaceId: wid, eventId: event.id, idempotencyKey: randomUUID() }}
          />
        </TrayButton>
      </div>
      <QuickAddForm
        workspaceId={wid}
        eventId={event.id}
        date={defaultDate || null}
        dayLabel={quickDay}
        initialKey={randomUUID()}
      />
    </section>
  );

  const body = (
    <>
      {adder}

      {items.length === 0 && (
        <CollectionEmpty
          kind="none"
          headingLevel={2}
          title="Nothing on this agenda yet"
          testId="agenda-empty"
          help={
            canEdit
              ? "Add the first moment, such as guest arrival or the ceremony."
              : "The agenda appears here once the couple adds it."
          }
        />
      )}

      {days.map((day) => (
        <section key={day.key} aria-labelledby={`day-${day.key}`} className="space-y-3">
          <h2 id={`day-${day.key}`} className="text-title">
            {day.label}
          </h2>
          {/* The day's shape at a glance: when things happen, how long, what overlaps. */}
          <DayStrip items={day.items} timeZone={tz} />
          <ol className="space-y-0" data-testid="agenda-timeline">
            {day.items.map((item, index) => {
              const clashes = conflictFor(item.id);
              const clash = conflicts.find((c) => c.aId === item.id || c.bId === item.id);
              const who = [
                item.assigneeUserId ? memberName.get(item.assigneeUserId) : null,
                item.vendorId ? vendorName.get(item.vendorId) : null,
                item.responsibleLabel,
              ].filter((x): x is string => Boolean(x));
              const cancelled = item.status === "cancelled";
              const last = index === day.items.length - 1;
              return (
                <li
                  key={item.id}
                  className="grid grid-cols-[4.75rem_minmax(0,1fr)] gap-x-3 sm:grid-cols-[6rem_minmax(0,1fr)] sm:gap-x-4"
                  data-testid="agenda-entry"
                >
                  <p className="pt-0.5 text-right tabular-nums">
                    <time
                      dateTime={item.startsAt}
                      className={cn(
                        "block text-label-lg font-semibold",
                        cancelled && "line-through",
                      )}
                    >
                      {timeLabel(item.startsAt, item.timezone)}
                    </time>
                    {item.endsAt && (
                      <span className="block text-body-sm text-ink-muted">
                        to {endLabel(item.startsAt, item.endsAt, item.timezone)}
                      </span>
                    )}
                    {durationLabel(item.startsAt, item.endsAt) && (
                      <span className="block text-body-sm text-ink-muted">
                        {durationLabel(item.startsAt, item.endsAt)}
                      </span>
                    )}
                  </p>
                  <div
                    className={cn(
                      "relative min-w-0 space-y-1.5 border-l border-border-hairline pl-5",
                      last ? "pb-2" : "pb-6",
                    )}
                  >
                    <span
                      aria-hidden="true"
                      className={cn(
                        "absolute top-1.5 -left-[5px] size-[9px] rounded-full",
                        underway.has(item.id)
                          ? "bg-action-secondary"
                          : cancelled
                            ? "border border-border-control bg-surface"
                            : "bg-action-emphasis",
                      )}
                    />
                    <div className="flex flex-wrap items-start justify-between gap-x-3">
                      <h3
                        className={cn(
                          "min-w-0 text-body-md font-semibold wrap-anywhere",
                          cancelled && "text-ink-muted line-through",
                        )}
                      >
                        {item.title}
                      </h3>
                      {canEdit && (
                        <TrayButton
                          label="Edit"
                          ariaLabel={`Edit ${item.title}`}
                          triggerStyle="link"
                          title={`Edit ${item.title}`}
                          description={`Times in ${zoneName(item.timezone, new Date(item.startsAt))}`}
                          className="-my-2"
                        >
                          <div className="space-y-6">
                            <AgendaItemForm
                              mode="edit"
                              members={memberOptions}
                              vendors={vendorOptions}
                              timezoneLabel={zoneName(item.timezone, new Date(item.startsAt))}
                              defaults={itemToFormValues(item)}
                              hidden={{
                                workspaceId: wid,
                                itemId: item.id,
                                version: String(item.version),
                              }}
                            />
                            <DeleteAgendaItemForm
                              workspaceId={wid}
                              itemId={item.id}
                              version={item.version}
                            />
                          </div>
                        </TrayButton>
                      )}
                    </div>
                    {(cancelled || underway.has(item.id)) && (
                      <p className="flex flex-wrap gap-2">
                        {cancelled && <Badge tone="neutral">Cancelled</Badge>}
                        {underway.has(item.id) && <Badge tone="confirmed">Happening now</Badge>}
                      </p>
                    )}
                    <dl className="space-y-0.5 text-body-sm text-ink-muted [overflow-wrap:anywhere]">
                      {item.location && (
                        <div>
                          <dt className="sr-only">Where</dt>
                          <dd>{item.location}</dd>
                        </div>
                      )}
                      {who.length > 0 ? (
                        <div>
                          <dt className="inline">In charge: </dt>
                          <dd className="inline text-ink">{who.join(" · ")}</dd>
                        </div>
                      ) : (
                        !cancelled && (
                          // The same rule as the Wedding day index: a member, a vendor or a name.
                          <div data-testid="agenda-unassigned">
                            <dt className="sr-only">In charge</dt>
                            <dd className="font-semibold text-status-pending-fg">
                              Nobody in charge yet
                            </dd>
                          </div>
                        )
                      )}
                      {item.contact && (
                        <div>
                          <dt className="inline">Contact: </dt>
                          <dd className="inline text-ink">{item.contact}</dd>
                        </div>
                      )}
                      {item.notes && (
                        <dd>
                          <RichNoteContent value={item.notes} />
                        </dd>
                      )}
                    </dl>
                    {clash && (
                      <p className="text-body-sm text-ink-muted" role="note">
                        <strong className="text-ink">Heads up:</strong> this overlaps{" "}
                        {clashes.join(", ")} and needs {sharedWord[clash.shared]} at the same time.
                        Overlaps are fine when that is intended.
                      </p>
                    )}
                  </div>
                </li>
              );
            })}
          </ol>
        </section>
      ))}
    </>
  );

  if (variant === "page") {
    return (
      <PageTemplate
        kind="reading"
        header={
          <PageHeader
            title={event.name}
            meta={
              <>
                <NowStrip items={items} timeZone={tz} now={now} />
                {toolLinks}
                {zoneLine}
                {vendorsLine}
              </>
            }
          />
        }
      >
        {body}
      </PageTemplate>
    );
  }

  return (
    <div className="max-w-3xl space-y-6">
      <header className="space-y-2">
        <h2 className="text-title">Agenda</h2>
        <NowStrip items={items} timeZone={tz} now={now} />
        {toolLinks}
        {zoneLine}
      </header>
      {body}
    </div>
  );
}
