import Link from "next/link";
import {
  REPLY_PART_LABELS,
  type Bar,
  type ReplyPart,
  type ReplySplit,
} from "@/domain/guests/dashboard-charts";
import { cn } from "@/lib/cn";

/**
 * The Guests dashboard's charts (ADR-077, GC-11), drawn here from the design tokens with no chart
 * library. Every chart prints its figures as text beside the marks, so nothing is only in a
 * picture; the marks themselves are hidden from screen readers, which read the text. Nothing
 * animates.
 */

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export type Tile = { key: string; label: string; value: number; path: string | null };

/** A row of headline numbers (a KPI row): label above, number below; a link when it opens a list. */
export function StatTiles({ base, label, tiles }: { base: string; label: string; tiles: Tile[] }) {
  return (
    <ul
      aria-label={label}
      className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5"
      data-testid="dashboard-tiles"
    >
      {tiles.map((t) => {
        const body = (
          <>
            <span className="text-body-sm text-ink-muted">{t.label}</span>
            <span className="sr-only">: </span>
            <span
              className={cn(
                "font-sans text-headline-md font-semibold text-ink",
                t.path && "underline decoration-1 underline-offset-4",
              )}
            >
              {t.value.toLocaleString("en-US")}
            </span>
          </>
        );
        const box =
          "flex min-h-11 flex-col gap-0.5 rounded-card border border-border-hairline bg-surface p-3";
        return (
          <li key={t.key} data-testid={`tile-${t.key}`}>
            {t.path ? (
              <Link href={`${base}/${t.path}`} className={cn(box, "hover:bg-surface-sunken")}>
                {body}
              </Link>
            ) : (
              <p className={box}>{body}</p>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/**
 * One series as bars on a shared baseline (a meter list): a name, a bar and its number per row,
 * in the order given. Bars are one hue, 12px thick, square at the baseline with a 4px rounded end.
 * On a phone the bar drops under the name. A zero draws no bar.
 */
export function BarList({
  base,
  label,
  bars,
  testId,
}: {
  base: string;
  /** Names the list for screen readers, such as "Guests by side". */
  label: string;
  bars: readonly Bar[];
  testId?: string;
}) {
  const max = Math.max(1, ...bars.map((b) => b.count));
  return (
    <ul aria-label={label} className="space-y-1" data-testid={testId}>
      {bars.map((b) => {
        const name = b.path ? (
          <Link
            href={`${base}/${b.path}`}
            className="font-semibold text-action-emphasis underline decoration-1 underline-offset-4"
          >
            {b.label}
          </Link>
        ) : (
          <span className="text-ink">{b.label}</span>
        );
        return (
          <li
            key={b.key}
            className="grid min-h-11 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 sm:grid-cols-[minmax(0,12rem)_minmax(0,1fr)_3rem]"
            data-testid="chart-bar"
          >
            <span className="min-w-0 text-body-md wrap-anywhere">
              {name}
              <span className="sr-only">: </span>
            </span>
            <span className="text-right text-body-md text-ink tabular-nums sm:order-last">
              {b.count.toLocaleString("en-US")}
            </span>
            <span aria-hidden="true" className="col-span-2 block h-3 sm:col-span-1">
              {b.count > 0 && (
                <span
                  className="block h-3 rounded-r-[4px] bg-chart-bar"
                  style={{ width: `${(b.count / max) * 100}%` }}
                />
              )}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

const PART_FILL: Record<ReplyPart, string> = {
  attending: "bg-chart-attending",
  waiting: "bg-chart-waiting",
  // Will be waiting once sent: the waiting colour as an outline, not a fill.
  notSent: "bg-surface ring-2 ring-inset ring-chart-waiting",
  declined: "bg-chart-declined",
  // Nobody has answered or been sent anything: an empty outline, not a fill.
  noLink: "bg-surface ring-1 ring-inset ring-border-control",
};

/** The key to the reply bars, shown once above the events. Swatches mirror the marks. */
export function ReplyLegend({
  withNoLink,
  withNotSent = false,
}: {
  withNoLink: boolean;
  withNotSent?: boolean;
}) {
  const parts: ReplyPart[] = [
    "attending",
    "waiting",
    ...(withNotSent ? ["notSent" as const] : []),
    "declined",
    ...(withNoLink ? ["noLink" as const] : []),
  ];
  return (
    <ul
      aria-label="Key to the reply bars"
      className="flex flex-wrap gap-x-4 gap-y-1 text-body-sm text-ink-muted"
      data-testid="reply-legend"
    >
      {parts.map((p) => (
        <li key={p} className="flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className={cn("inline-block size-3 rounded-[3px]", PART_FILL[p])}
          />
          {REPLY_PART_LABELS[p]}
        </li>
      ))}
    </ul>
  );
}

/**
 * One event's replies as a thin segmented bar (8px, rounded ends, a 2px gap between parts), on a
 * scale that also fits the room at the event, which is marked with a tick. No text on the bar:
 * the event card's figures beside it carry every number, so the bar is hidden from screen readers.
 */
export function ReplyBar({ split, eventName }: { split: ReplySplit; eventName: string }) {
  if (split.scale === 0) return null;
  const shown = split.parts.filter((p) => p.count > 0);
  const pct = (n: number) => (n / split.scale) * 100;
  return (
    <div className="space-y-1" data-testid="reply-bar" data-total={split.total}>
      <div aria-hidden="true" className="relative h-2">
        <div className="flex h-2 gap-0.5" style={{ width: `${pct(split.total)}%` }}>
          {shown.map((p) => (
            <span
              key={p.key}
              data-part={p.key}
              className={cn("block h-2 first:rounded-l-full last:rounded-r-full", PART_FILL[p.key])}
              style={{ flexGrow: p.count, flexBasis: 0 }}
            />
          ))}
        </div>
        {split.capacity !== null && (
          <span
            className="absolute -top-1 bottom-[-4px] w-0.5 rounded-full bg-ink"
            style={{ left: `calc(${pct(split.capacity)}% - 1px)` }}
            data-testid="reply-bar-room"
          />
        )}
      </div>
      {split.capacity !== null && (
        <p className="text-body-sm text-ink-muted">
          <span className="sr-only">{eventName}: </span>
          The line marks room for {plural(split.capacity, "guest", "guests")}.
        </p>
      )}
    </div>
  );
}
