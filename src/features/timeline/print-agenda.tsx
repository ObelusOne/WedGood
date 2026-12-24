import { RichNoteContent } from "@/components/ui/rich-note-content";
import type { AgendaDay } from "@/domain/timeline/master";
import { dayLabel, endLabel, timeLabel, zoneName } from "@/features/timeline/format";
import type { TimelineRecord } from "@/server/timeline/queries";

export type PrintAgendaItem = TimelineRecord & { eventName?: string };

/**
 * The read-only, print-friendly agenda (agenda batch 2): one event's agenda on the coordinator
 * handoff, and every event's items merged on the master agenda. Times down the left, the item in
 * bold, then where, who is in charge, contact and notes. Each item stays whole across a page break.
 * `showEvent` names each item's event (master); `showZone` adds the zone to each time when events
 * run in different zones.
 */
export function PrintAgenda({
  days,
  memberName,
  vendorName,
  showEvent = false,
  showZone = false,
  testId,
}: {
  days: AgendaDay<PrintAgendaItem>[];
  memberName: ReadonlyMap<string, string>;
  vendorName: ReadonlyMap<string, string>;
  showEvent?: boolean;
  showZone?: boolean;
  testId?: string;
}) {
  return (
    <div className="space-y-8 print:space-y-6" data-testid={testId}>
      {days.map((day) => {
        const first = day.items[0]!;
        return (
          <section key={day.key} aria-labelledby={`print-day-${day.key}`} className="space-y-2">
            <h2
              id={`print-day-${day.key}`}
              className="font-serif text-headline-sm break-after-avoid"
            >
              {dayLabel(first.startsAt, first.timezone)}
            </h2>
            <ol className="border-t border-border-control">
              {day.items.map((item) => {
                const who = [
                  item.assigneeUserId ? memberName.get(item.assigneeUserId) : null,
                  item.vendorId ? vendorName.get(item.vendorId) : null,
                  item.responsibleLabel,
                ].filter((x): x is string => Boolean(x));
                const zone = showZone ? ` ${zoneName(item.timezone, new Date(item.startsAt))}` : "";
                return (
                  <li
                    key={item.id}
                    data-testid="print-agenda-item"
                    className="grid break-inside-avoid grid-cols-[5.25rem_minmax(0,1fr)] gap-x-3 border-b border-border-control py-3 text-body-md sm:grid-cols-[7rem_minmax(0,1fr)] sm:gap-x-4"
                  >
                    <p className="tabular-nums">
                      <time dateTime={item.startsAt} className="block font-semibold">
                        {timeLabel(item.startsAt, item.timezone)}
                        {zone}
                      </time>
                      {item.endsAt && (
                        <span className="block text-body-sm text-ink-muted print:text-ink">
                          to {endLabel(item.startsAt, item.endsAt, item.timezone)}
                        </span>
                      )}
                    </p>
                    <div className="min-w-0 space-y-0.5 [overflow-wrap:anywhere]">
                      {showEvent && item.eventName && (
                        <p className="text-label-md tracking-wide text-ink-muted uppercase print:text-ink">
                          {item.eventName}
                        </p>
                      )}
                      <h3 className="text-body-md font-semibold">{item.title}</h3>
                      <dl className="space-y-0.5 text-body-sm">
                        {item.location && (
                          <div>
                            <dt className="inline text-ink-muted print:text-ink">Where: </dt>
                            <dd className="inline">{item.location}</dd>
                          </div>
                        )}
                        <div>
                          <dt className="inline text-ink-muted print:text-ink">In charge: </dt>
                          <dd className="inline">
                            {who.length > 0 ? who.join(" · ") : "Unassigned"}
                          </dd>
                        </div>
                        {item.contact && (
                          <div>
                            <dt className="inline text-ink-muted print:text-ink">Contact: </dt>
                            <dd className="inline">{item.contact}</dd>
                          </div>
                        )}
                      </dl>
                      {item.notes && (
                        <RichNoteContent
                          value={item.notes}
                          className="text-body-sm text-ink-muted print:text-ink"
                        />
                      )}
                    </div>
                  </li>
                );
              })}
            </ol>
          </section>
        );
      })}
    </div>
  );
}
