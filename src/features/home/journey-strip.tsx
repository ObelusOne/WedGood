import { Check, ChevronDown } from "lucide-react";
import Link from "next/link";
import type { JourneyStep } from "@/domain/home/journey";
import { cn } from "@/lib/cn";

/**
 * Home "Your planning" (FLOW-4, ADR-050; compacted in RD-03A). A single summary line above Next up:
 * how many steps are done, a segmented bar and the step to work on now. The full list of steps,
 * each with where it stands and one permitted action, opens on demand. A list, not a wizard: any
 * step can be opened at any time. Native <details>, so it works without scripts.
 */
export function JourneyStrip({
  steps,
  base,
  summaryInNextUp = false,
}: {
  steps: readonly JourneyStep[];
  base: string;
  /** Next up leads with the current step and says its sentence, so this line only names it. */
  summaryInNextUp?: boolean;
}) {
  const done = steps.filter((s) => s.status === "done").length;
  const now = steps.find((s) => s.status === "now");
  return (
    <section
      aria-labelledby="home-journey"
      data-testid="home-journey"
      className="rounded-card border border-border-hairline bg-surface px-4 pt-3 pb-1 shadow-ambient-sm sm:px-6"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-4">
        <h2 id="home-journey" className="text-title text-ink">
          Your planning
        </h2>
        <p className="text-body-sm text-ink-muted" data-testid="journey-count">
          {done} of {steps.length} steps done
        </p>
      </div>
      <div aria-hidden="true" className="mt-2 flex gap-1">
        {steps.map((step) => (
          <span
            key={step.key}
            className={cn(
              "h-1.5 flex-1 rounded-full",
              step.status === "done"
                ? "bg-action-secondary"
                : step.status === "now"
                  ? "bg-action-emphasis"
                  : "bg-surface-sunken",
            )}
          />
        ))}
      </div>
      <details className="group">
        <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 rounded-hairline text-body-sm [&::-webkit-details-marker]:hidden">
          <span className="min-w-0">
            {now ? (
              <>
                <span className="font-semibold text-ink">Now: {now.label}</span>
                {!summaryInNextUp && (
                  <span className="text-ink-muted max-sm:sr-only"> · {now.summary}</span>
                )}
              </>
            ) : (
              <span className="font-semibold text-ink">Every step is done.</span>
            )}
          </span>
          <span className="flex shrink-0 items-center gap-1 font-semibold text-action-emphasis">
            <span className="group-open:hidden">All steps</span>
            <span className="hidden group-open:inline">Hide steps</span>
            <ChevronDown
              aria-hidden="true"
              className="size-4 transition-transform group-open:rotate-180 motion-reduce:transition-none"
            />
          </span>
        </summary>
        <ol className="mt-1 mb-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {steps.map((step, n) => (
            <li
              key={step.key}
              aria-current={step.status === "now" ? "step" : undefined}
              className={cn(
                "flex min-w-0 gap-3 rounded-control border p-3",
                step.status === "now"
                  ? "border-action-emphasis bg-surface-muted"
                  : "border-border-hairline",
              )}
            >
              <span
                aria-hidden="true"
                className={cn(
                  "mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full text-label-lg font-semibold",
                  step.status === "done"
                    ? "bg-action-secondary text-on-action-secondary"
                    : step.status === "now"
                      ? "bg-action-emphasis text-on-action-emphasis"
                      : "border border-border-control text-ink-muted",
                )}
              >
                {step.status === "done" ? <Check className="size-4" strokeWidth={2.5} /> : n + 1}
              </span>
              <span className="min-w-0 space-y-0.5">
                <span className="block font-semibold">
                  {step.label}
                  <span className="sr-only">
                    {step.status === "done" ? ", done" : step.status === "now" ? ", up next" : ""}
                  </span>
                </span>
                <span className="block text-body-sm text-ink-muted">{step.summary}</span>
                {step.action && (
                  <Link
                    href={`${base}/${step.action.path}`}
                    className="inline-flex min-h-11 items-center font-semibold text-action-emphasis underline underline-offset-4"
                  >
                    {step.action.label}
                  </Link>
                )}
              </span>
            </li>
          ))}
        </ol>
      </details>
    </section>
  );
}
