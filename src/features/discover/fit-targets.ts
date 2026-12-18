import type { PlanningFitTargets } from "@/domain/candidates/planning-fit";
import type { PlanningPreferences } from "@/domain/wedding/planning-preferences";

/** What a saved venue or vendor is checked against: the wedding's targets and preferences. */
export function fitTargets(settings: {
  targetGuestCount: number | null;
  targetBudgetMinor: number | null;
  baseCurrency: string;
  planningPreferences: PlanningPreferences;
}): PlanningFitTargets {
  return {
    targetGuestCount: settings.targetGuestCount,
    targetBudgetMinor: settings.targetBudgetMinor,
    baseCurrency: settings.baseCurrency,
    regions: settings.planningPreferences.regions,
    airportMinutes: settings.planningPreferences.airportMinutes,
  };
}
