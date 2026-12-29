import { availabilityLabel, type Availability } from "./input";
import { capacityShortLabel, type PlanningFit } from "./planning-fit";

/**
 * The one warning a short venue row carries on a phone (RF-07E). It picks the most serious thing
 * that is known, in this order, and says nothing when nothing is known to be wrong. A missing price
 * or capacity is not a warning: the row states it plainly where the figure would be, and an unknown
 * check is never reported as a miss.
 *
 * The rest of the fit (every check, with its reason) and the availability stay on the record.
 */
export function rowWarning(
  candidate: { availability: Availability | null },
  fit: Pick<PlanningFit, "checks" | "capacityShort" | "headcountSource">,
): string | null {
  if (fit.capacityShort) return capacityShortLabel(fit);
  if (candidate.availability === "unavailable") return availabilityLabel("unavailable");
  const missed = fit.checks.find(({ state }) => state === "miss");
  if (missed) {
    return (
      {
        Price: "Over your budget",
        Airport: "Far from the airport",
        Region: "Outside your regions",
      }[missed.label] ?? `Doesn’t meet: ${missed.label.toLowerCase()}`
    );
  }
  if (candidate.availability === "limited") return availabilityLabel("limited");
  return null;
}
