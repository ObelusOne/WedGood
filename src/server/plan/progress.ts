import "server-only";
import { buildTeam } from "@/domain/candidates/team";
import { settledNeeds } from "@/domain/inclusions/coverage";
import type { ProgressFacts } from "@/domain/tasks/signals";
import { hasCapability, type WorkspaceAccess } from "@/server/auth/workspace-guard";
import { loadCandidates } from "@/server/candidates/queries";
import { loadEventDemand } from "@/server/events/demand";
import { loadCoverage } from "@/server/inclusions/queries";
import { loadHomeCounts, loadWeddingSettings } from "@/server/workspace/queries";

/**
 * What the wedding's data says about progress, for the checklist's "looks done" suggestions
 * (FLOW-5). Guest figures only for people who manage guests.
 */
export async function loadProgressFacts(access: WorkspaceAccess): Promise<ProgressFacts> {
  const wid = access.wedding.id;
  const canGuests = hasCapability(access, "guests.manage");
  const [settings, candidates, counts, demand] = await Promise.all([
    loadWeddingSettings(wid),
    loadCandidates(wid),
    canGuests ? loadHomeCounts(wid) : Promise.resolve(null),
    canGuests
      ? loadEventDemand(wid, { canManageGuests: true, shareGuestTotals: true })
      : Promise.resolve(null),
  ]);
  const { coverage } = await loadCoverage(wid, candidates);
  const team = buildTeam(candidates, coverage);
  let invited = 0;
  let replied = 0;
  for (const d of demand?.byEvent.values() ?? []) {
    invited += d.invited;
    replied += d.yes + d.no;
  }
  return {
    hasDate: settings.date !== null,
    hasBudgetTarget: settings.targetBudgetMinor !== null,
    guests: counts ? { onList: counts.guestCount, invited, replied } : null,
    decided: new Set([...team.booked, ...team.chosen].map((g) => g.category)),
    booked: new Set(team.booked.map((g) => g.category)),
    foodSettled: settledNeeds(coverage).has("food"),
  };
}
