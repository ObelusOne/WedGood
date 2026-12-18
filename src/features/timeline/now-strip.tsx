import { describeAgendaPosition, agendaPosition } from "@/domain/timeline/now";
import type { AgendaItem } from "@/domain/timeline/timeline";
import { instantToLocal } from "@/domain/timeline/zoned";
import { shortDayLabel, timeLabel, zoneName } from "@/features/timeline/format";

/**
 * Current timing for one event's agenda: what is underway, or what is next and how soon. It is a
 * snapshot of when the page was built, so it names that time and the zone rather than implying a
 * live clock. Shown first on the wedding-day agenda, the event's Agenda tab and check-in.
 */
export function NowStrip({
  items,
  timeZone,
  now = new Date(),
}: {
  items: readonly Pick<AgendaItem, "id" | "title" | "startsAt" | "endsAt" | "status">[];
  timeZone: string;
  now?: Date;
}) {
  const today = instantToLocal(now, timeZone).date;
  const text = describeAgendaPosition(agendaPosition(items, now), now, {
    time: (iso) => timeLabel(iso, timeZone),
    day: (iso) => shortDayLabel(iso, timeZone),
    sameDay: (iso) => instantToLocal(new Date(iso), timeZone).date === today,
  });
  return (
    <section
      aria-label="Current timing"
      data-testid="now-strip"
      className="space-y-0.5 rounded-card border border-border-hairline bg-surface px-4 py-3"
    >
      <p className="text-label-lg font-semibold">{text.headline}</p>
      <p className="text-body-sm text-ink-muted">
        {text.detail ? `${text.detail} ` : ""}
        <span className="whitespace-nowrap">
          As of {timeLabel(now.toISOString(), timeZone)} {zoneName(timeZone, now)}.
        </span>
      </p>
    </section>
  );
}
