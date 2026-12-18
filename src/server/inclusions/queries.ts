import "server-only";
import {
  buildCoverage,
  type Coverage,
  type CoverageCandidate,
  type CoverageInclusion,
  type WeddingNeedSetting,
} from "@/domain/inclusions/coverage";
import type { InclusionItem, InclusionRecord } from "@/domain/inclusions/inclusions";
import {
  isInclusionStatus,
  isItemKey,
  isNeedKey,
  isWeddingNeedStatus,
} from "@/domain/inclusions/needs";
import { createUserClient } from "@/server/supabase/server";

/** What one venue or vendor includes (VEN-2). RLS limits both tables to members of the wedding. */
export async function loadInclusions(
  workspaceId: string,
  candidateId: string,
): Promise<{ inclusions: InclusionRecord[]; items: InclusionItem[] }> {
  const supabase = await createUserClient();
  const [rows, itemRows] = await Promise.all([
    supabase
      .from("candidate_inclusions")
      .select("need, status, quantity, note, evidence, source, confirmed, version")
      .eq("wedding_id", workspaceId)
      .eq("candidate_id", candidateId)
      .limit(50),
    supabase
      .from("candidate_inclusion_items")
      .select("id, need, item_key, label, quantity, note, position, created_at")
      .eq("wedding_id", workspaceId)
      .eq("candidate_id", candidateId)
      .order("position")
      .order("created_at")
      .limit(500),
  ]);
  if (rows.error || itemRows.error) throw new Error("Could not load what's included");

  const inclusions: InclusionRecord[] = [];
  for (const r of rows.data) {
    if (!isNeedKey(r.need) || !isInclusionStatus(r.status)) continue;
    inclusions.push({
      need: r.need,
      status: r.status,
      quantity: r.quantity,
      note: r.note,
      evidence: r.evidence,
      source: r.source === "website" ? "website" : "manual",
      confirmed: r.confirmed,
      version: r.version,
    });
  }
  const items: InclusionItem[] = [];
  for (const r of itemRows.data) {
    if (!isNeedKey(r.need)) continue;
    items.push({
      id: r.id,
      need: r.need,
      itemKey: isItemKey(r.item_key) ? r.item_key : null,
      label: r.label,
      quantity: r.quantity,
      note: r.note,
    });
  }
  return { inclusions, items };
}

/**
 * Who covers each need across the wedding (VEN-2 part 2): inclusions of every chosen or booked record
 * and the couple's own settings. `candidates` is the wedding's records, already loaded by the page.
 */
export async function loadCoverage(
  workspaceId: string,
  candidates: readonly CoverageCandidate[],
): Promise<{ coverage: Coverage; settings: WeddingNeedSetting[] }> {
  const decided = candidates
    .filter((c) => c.stage === "chosen" || c.stage === "booked")
    .map((c) => c.id);
  const supabase = await createUserClient();
  const [rows, settingRows] = await Promise.all([
    decided.length === 0
      ? Promise.resolve({ data: [], error: null })
      : supabase
          .from("candidate_inclusions")
          .select("candidate_id, need, status")
          .eq("wedding_id", workspaceId)
          .in("candidate_id", decided)
          .limit(5000),
    supabase
      .from("wedding_needs")
      .select("need, status, note, version")
      .eq("wedding_id", workspaceId)
      .limit(50),
  ]);
  if (rows.error || settingRows.error) throw new Error("Could not load your needs");

  const inclusions: CoverageInclusion[] = [];
  for (const r of rows.data) {
    if (isNeedKey(r.need) && isInclusionStatus(r.status))
      inclusions.push({ candidateId: r.candidate_id, need: r.need, status: r.status });
  }
  const settings: WeddingNeedSetting[] = [];
  for (const r of settingRows.data) {
    if (isNeedKey(r.need) && isWeddingNeedStatus(r.status))
      settings.push({ need: r.need, status: r.status, note: r.note, version: r.version });
  }
  return { coverage: buildCoverage({ candidates, inclusions, settings }), settings };
}
