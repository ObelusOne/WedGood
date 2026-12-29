import type { PlanningFitTargets } from "@/domain/candidates/planning-fit";
import type { PlanningPreferences } from "@/domain/wedding/planning-preferences";
import type { VenueHeadcount } from "@/domain/venues/headcount";

/**
 * What a saved venue or vendor is checked against: the wedding's targets and preferences. Pass the
 * venue's headcount (`venueHeadcount`, ADR-076) to check capacity against the guest list of an
 * event held there; without it the guest target is used, as it is for members who cannot see the
 * guest list.
 */
export function fitTargets(
  settings: {
    targetGuestCount: number | null;
    targetBudgetMinor: number | null;
    baseCurrency: string;
    planningPreferences: PlanningPreferences;
  },
  headcount?: VenueHeadcount | null,
): PlanningFitTargets {
  return {
    targetGuestCount: headcount ? headcount.count : settings.targetGuestCount,
    ...(headcount?.source === "event" && { eventListName: headcount.eventName }),
    targetBudgetMinor: settings.targetBudgetMinor,
    baseCurrency: settings.baseCurrency,
    regions: settings.planningPreferences.regions,
    airportMinutes: settings.planningPreferences.airportMinutes,
  };
}
