import { cn } from "@/lib/cn";
import { HOW_WE_COUNT, describePlanningNumber, type EventDemand } from "@/domain/events/demand";
import { replySplit, type ReplyPart } from "@/domain/guests/dashboard-charts";
import { ReplyBar, ReplySwatch } from "@/features/guests/dashboard-charts";

/** Explains each word once, in plain language. Native disclosure: keyboard and screen-reader ready. */
export function HowWeCount() {
  return (
    <details className="text-body-md">
      <summary className="inline-flex min-h-11 cursor-pointer items-center font-semibold text-action-emphasis underline underline-offset-4">
        How we count
      </summary>
      <dl className="mt-2 space-y-2">
        {HOW_WE_COUNT.map((h) => (
          <div key={h.term}>
            <dt className="font-semibold">{h.term}</dt>
            <dd className="text-ink-muted">{h.meaning}</dd>
          </div>
        ))}
      </dl>
    </details>
  );
}

/** Shown instead of counts when the viewer may not read guest totals. */
export function TotalsHidden() {
  return (
    <p className="text-body-md text-ink-muted" data-testid="totals-hidden">
      Guest totals are shared only with the owner and partner. Ask the owner if you need them.
    </p>
  );
}

/**
 * The one place reply counts are drawn. Every page passes the same server-computed `EventDemand`, so
 * the numbers cannot drift apart. Unnamed plus-ones stay on their own line, never inside Attending.
 */
export function CountStrip({
  demand,
  eventName,
  capacity,
}: {
  demand: EventDemand;
  eventName: string;
  capacity?: number | null;
}) {
  // Each reply figure carries its part's swatch, so the figures are the bar's key (ADR-077).
  const main: [string, number, ReplyPart | null][] = [
    ["Invited", demand.invited, null],
    ["Attending", demand.yes, "attending"],
    ["Waiting", demand.waiting, "waiting"],
    // ADR-078: prepared, not sent; shown only when there are some.
    ...(demand.notSent > 0
      ? [["Not sent yet", demand.notSent, "notSent"] as [string, number, ReplyPart]]
      : []),
    ["Not attending", demand.no, "declined"],
  ];
  const split = replySplit(
    {
      attending: demand.yes,
      waiting: demand.waiting,
      notSent: demand.notSent,
      declined: demand.no,
    },
    null,
    capacity ?? null,
  );
  const over = capacity != null && demand.yes > capacity;
  const planOver = capacity != null && !over && demand.planningNumber > capacity;
  return (
    <div
      className="space-y-3 rounded-card border border-border-hairline bg-surface p-4 shadow-ambient-sm sm:p-5"
      data-testid="count-strip"
    >
      <dl
        className={cn(
          "grid grid-cols-2 gap-4",
          main.length > 4 ? "sm:grid-cols-3 lg:grid-cols-5" : "sm:grid-cols-4",
        )}
        aria-label={`Responses for ${eventName}`}
      >
        {main.map(([label, n, part]) => (
          <div key={label}>
            <dt className="flex items-center gap-1.5 text-label-lg text-ink-muted">
              {part && <ReplySwatch part={part} />}
              {label}
            </dt>
            <dd className="text-title tabular-nums">{n}</dd>
          </div>
        ))}
      </dl>
      {/* The same replies as one bar, on a scale that fits the room when it's known. */}
      {split && <ReplyBar split={split} eventName={eventName} />}
      <p className="text-body-md" data-testid="planning-number">
        {describePlanningNumber(demand)}
      </p>
      {over && (
        <p role="status" className="text-body-md text-danger">
          {demand.yes} guests are attending, which is more than the capacity of {capacity}.
        </p>
      )}
      {planOver && (
        <p role="status" className="text-body-md text-danger">
          The planning number of {demand.planningNumber} is more than the capacity of {capacity}.
        </p>
      )}
      <HowWeCount />
    </div>
  );
}
