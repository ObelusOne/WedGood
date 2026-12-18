/**
 * Who covers each of the wedding's needs (VEN-2, ADR-049), as pure data.
 *
 * Only decided records count: chosen ("offered", not committed) or booked ("confirmed"). A record
 * covers a need when its What's included tab says included or must use theirs, or, with nothing
 * said there, when the need is the one its kind provides (a caterer covers food). "Extra cost" is
 * an offer, not coverage: the couple hasn't taken it. The couple can also say a need is handled by
 * them or family, or not needed. Nothing here is money.
 */
import type { CandidateKind } from "@/domain/candidates/categories";
import type { PipelineStage } from "@/domain/proposals/stages";
import {
  CATEGORY_NEED,
  NEEDS,
  type InclusionStatus,
  type Need,
  type NeedKey,
  type WeddingNeedStatus,
} from "./needs";

export type CoverageCandidate = {
  id: string;
  name: string;
  kind: CandidateKind;
  category: string;
  stage: PipelineStage;
};

export type CoverageInclusion = { candidateId: string; need: NeedKey; status: InclusionStatus };

export type WeddingNeedSetting = {
  need: NeedKey;
  status: WeddingNeedStatus;
  note: string | null;
  version: number;
};

export type DecidedStage = "booked" | "chosen";

export type Provider = {
  id: string;
  name: string;
  stage: DecidedStage;
  /** How it covers the need: marked on its tab, or by being that kind of vendor. */
  via: "inclusion" | "kind";
  mustUse: boolean;
};

export type NeedCoverage = {
  need: Need;
  /** Booked or chosen when a record covers it; otherwise the couple's setting, or open. */
  state: DecidedStage | WeddingNeedStatus | "open";
  /** Records that cover it, booked first, then by name. */
  providers: Provider[];
  /** Decided records that offer it at extra cost (not taken yet). */
  extraFrom: { id: string; name: string }[];
  /** Decided records that say they don't offer it. */
  notOfferedBy: { id: string; name: string }[];
  setting: WeddingNeedSetting | null;
};

type Ref = { id: string; name: string; stage: DecidedStage };

export type CoverageWarning =
  /** `requiredBy` says you must use theirs, and `other` covers the same need. */
  | { kind: "must_use_conflict"; need: Need; requiredBy: Ref; other: Ref }
  /** Two or more bookings cover the same need. */
  | { kind: "double_booked"; need: Need; records: Ref[] };

export type Coverage = { needs: NeedCoverage[]; warnings: CoverageWarning[] };

const decided = (stage: PipelineStage): stage is DecidedStage =>
  stage === "booked" || stage === "chosen";

const byStageThenName = (a: Provider, b: Provider) =>
  (a.stage === b.stage ? 0 : a.stage === "booked" ? -1 : 1) || a.name.localeCompare(b.name);

export function buildCoverage(input: {
  candidates: readonly CoverageCandidate[];
  inclusions: readonly CoverageInclusion[];
  settings: readonly WeddingNeedSetting[];
}): Coverage {
  const records = input.candidates.filter((c) => decided(c.stage));
  const marked = new Map<string, InclusionStatus>();
  for (const i of input.inclusions) marked.set(`${i.candidateId}:${i.need}`, i.status);
  const settings = new Map(input.settings.map((s) => [s.need, s]));

  const needs: NeedCoverage[] = NEEDS.map((need) => {
    const providers: Provider[] = [];
    const extraFrom: NeedCoverage["extraFrom"] = [];
    const notOfferedBy: NeedCoverage["notOfferedBy"] = [];
    for (const r of records) {
      const stage = r.stage as DecidedStage;
      const status = marked.get(`${r.id}:${need.key}`);
      const ref = { id: r.id, name: r.name };
      if (status === "included" || status === "must_use") {
        providers.push({ ...ref, stage, via: "inclusion", mustUse: status === "must_use" });
      } else if (status === "extra") {
        extraFrom.push(ref);
      } else if (status === "not_offered") {
        notOfferedBy.push(ref);
      } else if (CATEGORY_NEED[r.category] === need.key) {
        providers.push({ ...ref, stage, via: "kind", mustUse: false });
      }
    }
    providers.sort(byStageThenName);
    const setting = settings.get(need.key) ?? null;
    const state: NeedCoverage["state"] = providers.some((p) => p.stage === "booked")
      ? "booked"
      : providers.length > 0
        ? "chosen"
        : (setting?.status ?? "open");
    return { need, state, providers, extraFrom, notOfferedBy, setting };
  });

  const warnings: CoverageWarning[] = [];
  for (const n of needs) {
    const conflicts: CoverageWarning[] = [];
    for (const required of n.providers.filter((p) => p.mustUse)) {
      for (const other of n.providers) {
        if (other.id === required.id) continue;
        conflicts.push({
          kind: "must_use_conflict",
          need: n.need,
          requiredBy: { id: required.id, name: required.name, stage: required.stage },
          other: { id: other.id, name: other.name, stage: other.stage },
        });
      }
    }
    warnings.push(...conflicts);
    const booked = n.providers.filter((p) => p.stage === "booked");
    // A must-use conflict already names the same records; don't say it twice.
    if (booked.length >= 2 && conflicts.length === 0) {
      warnings.push({
        kind: "double_booked",
        need: n.need,
        records: booked.map((p) => ({ id: p.id, name: p.name, stage: p.stage })),
      });
    }
  }
  return { needs, warnings };
}

/** Needs no longer to be found: covered by a decided record, handled by the couple, or not needed. */
export function settledNeeds(coverage: Coverage): Set<NeedKey> {
  return new Set(coverage.needs.filter((n) => n.state !== "open").map((n) => n.need.key));
}

/** The warnings that name one record. */
export function warningsFor(coverage: Coverage, candidateId: string): CoverageWarning[] {
  return coverage.warnings.filter((w) =>
    w.kind === "must_use_conflict"
      ? w.requiredBy.id === candidateId || w.other.id === candidateId
      : w.records.some((r) => r.id === candidateId),
  );
}

const verb = (stage: DecidedStage) => (stage === "booked" ? "booked" : "chosen");

function list(names: readonly string[]): string {
  if (names.length <= 2) return names.join(" and ");
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** One plain sentence for a warning. */
export function warningText(w: CoverageWarning): string {
  const need = w.need.label.toLowerCase();
  if (w.kind === "must_use_conflict") {
    return `${w.requiredBy.name} (${verb(w.requiredBy.stage)}) says you must use its own ${need}, but ${w.other.name} is also ${verb(w.other.stage)} for it. Check with ${w.requiredBy.name} before you rely on both.`;
  }
  return `${w.need.label} is covered by ${w.records.length} bookings: ${list(w.records.map((r) => r.name))}. If that isn't on purpose (for example, different events), one may not be needed.`;
}
