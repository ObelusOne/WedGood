/**
 * What a venue's or vendor's own website says it includes (VEN-2 part 3, ADR-049). Parsing, not
 * interpretation: the page is untrusted text, matched against fixed phrases, and nothing it says is
 * followed as an instruction. Every result is saved unconfirmed with the words it came from, for the
 * couple to check.
 */
import type { InclusionStatus, NeedKey } from "./needs";

export type WebsiteFinding = {
  need: NeedKey;
  status: InclusionStatus;
  /** The words it came from, trimmed, saved as the finding's evidence: “Tables and chairs are included”. */
  evidence: string;
};

const KEYWORDS: readonly { need: NeedKey; pattern: RegExp }[] = [
  { need: "food", pattern: /\b(cater(?:ing|er|ers)|food|meals?|dinner|menu)\b/ },
  { need: "bar", pattern: /\b(bar|bartend(?:ing|ers?)|alcohol|beverages?|drinks?|wine)\b/ },
  { need: "cake", pattern: /\b(cakes?|desserts?|cake cutting)\b/ },
  { need: "florals", pattern: /\b(flowers?|floral|florist|centerpieces?|centrepieces?)\b/ },
  { need: "rentals", pattern: /\b(tables?|chairs?|china|flatware|glassware|place settings?)\b/ },
  { need: "linens", pattern: /\b(linens?|tablecloths?|napkins?)\b/ },
  { need: "lighting", pattern: /\b(lighting|uplighting|string lights|chandeliers?)\b/ },
  { need: "music", pattern: /\b(dj|sound system|pa system|live music|band)\b/ },
  { need: "photography", pattern: /\b(photograph(?:y|er|ers))\b/ },
  { need: "coordination", pattern: /\b(coordinat(?:or|ors|ion)|planner|day-of)\b/ },
  {
    need: "lodging",
    pattern: /\b(guest rooms?|overnight|accommodations?|lodging|cottages?|suites for guests)\b/,
  },
  {
    need: "getting_ready",
    pattern: /\b(bridal suite|getting[- ]ready|dressing rooms?|groom'?s? (?:room|suite))\b/,
  },
  { need: "transport", pattern: /\b(shuttles?|transportation|valet)\b/ },
  { need: "staffing", pattern: /\b(staff|servers|wait staff|event staff|attendants?)\b/ },
  { need: "setup_cleanup", pattern: /\b(set[- ]?up|clean[- ]?up|breakdown|tear[- ]?down)\b/ },
];

const MUST_USE =
  /\b(exclusive(?:ly)?|in-house [a-z ]*(?:is |are )?(?:required|mandatory)|must use (?:our|the venue'?s?)|no outside|outside [a-z ]*(?:is |are )?not (?:permitted|allowed))\b/;
const NOT_OFFERED =
  /\b(not included|not provided|do(?:es)? not (?:provide|offer|include)|don'?t (?:provide|offer|include)|not available)\b/;
const EXTRA =
  /\b(additional (?:fee|charge|cost)|extra (?:fee|charge|cost)|for an additional|for an extra|available for a fee|at an additional|upgrade)\b/;
// "including" is left out: it joins a list ("…including her favourite flowers") rather than saying
// what a package comes with.
const INCLUDED = /\b(includ(?:e|es|ed)|complimentary|comes with|provided)\b/;
// Form fields and requests to the visitor ("ADDRESS * Please include the city") describe what they
// want from you, not what they offer.
// "Please note…" stays: it often says what is not permitted.
const NOT_A_STATEMENT =
  /\*|\bplease (?:just )?(?:include|enter|list|share|tell us|select|fill|add|let us know)\b/;

/** Clauses short enough to say one thing; long run-on text is skipped rather than guessed at. */
function clauses(text: string): string[] {
  return text
    .split(/[.;!?\n•·|]+/)
    .map((c) => c.replace(/\s+/g, " ").trim())
    .filter((c) => c.length >= 8 && c.length <= 240);
}

const RANK: Record<InclusionStatus, number> = {
  must_use: 0,
  included: 1,
  extra: 2,
  not_offered: 3,
};

/** At most one finding per need; a stronger statement wins over a weaker one. */
export function findInclusions(text: string): WebsiteFinding[] {
  const found = new Map<NeedKey, WebsiteFinding>();
  for (const clause of clauses(text)) {
    const lower = clause.toLowerCase();
    if (NOT_A_STATEMENT.test(lower)) continue;
    const status: InclusionStatus | null = MUST_USE.test(lower)
      ? "must_use"
      : NOT_OFFERED.test(lower)
        ? "not_offered"
        : EXTRA.test(lower)
          ? "extra"
          : INCLUDED.test(lower)
            ? "included"
            : null;
    if (!status) continue;
    for (const { need, pattern } of KEYWORDS) {
      if (!pattern.test(lower)) continue;
      const prev = found.get(need);
      if (prev && RANK[prev.status] <= RANK[status]) continue;
      found.set(need, { need, status, evidence: clause.slice(0, 200) });
    }
  }
  return [...found.values()];
}
