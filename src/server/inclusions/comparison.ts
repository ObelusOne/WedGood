import "server-only";
import { compareNeeds, needEstimates, type NeedsComparison } from "@/domain/inclusions/compare";
import { settledNeeds, type CoverageCandidate } from "@/domain/inclusions/coverage";
import {
  buildIncludedRows,
  currentQuoteId,
  type InclusionRecord,
} from "@/domain/inclusions/inclusions";
import { isInclusionStatus, isNeedKey } from "@/domain/inclusions/needs";
import { loadBudget, loadItemCounts } from "@/server/budget/queries";
import { loadProposalsForCandidate } from "@/server/proposals/queries";
import { createUserClient } from "@/server/supabase/server";
import { loadCoverage } from "./queries";

export type NeedsOption = {
  /** Identifies the option in the result: the record id, or a comparison option id. */
  key: string;
  candidate: CoverageCandidate;
  /** Price extras from this quote; otherwise from the record's current quote. */
  quoteId?: string | null;
};

/**
 * Needs for 2–4 records or quotes compared side by side (VEN-2 part 3). Needs the wedding has settled outside
 * the compared group (another kind already covers it, or the couple handles it) get no row; the group is
 * every venue when comparing venues, or every vendor of the compared categories.
 */
export async function loadNeedsComparison(
  workspaceId: string,
  options: readonly NeedsOption[],
  everyone: readonly CoverageCandidate[],
  guestTarget: number | null,
): Promise<NeedsComparison> {
  const picks = options.map((o) => o.candidate);
  const ids = [...new Set(picks.map((p) => p.id))];
  const kinds = new Set(picks.map((p) => p.kind));
  const categories = new Set(picks.map((p) => p.category));
  const inGroup = (c: CoverageCandidate) =>
    c.kind === "venue" ? kinds.has("venue") : categories.has(c.category);
  const supabase = await createUserClient();

  const [inclusionRows, bookings, quotes, outside, budget] = await Promise.all([
    supabase
      .from("candidate_inclusions")
      .select("candidate_id, need, status, quantity, note, evidence, source, confirmed, version")
      .eq("wedding_id", workspaceId)
      .in("candidate_id", ids)
      .limit(100),
    supabase
      .from("commitments")
      .select("candidate_id, proposal_id")
      .eq("wedding_id", workspaceId)
      .eq("status", "active")
      .in("candidate_id", ids),
    Promise.all(ids.map((id) => loadProposalsForCandidate(workspaceId, id))).then(
      (lists) => new Map(ids.map((id, i) => [id, lists[i]!])),
    ),
    loadCoverage(
      workspaceId,
      everyone.filter((c) => !inGroup(c)),
    ),
    loadBudget(workspaceId),
  ]);
  if (inclusionRows.error || bookings.error) throw new Error("Could not load what's included");
  const counts = await loadItemCounts(workspaceId, budget.items);

  const byCandidate = new Map<string, InclusionRecord[]>();
  for (const r of inclusionRows.data) {
    if (!isNeedKey(r.need) || !isInclusionStatus(r.status)) continue;
    const list = byCandidate.get(r.candidate_id) ?? [];
    list.push({
      need: r.need,
      status: r.status,
      quantity: r.quantity,
      note: r.note,
      evidence: r.evidence,
      source: r.source === "website" || r.source === "file" ? r.source : "manual",
      confirmed: r.confirmed,
      version: r.version,
    });
    byCandidate.set(r.candidate_id, list);
  }
  const bookedQuote = new Map(bookings.data.map((b) => [b.candidate_id, b.proposal_id]));

  return compareNeeds({
    options: options.map(({ key, candidate: p, quoteId: wanted }) => {
      const own = quotes.get(p.id) ?? [];
      const quoteId = wanted ?? currentQuoteId(own, bookedQuote.get(p.id) ?? null);
      return {
        id: key,
        category: p.category,
        rows: buildIncludedRows({
          inclusions: byCandidate.get(p.id) ?? [],
          items: [],
          quote: own.find((q) => q.id === quoteId) ?? null,
          booked: p.stage === "booked",
          guestCount: guestTarget,
        }),
      };
    }),
    settled: settledNeeds(outside.coverage),
    estimates: needEstimates(budget.items, guestTarget, counts),
  });
}
