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
  { need: "florals", pattern: /\b(flowers?|florals?|florists?|centerpieces?|centrepieces?)\b/ },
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

// "Exclusive" means a must-use vendor only when it names one ("exclusive caterer", "we work
// exclusively with…"); "exclusive access" or "exclusive use" of a space is about privacy (2026-12-18).
const MUST_USE =
  /\b(exclusive(?:ly)? (?:with |by )?(?:in-house |on-site )?(?:caterers?|catering|vendors?|providers?|bar|beverage|florists?|photographers?|djs?|bands?|rentals?|coordinators?|planners?)|(?:caterers?|catering|vendors?|providers?|bar|beverage) (?:is|are) exclusive|work(?:s)? exclusively with|in-house [a-z ]*(?:is |are )?(?:required|mandatory)|must use (?:our|the venue'?s?)|no outside|outside [a-z ]*(?:is |are )?not (?:permitted|allowed))\b/;
// Contractions count: "Tables aren't included" says not offered, never included (2026-12-18).
const NOT_OFFERED =
  /\b(not included|not provided|not offered|not part of|do(?:es)? not (?:provide|offer|include)|don'?t (?:provide|offer|include)|doesn'?t (?:provide|offer|include)|(?:aren'?t|isn'?t|wasn'?t|weren'?t|won'?t be) (?:included|provided|offered|available|part of)|not available|exclud(?:e|es|ed)|bring your own|byob?)\b/;
const EXTRA =
  /\b(additional (?:fee|charge|cost)|extra (?:fee|charge|cost)|(?:is|are) extra|costs? extra|at extra cost|for an additional|for an extra|available for a fee|for a fee|at an additional|charged separately|sold separately|surcharge|add-?ons?|upgrade)\b/;
// "including" is left out: it joins a list ("…including her favourite flowers") rather than saying
// what a package comes with.
const INCLUDED = /\b(includ(?:e|es|ed)|complimentary|comes with|provided)\b/;
// Form fields and requests to the visitor ("ADDRESS * Please include the city") describe what they
// want from you, not what they offer.
// "Please note…" stays: it often says what is not permitted.
const NOT_A_STATEMENT =
  /\*|\bplease (?:just )?(?:include|enter|list|share|tell us|select|fill|add|let us know)\b/;

/**
 * Clauses short enough to say one thing; long run-on text is skipped rather than guessed at. A
 * contrast ("…are included, while linens are extra") starts a new clause, so each half keeps its
 * own status.
 */
function clauses(text: string): string[] {
  return text
    .split(/[.;!?\n•·|]+|,?\s+(?:while|whereas|but|however|although|except)\s+/i)
    .map((c) => c.replace(/\s+/g, " ").trim())
    .filter((c) => c.length >= 8 && c.length <= 240);
}

/** Words too common in business names to tell one place from another. */
const GENERIC_NAME_WORDS = new Set([
  "the",
  "and",
  "of",
  "at",
  "by",
  "on",
  "co",
  "company",
  "inc",
  "llc",
  "wedding",
  "weddings",
  "venue",
  "venues",
  "event",
  "events",
  "group",
  "studio",
  "studios",
]);

/** The distinctive words of a business name, lower case: "Hutton Brickyards" → hutton, brickyards. */
export function nameWords(name: string): string[] {
  return (
    name
      .toLowerCase()
      .normalize("NFKD")
      .replace(/\p{M}/gu, "")
      .match(/[\p{L}\p{N}]+/gu) ?? []
  ).filter((w) => w.length >= 3 && !GENERIC_NAME_WORDS.has(w));
}

/**
 * Text about some other place: "At Edgewood Mansion, meals are included" on a listing page that also
 * covers this venue. A clause opening "at" a capitalised name that shares no word with this record's
 * name is skipped, so another venue's package is never read as this one's.
 */
function aboutAnotherPlace(clause: string, ownWords: readonly string[]): boolean {
  if (ownWords.length === 0) return false;
  const named = /(?:^|[\s,])[Aa]t\s+((?:[A-Z][\p{L}'’&-]*\s*){1,5})/u.exec(clause);
  if (!named?.[1]) return false;
  const words = nameWords(named[1]);
  return words.length > 0 && !words.some((w) => ownWords.includes(w));
}

const RANK: Record<InclusionStatus, number> = {
  must_use: 0,
  included: 1,
  extra: 2,
  not_offered: 3,
};

/**
 * At most one finding per need; a stronger statement wins over a weaker one. With the record's
 * `name`, clauses about another named place are skipped.
 */
export function findInclusions(text: string, options: { name?: string } = {}): WebsiteFinding[] {
  const found = new Map<NeedKey, WebsiteFinding>();
  const ownWords = options.name ? nameWords(options.name) : [];
  for (const clause of clauses(text)) {
    // Curly apostrophes read like straight ones: "aren’t" is "aren't".
    const lower = clause.toLowerCase().replace(/[’‘]/g, "'");
    if (NOT_A_STATEMENT.test(lower)) continue;
    if (aboutAnotherPlace(clause, ownWords)) continue;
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

/**
 * Whether a site is the business's own: its host carries a distinctive word of the name
 * ("huttonbrickyards.com" for Hutton Brickyards). A listing or directory page about them is not,
 * and its other pages describe other businesses, so only that one page is read.
 */
export function looksLikeOwnSite(hostname: string, name: string): boolean {
  const host = hostname.toLowerCase().replace(/^www\./, "");
  return nameWords(name).some((w) => host.includes(w));
}
