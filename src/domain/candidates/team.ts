import { VENDOR_CATEGORIES, categoryLabel, type CandidateKind } from "./categories";
import type { Coverage } from "@/domain/inclusions/coverage";
import { CATEGORY_NEED, type NeedKey } from "@/domain/inclusions/needs";
import { isActiveStage, type PipelineStage } from "@/domain/proposals/stages";

/**
 * The "My team" view on the Vendors overview: who the couple has booked, who they have chosen but
 * not booked yet, and which kinds of vendor are still open. Booked means the record's status is
 * "booked", which only the booking flow sets (a reviewed commitment), so a chosen quote or a chosen
 * record never counts as booked. A kind with a chosen record counts as decided (ADR-049).
 *
 * Needs-based (VEN-2): with the wedding's coverage, a kind drops out once the need it provides is
 * settled some other way (a venue that includes food stops suggesting a caterer, or the couple says
 * they'll handle it). A need a decided venue or vendor doesn't offer, or offers only at extra cost,
 * is listed with that reason.
 */

/** Kinds most weddings book. An open one with nothing saved still shows as a gentle prompt. */
export const COMMON_CATEGORIES = [
  "venue",
  "photographer",
  "caterer",
  "music",
  "florist",
  "officiant",
] as const;

export type TeamCandidate = {
  id: string;
  kind: CandidateKind;
  category: string;
  name: string;
  stage: PipelineStage;
};

export type TeamGroup<C extends TeamCandidate> = {
  category: string;
  label: string;
  members: C[];
};

export type OpenCategory = {
  /** Unique within the list: the category, or `need:<key>` for a need listed on its own. */
  key: string;
  /** The kind of vendor to look for; null when no single kind provides the need. */
  category: string | null;
  label: string;
  kind: CandidateKind;
  /** The need this entry is for, when there is one. */
  need: NeedKey | null;
  /** Why it is listed, from a decided record: "Rosewood Hall doesn't offer it". */
  reason: string | null;
  /** Saved options still in play (not passed or cancelled). */
  inPlay: number;
};

export type Team<C extends TeamCandidate> = {
  booked: TeamGroup<C>[];
  /** Chosen, not booked yet. Shown apart from booked, with the next step. */
  chosen: TeamGroup<C>[];
  open: OpenCategory[];
};

/** Venue first, then the vendor categories in their usual order; unknown categories last. */
function categoryRank(category: string): number {
  if (category === "venue") return 0;
  const index = VENDOR_CATEGORIES.findIndex((c) => c.value === category);
  return index === -1 ? VENDOR_CATEGORIES.length + 1 : index + 1;
}

const byRank = (a: string, b: string) => categoryRank(a) - categoryRank(b) || a.localeCompare(b);

function grouped<C extends TeamCandidate>(byCategory: Map<string, C[]>): TeamGroup<C>[] {
  return [...byCategory.keys()].sort(byRank).map((category) => ({
    category,
    label: categoryLabel(category),
    members: [...byCategory.get(category)!].sort((a, b) => a.name.localeCompare(b.name)),
  }));
}

function reasonFor(coverage: Coverage | undefined, need: NeedKey | undefined): string | null {
  const n = need && coverage?.needs.find((x) => x.need.key === need);
  if (!n || n.state !== "open") return null;
  if (n.notOfferedBy.length > 0) return `${n.notOfferedBy[0]!.name} doesn't offer it`;
  if (n.extraFrom.length > 0) return `${n.extraFrom[0]!.name} offers it at extra cost`;
  return null;
}

export function buildTeam<C extends TeamCandidate>(
  candidates: readonly C[],
  coverage?: Coverage,
): Team<C> {
  const booked = new Map<string, C[]>();
  const chosen = new Map<string, C[]>();
  const inPlay = new Map<string, number>();
  for (const candidate of candidates) {
    if (candidate.stage === "booked") {
      booked.set(candidate.category, [...(booked.get(candidate.category) ?? []), candidate]);
    } else if (candidate.stage === "chosen") {
      chosen.set(candidate.category, [...(chosen.get(candidate.category) ?? []), candidate]);
    } else if (isActiveStage(candidate.stage)) {
      inPlay.set(candidate.category, (inPlay.get(candidate.category) ?? 0) + 1);
    }
  }

  const settled = new Set(
    coverage?.needs.filter((n) => n.state !== "open").map((n) => n.need.key) ?? [],
  );
  // "Something else" is too vague to call open; it shows only once something is booked in it.
  const openKeys = new Set<string>([...COMMON_CATEGORIES, ...inPlay.keys()]);
  openKeys.delete("other");
  const open: OpenCategory[] = [...openKeys]
    .filter((category) => !booked.has(category) && !chosen.has(category))
    .filter((category) => {
      const need = CATEGORY_NEED[category];
      return !need || !settled.has(need);
    })
    .sort(byRank)
    .map((category) => ({
      key: category,
      category,
      label: categoryLabel(category),
      kind: (category === "venue" ? "venue" : "vendor") as CandidateKind,
      need: CATEGORY_NEED[category] ?? null,
      reason: reasonFor(coverage, CATEGORY_NEED[category]),
      inPlay: inPlay.get(category) ?? 0,
    }));

  // Needs a decided record leaves open (doesn't offer, or only at extra cost) that no entry above
  // already stands for.
  const listed = new Set(open.map((o) => o.need).filter((n): n is NeedKey => n !== null));
  for (const n of coverage?.needs ?? []) {
    if (n.state !== "open" || listed.has(n.need.key)) continue;
    const reason = reasonFor(coverage, n.need.key);
    if (!reason) continue;
    const category = n.need.lookFor;
    open.push({
      key: `need:${n.need.key}`,
      category,
      label: n.need.label,
      kind: "vendor",
      need: n.need.key,
      reason,
      inPlay: category ? (inPlay.get(category) ?? 0) : 0,
    });
  }

  return { booked: grouped(booked), chosen: grouped(chosen), open };
}

/**
 * Where a kind still to choose stands in the loop (FLOW-4): saved, quoted, then compared. One line
 * with the next step, from counts only; nothing is assumed about records not saved.
 */
export function openProgress(inPlay: number, withQuotes: number): string {
  const quotes = Math.min(withQuotes, inPlay);
  if (inPlay === 0) return "Nothing saved yet. Next: find options.";
  if (inPlay === 1) {
    return quotes === 1
      ? "1 option with a quote. Next: choose it or save another."
      : "1 option, no quote yet. Next: ask for a quote.";
  }
  const lead = `${inPlay} options, ${quotes} with ${quotes === 1 ? "a quote" : "quotes"}.`;
  return quotes >= 2 ? `${lead} Next: compare them.` : `${lead} Next: get quotes to compare.`;
}

/**
 * The count line under the My team heading (RD-04B): what is still to choose, chosen and booked,
 * in the order the page lists them. Counts records, not categories, except "still to choose",
 * which counts the kinds and needs listed there. Zero counts are left out, except that a team with
 * nothing at all still says what is open.
 */
export function teamSummary<C extends TeamCandidate>(team: Team<C>): string {
  const members = (groups: TeamGroup<C>[]) => groups.reduce((n, g) => n + g.members.length, 0);
  const parts = [
    team.open.length > 0 && `${team.open.length} still to choose`,
    members(team.chosen) > 0 && `${members(team.chosen)} chosen`,
    members(team.booked) > 0 && `${members(team.booked)} booked`,
  ].filter((p): p is string => typeof p === "string");
  return parts.length > 0 ? parts.join(" · ") : "Everything is chosen or settled";
}
