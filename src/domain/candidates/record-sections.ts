/**
 * The sections of a venue or vendor record (RD-04A, ADR-047 as amended by ADR-051). Each keeps its
 * own `?tab=` URL. The facts that say whether it suits the wedding (where it is, price and contact,
 * guests and spaces or the events a vendor works, availability and what's included) are grouped
 * under Fit, so the top level is short enough to read at a glance.
 */

export type RecordSection = { id: string; label: string };

export type RecordSectionGroup =
  | { kind: "section"; section: RecordSection }
  | { kind: "fit"; label: "Info"; sections: readonly RecordSection[] };

/** Section ids under Fit, in order. Only one of `spaces` (venues) and `events` (vendors) applies. */
export const FIT_SECTION_IDS = ["details", "spaces", "events", "availability", "included"] as const;

/** Older links named sections that have since been folded into others, or the other kind's name. */
const ALIASES: Record<string, { venue: string; vendor: string }> = {
  comments: { venue: "notes", vendor: "notes" },
  spaces: { venue: "spaces", vendor: "events" },
  events: { venue: "spaces", vendor: "events" },
};

export function recordSections(input: {
  kind: "venue" | "vendor";
  /** Members who may see files (budget.manage). */
  files: boolean;
  includedCount: number;
  noteCount: number;
  /** Already worded, such as "To-dos (2)". */
  todosLabel: string;
}): RecordSectionGroup[] {
  const venue = input.kind === "venue";
  const one = (id: string, label: string): RecordSectionGroup => ({
    kind: "section",
    section: { id, label },
  });
  return [
    one("overview", "Overview"),
    {
      kind: "fit",
      label: "Info",
      sections: [
        { id: "details", label: "Details" },
        venue ? { id: "spaces", label: "Guests and spaces" } : { id: "events", label: "Events" },
        { id: "availability", label: "Availability" },
        {
          id: "included",
          label:
            input.includedCount > 0
              ? `What's included (${input.includedCount})`
              : "What's included",
        },
      ],
    },
    one("quotes", "Quotes"),
    ...(venue ? [one("scorecard", "Scorecard")] : []),
    one("notes", input.noteCount > 0 ? `Notes (${input.noteCount})` : "Notes"),
    ...(input.files ? [one("files", "Files")] : []),
    one("todos", input.todosLabel),
  ];
}

/** Every section, Fit's flattened in place. */
export function flatSections(groups: readonly RecordSectionGroup[]): RecordSection[] {
  return groups.flatMap((g) => (g.kind === "fit" ? g.sections : [g.section]));
}

/**
 * The section a `?tab=` value opens: its own id, an alias (`comments`, or `spaces`/`events` on the
 * other kind), else Overview, for a stale link or a section this member cannot see.
 */
export function resolveSection(
  param: string | string[] | undefined,
  kind: "venue" | "vendor",
  groups: readonly RecordSectionGroup[],
): string {
  const wanted = Array.isArray(param) ? param[0] : param;
  const id = wanted ? (ALIASES[wanted]?.[kind] ?? wanted) : undefined;
  const all = flatSections(groups);
  return all.find((s) => s.id === id)?.id ?? all[0]?.id ?? "overview";
}

/** Whether a section belongs under Fit. */
export function isFitSection(id: string): boolean {
  return (FIT_SECTION_IDS as readonly string[]).includes(id);
}

/** The href of one section; Overview has no `?tab=`. `back` is carried so the return path survives. */
export function sectionHref(recordPath: string, id: string, back: string | null): string {
  const query = new URLSearchParams();
  if (id !== "overview") query.set("tab", id);
  if (back) query.set("back", back);
  const qs = query.toString();
  return qs ? `${recordPath}?${qs}` : recordPath;
}
