import { TriangleAlert } from "lucide-react";
import Link from "next/link";
import type {
  CategoryBar,
  ForecastPartKey,
  ForecastPicture,
  PaymentPicture,
} from "@/domain/budget/overview-charts";
import { FORECAST_PART_LABELS } from "@/domain/budget/overview-charts";
import { cn } from "@/lib/cn";

/**
 * Money overview's pictures (ADR-080 amendment, 2026-12-30), drawn from the design tokens with no
 * chart library. Every mark is hidden from screen readers and every amount is printed beside it,
 * so nothing is only in a picture. One hue: signed bookings solid, not booked yet a lighter step,
 * the reserve striped (a plan, not spent). Nothing animates.
 */

const FILL: Record<ForecastPartKey, string> = {
  booked: "bg-chart-bar",
  planned: "bg-chart-bar/45",
  // Set aside, not spent: diagonal stripes in the same hue, so it reads at any width.
  reserve:
    "bg-[repeating-linear-gradient(135deg,var(--color-chart-bar)_0_2px,transparent_2px_5px)] ring-1 ring-inset ring-chart-bar/60",
};

function Swatch({ part }: { part: ForecastPartKey }) {
  return (
    <span
      aria-hidden="true"
      className={cn("inline-block size-3 shrink-0 rounded-[3px]", FILL[part])}
    />
  );
}

/** The forecast as one bar split into its parts, on a scale that fits the target, marked by a line. */
export function ForecastBar({
  picture,
  money,
}: {
  picture: ForecastPicture;
  money: (minor: number) => string;
}) {
  const pct = (n: number) => (n / picture.scaleMinor) * 100;
  const shown = picture.parts;
  const lower = (key: ForecastPartKey) =>
    picture.incomplete && key === "planned" ? "At least " : "";
  return (
    <figure className="space-y-2" data-testid="forecast-bar">
      <figcaption className="text-label-lg font-semibold text-ink">
        How the forecast adds up
      </figcaption>
      <div aria-hidden="true" className="relative pt-1 pb-1">
        <div className="h-3 w-full rounded-full bg-chart-track">
          <div className="flex h-3 gap-0.5" style={{ width: `${pct(picture.forecastMinor)}%` }}>
            {shown.map((p) => (
              <span
                key={p.key}
                data-part={p.key}
                className={cn("block h-3 first:rounded-l-full last:rounded-r-full", FILL[p.key])}
                style={{ flexGrow: p.minor, flexBasis: 0 }}
              />
            ))}
          </div>
        </div>
        {picture.targetMinor !== null && (
          <span
            className="absolute top-0 bottom-0 w-0.5 rounded-full bg-ink"
            style={{ left: `calc(${pct(picture.targetMinor)}% - 1px)` }}
            data-testid="forecast-bar-target"
          />
        )}
      </div>
      {shown.length > 0 && (
        <ul
          aria-label="Parts of the forecast"
          className="flex flex-wrap gap-x-5 gap-y-1 text-body-sm"
        >
          {shown.map((p) => (
            <li
              key={p.key}
              className="flex items-center gap-1.5"
              data-testid={`forecast-part-${p.key}`}
            >
              <Swatch part={p.key} />
              <span className="text-ink-muted">{p.label}</span>
              <span className="sr-only">: </span>
              <span className="font-semibold text-ink tabular-nums">
                {lower(p.key)}
                {money(p.minor)}
              </span>
            </li>
          ))}
        </ul>
      )}
      {picture.targetMinor !== null && (
        <p className="text-body-sm text-ink-muted">
          The line marks your {money(picture.targetMinor)} target.
          {picture.incomplete && " Costs with no amount yet aren't drawn."}
        </p>
      )}
    </figure>
  );
}

/** Recorded payments against what is still confirmed to pay, as one bar. */
export function PaymentBar({
  picture,
  money,
}: {
  picture: PaymentPicture;
  money: (minor: number) => string;
}) {
  return (
    <figure className="space-y-2" data-testid="payment-bar">
      <figcaption className="text-label-lg font-semibold text-ink">Paying along the way</figcaption>
      <div aria-hidden="true" className="py-1">
        <div className="flex h-3 w-full gap-0.5 rounded-full bg-chart-track">
          {picture.paidMinor > 0 && (
            <span
              className={cn(
                "block h-3 rounded-l-full bg-action-secondary",
                picture.owedMinor === 0 && "rounded-r-full",
              )}
              style={{ width: `${picture.percent}%` }}
            />
          )}
        </div>
      </div>
      <ul
        aria-label="Paid and still to pay"
        className="flex flex-wrap gap-x-5 gap-y-1 text-body-sm"
      >
        <li className="flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className="inline-block size-3 rounded-[3px] bg-action-secondary"
          />
          <span className="text-ink-muted">Paid</span>
          <span className="sr-only">: </span>
          <span className="font-semibold text-ink tabular-nums">{money(picture.paidMinor)}</span>
        </li>
        <li className="flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className="inline-block size-3 rounded-[3px] bg-chart-track ring-1 ring-inset ring-border-control"
          />
          <span className="text-ink-muted">Still to pay</span>
          <span className="sr-only">: </span>
          <span className="font-semibold text-ink tabular-nums">{money(picture.owedMinor)}</span>
        </li>
      </ul>
      <p className="text-body-sm text-ink-muted">On confirmed amounts, as recorded.</p>
    </figure>
  );
}

/** Where the money goes: each category's booked and not-yet-booked costs on one shared scale. */
export function CategoryBreakdown({
  bars,
  more,
  maxMinor,
  money,
  costsHref,
}: {
  bars: readonly CategoryBar[];
  more: number;
  maxMinor: number;
  money: (minor: number) => string;
  costsHref: string;
}) {
  const scale = Math.max(1, maxMinor);
  const amount = (b: CategoryBar) =>
    b.unknown > 0 && b.forecastMinor === 0
      ? "Not known yet"
      : `${b.unknown > 0 ? "At least " : ""}${money(b.forecastMinor)}`;
  return (
    <div className="space-y-3 rounded-card border border-border-hairline bg-surface p-4 shadow-ambient-sm sm:p-5">
      <ul
        aria-label="Key to the category bars"
        className="flex flex-wrap gap-x-5 gap-y-1 text-body-sm text-ink-muted"
      >
        {(["booked", "planned"] as const).map((k) => (
          <li key={k} className="flex items-center gap-1.5">
            <Swatch part={k} />
            {FORECAST_PART_LABELS[k]}
          </li>
        ))}
      </ul>
      <ul aria-label="Costs by category" className="space-y-1" data-testid="money-categories">
        {bars.map((b) => (
          <li
            key={b.id}
            className="grid min-h-11 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 sm:grid-cols-[minmax(0,11rem)_minmax(0,1fr)_minmax(6.5rem,auto)]"
            data-testid="money-category"
          >
            <span className="min-w-0 text-body-md wrap-anywhere sm:col-start-1 sm:row-start-1">
              {b.name}
              <span className="sr-only">: </span>
            </span>
            <span className="text-right text-body-md text-ink tabular-nums sm:col-start-3 sm:row-start-1">
              {amount(b)}
              {b.forecastMinor > 0 && b.bookedMinor > 0 && b.plannedMinor > 0 && (
                <span className="sr-only">
                  {" "}
                  ({money(b.bookedMinor)} booked, {money(b.plannedMinor)} not booked yet)
                </span>
              )}
            </span>
            <span
              aria-hidden="true"
              className="col-span-2 flex h-3 gap-0.5 overflow-hidden rounded-r-[4px] bg-chart-track sm:col-span-1 sm:col-start-2 sm:row-start-1"
            >
              {b.bookedMinor > 0 && (
                <span
                  className={cn(
                    "block h-3 bg-chart-bar",
                    b.plannedMinor === 0 && "rounded-r-[4px]",
                  )}
                  style={{ width: `${(b.bookedMinor / scale) * 100}%` }}
                />
              )}
              {b.plannedMinor > 0 && (
                <span
                  className="block h-3 rounded-r-[4px] bg-chart-bar/45"
                  style={{ width: `${(b.plannedMinor / scale) * 100}%` }}
                />
              )}
            </span>
            {b.overMinor > 0 && (
              <span className="col-span-2 -mt-1 flex items-center gap-1 pb-1 text-body-sm font-semibold text-danger sm:col-span-2 sm:col-start-2">
                <TriangleAlert aria-hidden="true" className="size-4 shrink-0" />
                {money(b.overMinor)} over this category&rsquo;s target
              </span>
            )}
          </li>
        ))}
      </ul>
      {more > 0 && (
        <p className="border-t border-border-hairline pt-1">
          <Link
            href={costsHref}
            className="inline-flex min-h-11 items-center text-body-sm font-semibold text-action-emphasis underline underline-offset-4"
          >
            {more === 1 ? "1 more category" : `${more} more categories`}
          </Link>
        </p>
      )}
    </div>
  );
}
