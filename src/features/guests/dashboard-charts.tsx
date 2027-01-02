import Link from "next/link";
import { type Bar, type ReplyPart, type ReplySplit } from "@/domain/guests/dashboard-charts";
import { cn } from "@/lib/cn";

/**
 * The Guests dashboard's charts (ADR-077, GC-11), drawn here from the design tokens with no chart
 * library. Every chart prints its figures as text beside the marks, so nothing is only in a
 * picture; the marks themselves are hidden from screen readers, which read the text. Nothing
 * animates.
 */

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export type Tile = { key: string; label: string; value: number; path: string | null };

/** A linked figure is underlined (never colour alone); the line darkens on hover. */
const linkedFigure =
  "underline decoration-border-control decoration-1 underline-offset-4 group-hover:decoration-action-emphasis";

/**
 * The whole list at a glance: one hero figure (the first tile) beside the supporting figures,
 * in a single card so the row reads as one summary rather than a wall of equal boxes. Each figure
 * is a link when a filter lists exactly those people.
 */
export function GlanceCard({ base, label, tiles }: { base: string; label: string; tiles: Tile[] }) {
  const [hero, ...rest] = tiles;
  if (!hero) return null;
  const cell = (t: Tile, big: boolean) => {
    const body = (
      <>
        <span className="text-body-sm text-ink-muted">{t.label}</span>
        <span className="sr-only">: </span>
        <span
          className={cn(
            "font-semibold text-ink tabular-nums",
            big ? "text-display-mobile tracking-tight sm:text-display-lg" : "text-figure",
            t.path && linkedFigure,
          )}
        >
          {t.value.toLocaleString("en-US")}
        </span>
      </>
    );
    const box = cn(
      "flex min-h-11 flex-col gap-0.5 rounded-control",
      big ? "px-1 py-1" : "px-3 py-2",
    );
    return t.path ? (
      <Link href={`${base}/${t.path}`} className={cn(box, "group hover:bg-surface-sunken")}>
        {body}
      </Link>
    ) : (
      <p className={box}>{body}</p>
    );
  };
  // Six supporting figures sit in two rows of three beside the hero (under it below desktop);
  // four sit in one row (two by two beside it on a tablet). Never an orphan on its own row.
  const six = rest.length > 4;
  return (
    <ul
      aria-label={label}
      className={cn(
        "grid grid-cols-2 gap-1 rounded-card border border-border-hairline bg-surface p-3 shadow-ambient-sm sm:p-4",
        six
          ? "sm:grid-cols-3 lg:grid-cols-[minmax(10rem,14rem)_repeat(3,minmax(0,1fr))]"
          : "sm:grid-cols-[minmax(10rem,14rem)_repeat(2,minmax(0,1fr))] lg:grid-cols-[minmax(10rem,14rem)_repeat(4,minmax(0,1fr))]",
      )}
      data-testid="dashboard-tiles"
    >
      <li
        key={hero.key}
        data-testid={`tile-${hero.key}`}
        className={cn(
          "col-span-2 flex flex-col justify-center border-border-hairline",
          six
            ? "mb-1 border-b pb-2 sm:col-span-3 lg:col-span-1 lg:row-span-2 lg:mb-0 lg:border-r lg:border-b-0 lg:pr-4 lg:pb-0"
            : "mb-1 border-b pb-2 sm:col-span-1 sm:row-span-2 sm:mb-0 sm:border-r sm:border-b-0 sm:pr-4 sm:pb-0 lg:row-span-1",
        )}
      >
        {cell(hero, true)}
      </li>
      {rest.map((t) => (
        <li key={t.key} data-testid={`tile-${t.key}`} className="min-w-0">
          {cell(t, false)}
        </li>
      ))}
    </ul>
  );
}

/**
 * One series as bars on a shared baseline (a meter list): a name, a bar and its number per row,
 * in the order given. Bars are one hue, 12px thick, square at the baseline with a 4px rounded end,
 * over a light track that marks the scale. On a phone the bar drops under the name. A zero draws
 * no bar.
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
            className="grid min-h-11 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 sm:grid-cols-[minmax(0,9rem)_minmax(0,1fr)_2.5rem]"
            data-testid="chart-bar"
          >
            <span className="min-w-0 text-body-md wrap-anywhere">
              {name}
              <span className="sr-only">: </span>
            </span>
            <span className="text-right text-body-md text-ink tabular-nums sm:order-last">
              {b.count.toLocaleString("en-US")}
            </span>
            {/* The track shows the scale, so a short bar or a zero still reads against it. */}
            <span
              aria-hidden="true"
              className="col-span-2 block h-3 rounded-r-[4px] bg-chart-track sm:col-span-1"
            >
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

export const PART_FILL: Record<ReplyPart, string> = {
  attending: "bg-chart-attending",
  waiting: "bg-chart-waiting",
  // Will be waiting once sent: the waiting colour as an outline, not a fill.
  notSent: "bg-surface ring-2 ring-inset ring-chart-waiting",
  declined: "bg-chart-declined",
  // Nobody has answered or been sent anything: an empty outline, not a fill.
  noLink: "bg-surface ring-1 ring-inset ring-border-control",
};

/** A reply part's swatch, mirroring its mark in the bar, so each figure doubles as the key. */
export function ReplySwatch({ part }: { part: ReplyPart }) {
  return (
    <span
      aria-hidden="true"
      className={cn("inline-block size-3 shrink-0 rounded-[3px]", PART_FILL[part])}
    />
  );
}

/**
 * One event's replies as a thin segmented bar (10px, rounded ends, a 2px gap between parts), on a
 * scale that also fits the room at the event, which is marked with a tick. No text on the bar:
 * the event card's figures beside it carry every number, so the bar is hidden from screen readers.
 */
export function ReplyBar({ split, eventName }: { split: ReplySplit; eventName: string }) {
  if (split.scale === 0) return null;
  const shown = split.parts.filter((p) => p.count > 0);
  const pct = (n: number) => (n / split.scale) * 100;
  return (
    <div className="space-y-1" data-testid="reply-bar" data-total={split.total}>
      <div aria-hidden="true" className="relative h-2.5">
        <div className="flex h-2.5 gap-0.5" style={{ width: `${pct(split.total)}%` }}>
          {shown.map((p) => (
            <span
              key={p.key}
              data-part={p.key}
              className={cn(
                "block h-2.5 first:rounded-l-full last:rounded-r-full",
                PART_FILL[p.key],
              )}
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
