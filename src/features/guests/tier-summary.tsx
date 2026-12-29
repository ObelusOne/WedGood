import { ChevronDown } from "lucide-react";
import type { BudgetItem } from "@/domain/budget/summary";
import { capacityFit } from "@/domain/events/location";
import {
  hasPriorities,
  perGuestEstimate,
  type EventRoom,
  type TierLevel,
} from "@/domain/guests/tiers";
import { listFitSentence } from "@/domain/venues/headcount";
import { formatMinorDisplay } from "@/domain/money/money";
import { cn } from "@/lib/cn";
import { UseAsTargetButton } from "./use-as-target";

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function targetLine(guests: number, target: number | null): string | null {
  if (target === null || target <= 0) return null;
  if (guests === target) return "Matches your guest target";
  return guests > target
    ? `${guests - target} over your target of ${target}`
    : `${target - guests} under your target of ${target}`;
}

/**
 * The guest list's headcount at each priority level, "if everyone came" (ADR-076): Must invite,
 * then each tier added in turn, following the list's filters. Each level shows ages, the gap to the
 * guest target, the room at a chosen event and what the per-guest costs that follow the guest
 * target would come to. Nothing here changes an invitation, a booking or the budget; only the
 * "Use as guest target" button changes anything, and only for the couple.
 */
export function TierSummary({
  levels,
  filtered,
  target,
  room,
  costs,
  setTarget,
  placement,
}: {
  levels: readonly TierLevel[];
  /** The list's filters narrow who is counted. */
  filtered: boolean;
  target: number | null;
  /** The chosen event's room, when one is chosen. */
  room: EventRoom | null;
  /** Null when the budget could not be read by this person. */
  costs: { items: readonly BudgetItem[]; bookedIds: ReadonlySet<string>; currency: string } | null;
  /** Set for the couple (`settings.edit`); null for everyone else. */
  setTarget: { workspaceId: string; version: number } | null;
  /**
   * Above the list from the small breakpoint up; after it on phones, so the list's first row stays
   * on the first screen (RD-05A). The page draws both and each hides at the other's sizes, which
   * keeps reading and focus order the same as what is seen. "alone" shows at every size (the
   * Guests dashboard), without the guest list's filter hint.
   */
  placement: "above" | "after" | "alone";
}) {
  if (levels.length === 0) return null;
  const sorted = hasPriorities(levels);
  const glance = sorted ? levels.map((l) => `${l.label} ${l.guests}`).join(" · ") : "none set yet";
  return (
    <details
      className={cn(
        "group rounded-card border border-border-hairline",
        placement === "above" ? "hidden sm:block" : placement === "after" ? "sm:hidden" : null,
      )}
      data-testid={placement === "after" ? "tier-summary-after" : "tier-summary"}
    >
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 px-3 py-2 text-body-sm [&::-webkit-details-marker]:hidden">
        <span className="flex min-w-0 flex-wrap items-baseline gap-x-2">
          <span className="font-semibold text-ink">Headcount by priority</span>
          <span
            className="min-w-0 wrap-anywhere text-ink-muted"
            data-testid={placement === "after" ? "tier-glance-after" : "tier-glance"}
          >
            {glance}
          </span>
        </span>
        <ChevronDown
          aria-hidden="true"
          className="size-5 shrink-0 text-ink-muted transition-transform group-open:rotate-180 motion-reduce:transition-none"
        />
      </summary>
      <div className="space-y-3 border-t border-border-hairline px-3 py-3 text-body-sm">
        {!sorted && (
          <p className="text-ink-muted">
            Sort guests into Must invite, Would like and If there&apos;s room to see shorter
            versions of your list: tick them, then choose Change › Priority….
          </p>
        )}
        <p className="text-ink-muted">
          {filtered ? "Counting the guests your filters show, " : "Counting everyone on the list, "}
          if everyone came.
        </p>
        <ol className="divide-y divide-border-hairline">
          {levels.map((level) => {
            const ages = [
              plural(level.adults, "adult", "adults"),
              plural(level.children, "child", "children"),
              level.ageUnknown > 0 ? `${level.ageUnknown} age not set` : null,
            ].filter(Boolean);
            const gap = targetLine(level.guests, target);
            const fit = room ? capacityFit(level.guests, room.capacity) : null;
            const estimate = costs
              ? perGuestEstimate(costs.items, costs.bookedIds, level.guests)
              : null;
            return (
              <li
                key={level.tier}
                className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-start sm:justify-between"
                data-testid="tier-level"
              >
                <div className="min-w-0 space-y-0.5">
                  <p>
                    <span className="font-semibold text-ink">{level.label}</span>{" "}
                    <span className="font-serif text-headline-sm text-ink tabular-nums">
                      {level.guests}
                    </span>{" "}
                    <span className="text-ink-muted">
                      {level.guests === 1 ? "guest" : "guests"}
                    </span>
                  </p>
                  <p className="text-ink-muted">{ages.join(" · ")}</p>
                  {gap && <p className="text-ink-muted">{gap}</p>}
                  {room && fit && (
                    <p className="wrap-anywhere" data-testid="tier-room">
                      <span className="text-ink-muted">
                        {room.eventName}
                        {room.placeName ? ` at ${room.placeName}` : ""}:{" "}
                      </span>
                      <span className={cn(fit.state === "short" && "font-semibold text-danger")}>
                        {listFitSentence(fit)}
                      </span>
                    </p>
                  )}
                  {estimate && costs && estimate.counted > 0 && (
                    <p data-testid="tier-estimate">
                      <span className="font-semibold text-ink">
                        {formatMinorDisplay(estimate.totalMinor, costs.currency)}
                      </span>{" "}
                      <span className="text-ink-muted">
                        for {plural(estimate.counted, "per-guest cost", "per-guest costs")}
                      </span>
                    </p>
                  )}
                </div>
                {setTarget && (
                  <UseAsTargetButton
                    workspaceId={setTarget.workspaceId}
                    version={setTarget.version}
                    count={level.guests}
                    levelName={level.label}
                    current={level.guests === target}
                  />
                )}
              </li>
            );
          })}
        </ol>
        <CostNotes costs={costs} levels={levels} />
        {room === null && placement !== "alone" && (
          <p className="text-ink-muted">
            Choose an event under “On the guest list for” to see whether each level fits its room.
          </p>
        )}
      </div>
    </details>
  );
}

/** What the costs leave out, said once for every level. */
function CostNotes({
  costs,
  levels,
}: {
  costs: { items: readonly BudgetItem[]; bookedIds: ReadonlySet<string>; currency: string } | null;
  levels: readonly TierLevel[];
}) {
  const first = levels[0];
  if (!costs || !first) return null;
  // Which costs are unpriced or booked doesn't depend on the headcount, so one level says it.
  const e = perGuestEstimate(costs.items, costs.bookedIds, first.guests);
  if (e.counted + e.unknown + e.booked === 0) {
    return (
      <p className="text-ink-muted">
        No per-guest costs follow your guest target in the budget yet.
      </p>
    );
  }
  return (
    <>
      {e.unknown > 0 && (
        <p className="text-ink-muted">
          {plural(e.unknown, "per-guest cost has", "per-guest costs have")} no price yet, so{" "}
          {e.unknown === 1 ? "it is" : "they are"} left out.
        </p>
      )}
      {e.booked > 0 && (
        <p className="text-ink-muted">
          {plural(e.booked, "booked cost keeps", "booked costs keep")} the contract amount.
        </p>
      )}
    </>
  );
}
