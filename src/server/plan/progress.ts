import "server-only";
import { buildTeam } from "@/domain/candidates/team";
import { settledNeeds } from "@/domain/inclusions/coverage";
import { todayInZone } from "@/domain/dates/date-only";
import { looksDoneTasks, type ProgressFacts } from "@/domain/tasks/signals";
import { pastDateCount } from "@/domain/tasks/summary";
import { toSummary } from "@/features/plan/mappers";
import { loadTasks } from "@/server/plan/queries";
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

/**
 * Open tasks past their date, counted the way Home counts them (RF-01D): fixed deadlines and
 * suggested dates that slipped, never "Catch up" tasks or ones the wedding's data says look done.
 * Members who can't see the checklist's progress facts still get the date-based count.
 */
export async function loadPastDateCount(access: WorkspaceAccess): Promise<number> {
  const wid = access.wedding.id;
  const [tasks, facts] = await Promise.all([loadTasks(wid), loadProgressFacts(access)]);
  const summaries = tasks.map((t) => toSummary(t, access.wedding.timezone));
  const past = pastDateCount(
    summaries,
    todayInZone(access.wedding.timezone),
    new Set(looksDoneTasks(tasks, facts).keys()),
  );
  return past.fixed + past.suggested;
}
