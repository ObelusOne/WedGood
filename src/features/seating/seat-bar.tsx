import { CircleAlert } from "lucide-react";
import type { SeatPart } from "@/domain/seating/progress";
import { cn } from "@/lib/cn";

/**
 * Every chair at a chart's tables as one bar (ADR-080 amendment, 2026-12-30), in the reply
 * colours (ADR-077): confirmed, tentative (seated, no answer yet), declined guests still holding a
 * chair (ADR-070) and open seats as an outline. The bar is hidden from screen readers; the key
 * prints every count, and attending guests without a seat are called out.
 */

const FILL: Record<SeatPart, string> = {
  confirmed: "bg-chart-attending",
  tentative: "bg-chart-waiting",
  declined: "bg-chart-declined",
  open: "bg-surface ring-1 ring-inset ring-border-control",
};

/** The key's words when the counts are in a sentence beside the bar. */
const KEY_LABEL: Record<SeatPart, string> = {
  confirmed: "Confirmed",
  tentative: "Tentative",
  declined: "Declined, holding a chair",
  open: "Open",
};

const LABEL: Record<SeatPart, string> = {
  confirmed: "confirmed",
  tentative: "tentative",
  declined: "declined, still holding a chair",
  open: "open",
};

export function SeatBar({
  parts,
  scale,
  toSeat,
  counts = true,
}: {
  parts: { key: SeatPart; count: number }[];
  scale: number;
  /** Attending guests without a seat yet. */
  toSeat: number;
  /**
   * Print each count in the key. Off where a sentence beside the bar already says every number
   * (the chart's counts line), so the key names the colours only.
   */
  counts?: boolean;
}) {
  const shown = parts.filter((p) => p.count > 0);
  const pct = (n: number) => (scale > 0 ? (n / scale) * 100 : 0);
  return (
    <div className="space-y-2" data-testid="seat-bar">
      {scale > 0 && (
        <div aria-hidden="true" className="flex h-2.5 gap-0.5">
          {shown.map((p) => (
            <span
              key={p.key}
              data-part={p.key}
              className={cn("block h-2.5 first:rounded-l-full last:rounded-r-full", FILL[p.key])}
              style={{ width: `${pct(p.count)}%` }}
            />
          ))}
        </div>
      )}
      <p
        className="flex flex-wrap items-center gap-x-4 gap-y-1 text-body-sm"
        aria-hidden={counts ? undefined : true}
      >
        {counts && <span className="sr-only">Seats: </span>}
        {parts
          .filter((p) => p.count > 0 || (counts && (p.key === "confirmed" || p.key === "open")))
          .map((p) => (
            <span
              key={p.key}
              className="inline-flex items-center gap-1.5"
              data-testid={`seats-${p.key}`}
            >
              <span
                aria-hidden="true"
                className={cn("inline-block size-3 shrink-0 rounded-[3px]", FILL[p.key])}
              />
              {counts && <span className="font-semibold text-ink tabular-nums">{p.count}</span>}
              <span className="text-ink-muted">{counts ? LABEL[p.key] : KEY_LABEL[p.key]}</span>
              <span className="sr-only">,</span>
            </span>
          ))}
      </p>
      {counts && toSeat > 0 && (
        <p
          className="flex items-center gap-1.5 text-body-sm font-semibold text-status-pending-fg"
          data-testid="seats-to-seat"
        >
          <CircleAlert aria-hidden="true" className="size-4 shrink-0" />
          {toSeat} attending {toSeat === 1 ? "guest needs" : "guests need"} a seat
        </p>
      )}
    </div>
  );
}
