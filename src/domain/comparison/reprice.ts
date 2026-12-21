/**
 * Live count for comparisons (REL-04, ADR-031). Pure.
 *
 * A comparison's guest count is a saved scenario: it never changes by itself. When the comparison
 * was started from an event's planning number, we compare that saved count with the number the
 * replies give now and offer a repriced COPY if they have drifted. The original is never edited.
 */

/** A suggestion appears when the live number is at least this far from the saved one. */
export const REPRICE_THRESHOLD_PERCENT = 5;

/** The count the comparison can be repriced to, or null when the saved one is still close enough. */
export function repriceSuggestion(saved: number, live: number | null | undefined): number | null {
  if (live === null || live === undefined || !Number.isInteger(live) || live < 1) return null;
  if (!Number.isInteger(saved) || saved < 1 || live === saved) return null;
  return Math.abs(live - saved) * 100 >= saved * REPRICE_THRESHOLD_PERCENT ? live : null;
}

/** One event the setup form can start from. */
export type CountChoice = {
  eventId: string;
  eventName: string;
  /** The event's planning number now. Null when nobody has replied or been invited. */
  planningNumber: number | null;
};

/** Only a number we can price for (1 or more) can be used as a starting point. */
export function usableCount(planningNumber: number | null): planningNumber is number {
  return planningNumber !== null && Number.isInteger(planningNumber) && planningNumber >= 1;
}

/**
 * Should the comparison keep its link to the event? Only when the saved number is the event's
 * planning number as the server computes it now. A number the couple changed is their own.
 */
export function followsEvent(guestCount: number, livePlanningNumber: number | null): boolean {
  return usableCount(livePlanningNumber) && guestCount === livePlanningNumber;
}

export type StartingCount = {
  /** The event to start from, or "" for the guest target or a typed number. */
  source: string;
  count: number | null;
  /** The first event with replies when its number is still below the guest target. */
  belowTarget: (CountChoice & { planningNumber: number }) | null;
};

/**
 * Where a new comparison's guest count starts (2026-12-18). The first event with a usable planning
 * number, unless the guest list hasn't reached the guest target yet: early on, replies count only
 * the guests entered so far, and pricing for them would make every per-guest quote look far cheaper
 * than it will be. Then it starts from the target, and the event stays on offer.
 */
export function startingCount(
  choices: readonly CountChoice[],
  guestTarget: number | null,
): StartingCount {
  const first = choices.find((c) => usableCount(c.planningNumber));
  const planning = first?.planningNumber ?? null;
  if (!first || !usableCount(planning))
    return { source: "", count: guestTarget, belowTarget: null };
  if (guestTarget === null || planning >= guestTarget)
    return { source: first.eventId, count: planning, belowTarget: null };
  return { source: "", count: guestTarget, belowTarget: { ...first, planningNumber: planning } };
}
