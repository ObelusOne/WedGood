import type { AgendaItem } from "@/domain/timeline/timeline";
import { dayStrip } from "@/domain/timeline/digest";
import { timeLabel } from "@/features/timeline/format";
import { cn } from "@/lib/cn";

/**
 * One day of an agenda as a thin strip (ADR-080 amendment, 2026-12-30): each scheduled item a
 * block at its time and length, overlapping items in lanes, a moment with no end a short tick, and
 * an item with nobody in charge drawn as an outline. Hidden from screen readers: the timeline under
 * it says every time, length and who's in charge in words.
 */
export function DayStrip({ items, timeZone }: { items: readonly AgendaItem[]; timeZone: string }) {
  const { blocks, lanes } = dayStrip(items);
  if (blocks.length < 2) return null;
  const scheduled = items.filter((i) => i.status === "scheduled");
  const first = scheduled.reduce((a, b) =>
    Date.parse(b.startsAt) < Date.parse(a.startsAt) ? b : a,
  );
  const lastEnd = scheduled.reduce((latest, i) => {
    const e = i.endsAt ?? i.startsAt;
    return Date.parse(e) > Date.parse(latest) ? e : latest;
  }, first.startsAt);
  const anyUnassigned = blocks.some((b) => b.unassigned);
  return (
    <div aria-hidden="true" className="space-y-1" data-testid="day-strip">
      <div
        className="relative rounded-control bg-chart-track"
        style={{ height: `${lanes * 12 + (lanes + 1) * 3}px` }}
      >
        {blocks.map((b) => {
          // A moment is a 12px dot; a stretch is at least 6px. Both are kept inside the strip.
          const moment = b.width === 0;
          const size = moment ? 12 : 6;
          return (
            <span
              key={b.id}
              data-unassigned={b.unassigned || undefined}
              className={cn(
                "absolute h-3",
                moment ? "rounded-full" : "rounded-[3px]",
                b.unassigned ? "bg-surface ring-2 ring-inset ring-chart-bar" : "bg-chart-bar",
              )}
              style={{
                top: `${3 + b.lane * 15}px`,
                left: `calc(${b.left}% - ${(b.left / 100) * size}px)`,
                width: moment ? "12px" : `max(${b.width}%, 6px)`,
              }}
            />
          );
        })}
      </div>
      <div className="flex justify-between text-label-sm text-ink-muted tabular-nums">
        <span>{timeLabel(first.startsAt, timeZone)}</span>
        {anyUnassigned && (
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block size-3 rounded-full ring-2 ring-inset ring-chart-bar" />
            Nobody in charge yet
          </span>
        )}
        <span>{timeLabel(lastEnd, timeZone)}</span>
      </div>
    </div>
  );
}
