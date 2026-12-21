import type { FilterableCandidate } from "./filter";
import { guestLimit } from "@/domain/venues/capacity";

export type PlanningFitTargets = {
  regions?: string | undefined;
  /** The longest airport trip the couple wants guests to face, in minutes. */
  airportMinutes?: number | undefined;
  targetGuestCount: number | null;
  targetBudgetMinor: number | null;
  baseCurrency: string;
};

type FitCheck = {
  label: string;
  state: "match" | "miss" | "unknown";
  reason: string;
};

function locationWords(value: string): string {
  return value
    .toLowerCase()
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

export function planningFit(candidate: FilterableCandidate, targets: PlanningFitTargets) {
  const checks: FitCheck[] = [];
  const regions = (targets.regions ?? "").split("\n").map(locationWords).filter(Boolean);
  if (regions.length > 0) {
    // The saved text plus its city, state, country and region names (ADR-043).
    const location = locationWords([candidate.location ?? "", candidate.placeText ?? ""].join(" "));
    const matches = regions.some((region) => ` ${location} `.includes(` ${region} `));
    checks.push({
      label: "Region",
      state: !location ? "unknown" : matches ? "match" : "miss",
      reason: !location
        ? "No location entered"
        : matches
          ? "Saved location or region includes a preferred region"
          : "Preferred region absent from saved location and region",
    });
  }
  const guestTarget = targets.targetGuestCount;
  // The lower of the seats and the most guests allowed (ADR-036 amendment, 2026-12-18).
  const { limit: capacity, source } = guestLimit(candidate);
  const capacityShort =
    candidate.kind === "venue" &&
    guestTarget !== null &&
    guestTarget > 0 &&
    capacity !== null &&
    capacity < guestTarget;
  if (candidate.kind === "venue" && guestTarget !== null && guestTarget > 0) {
    checks.push({
      label: "Capacity",
      state: capacity === null ? "unknown" : capacityShort ? "miss" : "match",
      reason:
        capacity === null
          ? "No seated capacity or guest limit entered"
          : source === "max"
            ? `Allows up to ${capacity} guests against a target of ${guestTarget}`
            : `${capacity} seats against a target of ${guestTarget} guests`,
    });
  }
  const airportLimit = targets.airportMinutes;
  if (candidate.kind === "venue" && airportLimit !== undefined) {
    const minutes = candidate.airportMinutes ?? null;
    checks.push({
      label: "Airport",
      state: minutes === null ? "unknown" : minutes <= airportLimit ? "match" : "miss",
      reason:
        minutes === null
          ? "No airport travel time entered"
          : minutes <= airportLimit
            ? `${minutes} minutes from the airport, within your ${airportLimit}-minute limit`
            : `${minutes} minutes from the airport, over your ${airportLimit}-minute limit`,
    });
  }
  if (targets.targetBudgetMinor !== null) {
    const price =
      candidate.priceBasis === "total" && candidate.priceCurrency === targets.baseCurrency
        ? candidate.priceMinor
        : null;
    const withinBudget = price !== null && price <= targets.targetBudgetMinor;
    checks.push({
      label: "Price",
      state: price === null ? "unknown" : withinBudget ? "match" : "miss",
      reason:
        price === null
          ? "No comparable whole-event price"
          : withinBudget
            ? "Listed price is within the overall wedding budget"
            : "Listed price exceeds the overall wedding budget",
    });
  }

  const known = checks.filter(({ state }) => state !== "unknown").length;
  const matches = checks.filter(({ state }) => state === "match").length;
  return {
    checks,
    known,
    capacityShort,
    score: known === 0 || capacityShort ? null : Math.round((100 * matches) / known),
  };
}

export type PlanningFit = ReturnType<typeof planningFit>;

/**
 * The fit in one line: how many checks it meets out of all of them, and how many aren't known yet.
 * Never a percentage, which would read as certain while half the checks are unknown. Null when the
 * wedding has no targets to check against.
 */
export function fitSummary(fit: PlanningFit): string | null {
  const total = fit.checks.length;
  if (total === 0) return null;
  if (fit.capacityShort) return "Below guest target";
  if (fit.known === 0) return "Fit not known yet";
  const met = fit.checks.filter(({ state }) => state === "match").length;
  const unknown = total - fit.known;
  const line = `Meets ${met} of ${total} ${total === 1 ? "check" : "checks"}`;
  return unknown > 0 ? `${line} · ${unknown} unknown` : line;
}
