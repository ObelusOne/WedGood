"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { daysBetween, formatDateOnly, type DateOnly } from "@/domain/dates/date-only";
import type { ReplyTrend } from "@/domain/guests/dashboard-charts";

const HEIGHT = 128;
const PAD = { top: 12, right: 12, bottom: 24, left: 32 };
const day = (d: DateOnly) => formatDateOnly(d, "en-US", { month: "short", day: "numeric" });
const answers = (n: number) => `${n} ${n === 1 ? "answer" : "answers"}`;

/** Tracks an element's width, so the chart draws at its real size (strokes stay 2px). */
function useWidth<T extends HTMLElement>(fallback: number) {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(fallback);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => setWidth(Math.max(200, Math.round(el.getBoundingClientRect().width)));
    read();
    const observer = new ResizeObserver(read);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return [ref, width] as const;
}

/**
 * Answers over time for one event (ADR-077, GC-11): the running count of answers, one 2px line
 * with a light wash, from the first answer to today, on an axis that runs to the reply date when it
 * is still ahead (marked with a hairline). Hover or the arrow keys move a crosshair and read out
 * the day; the same figures are in the table under "Show the figures", and the latest count is
 * printed at the line's end.
 */
export function ReplyTrendChart({ trend, eventName }: { trend: ReplyTrend; eventName: string }) {
  const [box, width] = useWidth<HTMLDivElement>(560);
  const [active, setActive] = useState<number | null>(null);
  const readoutId = useId();
  // Ids from useId may hold characters a url(#…) reference can't carry.
  const washId = `wash${useId().replace(/[^\w-]/g, "")}`;
  const { points } = trend;
  const first = points[0];
  const last = points[points.length - 1];
  if (!first || !last) return null;

  const span = Math.max(1, daysBetween(first.date, trend.end));
  const max = Math.max(1, last.replied);
  const innerW = width - PAD.left - PAD.right;
  const innerH = HEIGHT - PAD.top - PAD.bottom;
  const x = (d: DateOnly) => PAD.left + (daysBetween(first.date, d) / span) * innerW;
  const y = (n: number) => PAD.top + innerH - (n / max) * innerH;
  const baseline = y(0).toFixed(1);
  // A running count: a step line from nothing, rising on the first day and flat until the next
  // day's answers arrive.
  const line =
    `M${x(first.date).toFixed(1)},${baseline}` +
    points.map((p) => `H${x(p.date).toFixed(1)}V${y(p.replied).toFixed(1)}`).join("");
  const area = `${line}V${baseline}H${x(first.date).toFixed(1)}Z`;
  const shown = active === null ? null : (points[active] ?? null);

  const nearest = (clientX: number, rect: DOMRect) => {
    const px = clientX - rect.left;
    let best = 0;
    let bestD = Infinity;
    points.forEach((p, i) => {
      const d = Math.abs(x(p.date) - px);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    });
    return best;
  };
  const onPointer = (e: PointerEvent<SVGSVGElement>) =>
    setActive(nearest(e.clientX, e.currentTarget.getBoundingClientRect()));
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const at = active ?? points.length - 1;
    const next =
      e.key === "ArrowLeft"
        ? Math.max(0, at - 1)
        : e.key === "ArrowRight"
          ? Math.min(points.length - 1, at + 1)
          : e.key === "Home"
            ? 0
            : e.key === "End"
              ? points.length - 1
              : null;
    if (next === null) return;
    e.preventDefault();
    setActive(next);
  };

  const summary = `${answers(last.replied)} for ${eventName} so far${
    trend.replyBy ? `; reply date ${day(trend.replyBy)}` : ""
  }.`;

  return (
    <figure className="space-y-1" data-testid="reply-trend">
      <figcaption className="text-body-sm text-ink-muted">
        Answers over time. <span data-testid="reply-trend-summary">{summary}</span>
      </figcaption>
      <div
        ref={box}
        // Focusable so the arrow keys can move the crosshair; the readout below is announced.
        tabIndex={0}
        role="group"
        aria-label={`Answers over time for ${eventName}. Use the left and right arrow keys to read each ${trend.step === 7 ? "week" : "day"}.`}
        aria-describedby={readoutId}
        onKeyDown={onKey}
        onBlur={() => setActive(null)}
        className="relative rounded-control focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
      >
        <svg
          width={width}
          height={HEIGHT}
          aria-hidden="true"
          className="block max-w-full touch-pan-y overflow-visible"
          onPointerMove={onPointer}
          onPointerDown={onPointer}
          onPointerLeave={() => setActive(null)}
        >
          {/* Recessive frame: the baseline and the top of the scale. */}
          <line
            x1={PAD.left}
            x2={width - PAD.right}
            y1={baseline}
            y2={baseline}
            className="stroke-border-hairline"
            strokeWidth={1}
          />
          <line
            x1={PAD.left}
            x2={width - PAD.right}
            y1={y(max)}
            y2={y(max)}
            className="stroke-border-hairline"
            strokeWidth={1}
          />
          <text
            x={PAD.left - 6}
            y={Number(baseline) + 4}
            textAnchor="end"
            className="fill-ink-muted text-label-sm tabular-nums"
          >
            0
          </text>
          <text
            x={PAD.left - 6}
            y={y(max) + 4}
            textAnchor="end"
            className="fill-ink-muted text-label-sm tabular-nums"
          >
            {max}
          </text>
          <text x={PAD.left} y={HEIGHT - 4} className="fill-ink-muted text-label-sm">
            {day(first.date)}
          </text>
          <text
            x={width - PAD.right}
            y={HEIGHT - 4}
            textAnchor="end"
            className="fill-ink-muted text-label-sm"
          >
            {day(trend.end)}
          </text>
          {trend.replyBy && (
            <>
              <line
                x1={x(trend.replyBy)}
                x2={x(trend.replyBy)}
                y1={PAD.top}
                y2={baseline}
                className="stroke-ink-muted"
                strokeWidth={1}
              />
              <text
                x={x(trend.replyBy) - 4}
                y={PAD.top + 2}
                textAnchor="end"
                dominantBaseline="hanging"
                className="fill-ink-muted text-label-sm"
              >
                Reply by
              </text>
            </>
          )}
          {/* A wash that fades to the baseline, so the area reads as volume, not a block. */}
          <defs>
            <linearGradient id={washId} x1="0" x2="0" y1="0" y2="1">
              <stop offset="0%" stopColor="var(--color-chart-bar)" stopOpacity={0.18} />
              <stop offset="100%" stopColor="var(--color-chart-bar)" stopOpacity={0.02} />
            </linearGradient>
          </defs>
          <path d={area} fill={`url(#${washId})`} />
          <path
            d={line}
            className="stroke-chart-bar"
            fill="none"
            strokeWidth={2}
            strokeLinejoin="round"
            strokeLinecap="round"
          />
          <circle
            cx={x(last.date)}
            cy={y(last.replied)}
            r={4}
            className="fill-chart-bar stroke-surface"
            strokeWidth={2}
          />
          {shown && (
            <>
              <line
                x1={x(shown.date)}
                x2={x(shown.date)}
                y1={PAD.top}
                y2={baseline}
                className="stroke-ink"
                strokeWidth={1}
              />
              <circle
                cx={x(shown.date)}
                cy={y(shown.replied)}
                r={5}
                className="fill-chart-bar stroke-surface"
                strokeWidth={2}
              />
            </>
          )}
        </svg>
        {shown && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute top-0 z-10 rounded-control border border-border-hairline bg-surface px-2 py-1 text-body-sm shadow-ambient-md"
            style={{
              left: Math.min(Math.max(0, x(shown.date) - 60), width - 128),
              width: 128,
            }}
          >
            <span className="block font-semibold text-ink tabular-nums">
              {answers(shown.replied)}
            </span>
            <span className="block text-ink-muted">
              {trend.step === 7 ? `Week to ${day(shown.date)}` : day(shown.date)}
            </span>
          </div>
        )}
      </div>
      <p id={readoutId} aria-live="polite" className="sr-only">
        {shown
          ? `${trend.step === 7 ? `Week to ${day(shown.date)}` : day(shown.date)}: ${answers(shown.replied)}`
          : ""}
      </p>
      <details className="text-body-sm">
        <summary className="inline-flex min-h-11 cursor-pointer items-center font-semibold text-action-emphasis underline underline-offset-4">
          Show the figures<span className="sr-only"> for {eventName}</span>
        </summary>
        <table className="mt-1 w-full max-w-sm text-left">
          <caption className="sr-only">Answers over time for {eventName}</caption>
          <thead>
            <tr className="text-ink-muted">
              <th scope="col" className="py-1 font-semibold">
                {trend.step === 7 ? "Week to" : "Day"}
              </th>
              <th scope="col" className="py-1 text-right font-semibold">
                Answers so far
              </th>
            </tr>
          </thead>
          <tbody>
            {points.map((p) => (
              <tr key={p.date} className="border-t border-border-hairline">
                <td className="py-1">{day(p.date)}</td>
                <td className="py-1 text-right tabular-nums">{p.replied}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </figure>
  );
}
