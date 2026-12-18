import { SECTIONS, type PackageOptions, type SectionId } from "./catalog";
import { canonicalJson, type PackageDocument } from "./document";

/**
 * What a package will and will not carry, stated before anything is made and again on the saved
 * copy (RD-07B, docs/11-EXPORTS-AND-OPERATIONS.md). It is derived only from the section ids and
 * options, which already decide the document, so it can never claim more or less than the files
 * contain. Pure and framework-free.
 */

/** Sections that carry money figures. A package without them states no amounts at all. */
export const MONEY_SECTIONS: readonly SectionId[] = ["budget", "payments"];

/** Held back in every package, whatever the sections or options. */
export const NEVER_INCLUDED: readonly string[] = [
  "Guest names, addresses and contact details",
  "Dietary and accessibility details",
  "Links, uploaded files and contracts",
];

export type LeftOut = { id: SectionId; label: string; reason: "not-chosen" | "role" };

export type PackageReview = {
  included: { id: SectionId; label: string; shares: string }[];
  leftOut: LeftOut[];
  /** True when budget or payment figures are in the files. */
  money: boolean;
  /** One line for each private detail, said in either direction. */
  details: { label: string; included: boolean }[];
  neverIncluded: readonly string[];
};

export function reviewPackage(
  sections: readonly SectionId[],
  options: PackageOptions,
  /** Sections the actor asked for but their role cannot include. */
  dropped: readonly SectionId[] = [],
): PackageReview {
  const chosen = new Set(sections);
  const blocked = new Set(dropped);
  return {
    included: SECTIONS.filter((s) => chosen.has(s.id)).map((s) => ({
      id: s.id,
      label: s.label,
      shares: s.shares,
    })),
    leftOut: SECTIONS.filter((s) => !chosen.has(s.id)).map((s) => ({
      id: s.id,
      label: s.label,
      reason: blocked.has(s.id) ? ("role" as const) : ("not-chosen" as const),
    })),
    money: MONEY_SECTIONS.some((id) => chosen.has(id)),
    details: [
      { label: "Contact details on schedule items", included: options.includeContacts },
      { label: "Notes on schedule and design items", included: options.includeNotes },
    ],
    neverIncluded: NEVER_INCLUDED,
  };
}

/** Short sentence for a card: "Overview, Events and Schedule". */
export function listLabels(labels: readonly string[]): string {
  if (labels.length <= 1) return labels.join("");
  return `${labels.slice(0, -1).join(", ")} and ${labels.at(-1)}`;
}

/**
 * Which parts of a saved copy differ from the same request built from today's plan. A part that
 * is in only one of the two counts as changed. `cover` covers the wedding date on the cover page.
 * An empty list means the documents are equal. The saved copy itself never changes.
 */
export function changedParts(
  saved: PackageDocument,
  current: PackageDocument,
): { sections: { id: string; title: string }[]; cover: boolean } {
  const before = new Map(saved.sections.map((s) => [s.id, s]));
  const after = new Map(current.sections.map((s) => [s.id, s]));
  const ids = [...new Set([...before.keys(), ...after.keys()])];
  const sections = ids
    .filter((id) => canonicalJson(before.get(id)?.blocks) !== canonicalJson(after.get(id)?.blocks))
    .map((id) => ({ id, title: (after.get(id) ?? before.get(id))?.title ?? id }));
  return { sections, cover: saved.weddingDate !== current.weddingDate };
}

/** "Schedule and Budget have changed." in the order the document lists them. */
export function changedSentence(parts: ReturnType<typeof changedParts>): string {
  const names = [...parts.sections.map((s) => s.title), ...(parts.cover ? ["Wedding date"] : [])];
  if (names.length === 0) return "";
  return `${listLabels(names)} ${names.length === 1 ? "has" : "have"} changed.`;
}
