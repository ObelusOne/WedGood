import "server-only";
import {
  buildCoverage,
  type Coverage,
  type CoverageCandidate,
  type CoverageInclusion,
  type WeddingNeedSetting,
} from "@/domain/inclusions/coverage";
import { GOOD_TO_KNOW_LIMIT, type GoodToKnowItem } from "@/domain/inclusions/good-to-know";
import type { InclusionItem, InclusionRecord } from "@/domain/inclusions/inclusions";
import {
  isInclusionStatus,
  isItemKey,
  isNeedKey,
  isWeddingNeedStatus,
} from "@/domain/inclusions/needs";
import { createUserClient } from "@/server/supabase/server";

/** Documents' titles by id, as the member's own session may read them (none without access). */
async function documentTitles(
  workspaceId: string,
  ids: readonly string[],
): Promise<Map<string, string>> {
  const titles = new Map<string, string>();
  const unique = [...new Set(ids)];
  if (unique.length === 0) return titles;
  const supabase = await createUserClient();
  const docs = await supabase
    .from("documents")
    .select("id, title")
    .eq("wedding_id", workspaceId)
    .in("id", unique)
    .is("archived_at", null);
  for (const d of docs.data ?? []) titles.set(d.id, d.title);
  return titles;
}

/** What one venue or vendor includes (VEN-2). RLS limits both tables to members of the wedding. */
export async function loadInclusions(
  workspaceId: string,
  candidateId: string,
): Promise<{ inclusions: InclusionRecord[]; items: InclusionItem[] }> {
  const supabase = await createUserClient();
  const [rows, itemRows] = await Promise.all([
    supabase
      .from("candidate_inclusions")
      .select("need, status, quantity, note, evidence, source, document_id, confirmed, version")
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
  // A need saved from a file names it only for members who may open documents (RLS refuses the
  // read for everyone else, who see "From a file").
  const titles = await documentTitles(
    workspaceId,
    rows.data.flatMap((r) => (r.document_id ? [r.document_id] : [])),
  );

  const inclusions: InclusionRecord[] = [];
  for (const r of rows.data) {
    if (!isNeedKey(r.need) || !isInclusionStatus(r.status)) continue;
    inclusions.push({
      need: r.need,
      status: r.status,
      quantity: r.quantity,
      note: r.note,
      evidence: r.evidence,
      source: r.source === "website" || r.source === "file" ? r.source : "manual",
      fileTitle: r.document_id ? (titles.get(r.document_id) ?? null) : null,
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
 * A record's Good to know (ADR-082 amendment), in its order. RLS limits the list to members. The file
 * a line came from is named only when the member may open documents: the documents read is refused
 * by RLS for everyone else, who see "From a file".
 */
export async function loadGoodToKnow(
  workspaceId: string,
  candidateId: string,
): Promise<GoodToKnowItem[]> {
  const supabase = await createUserClient();
  const rows = await supabase
    .from("candidate_good_to_know")
    .select("id, body, source, document_id, evidence, version")
    .eq("wedding_id", workspaceId)
    .eq("candidate_id", candidateId)
    .order("position")
    .order("created_at")
    .limit(GOOD_TO_KNOW_LIMIT);
  if (rows.error) throw new Error("Could not load Good to know");
  // A member without documents access reads none: the lines still show, as "From a file".
  const titles = await documentTitles(
    workspaceId,
    rows.data.flatMap((r) => (r.document_id ? [r.document_id] : [])),
  );
  return rows.data.map((r) => {
    const title = r.document_id ? (titles.get(r.document_id) ?? null) : null;
    return {
      id: r.id,
      body: r.body,
      source: r.source === "file" ? "file" : "manual",
      fileTitle: title,
      documentId: title !== null ? r.document_id : null,
      evidence: r.evidence,
      version: r.version,
    };
  });
}

/** Several records' Good to know lines, in order, for a comparison. RLS limits them to members. */
export async function loadGoodToKnowFor(
  workspaceId: string,
  candidateIds: readonly string[],
): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>(candidateIds.map((id) => [id, []]));
  if (candidateIds.length === 0) return out;
  const supabase = await createUserClient();
  const rows = await supabase
    .from("candidate_good_to_know")
    .select("candidate_id, body")
    .eq("wedding_id", workspaceId)
    .in("candidate_id", [...candidateIds])
    .order("position")
    .order("created_at")
    .limit(GOOD_TO_KNOW_LIMIT * candidateIds.length);
  if (rows.error) throw new Error("Could not load Good to know");
  for (const r of rows.data) out.get(r.candidate_id)?.push(r.body);
  return out;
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
