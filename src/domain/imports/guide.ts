/**
 * What every spreadsheet import explains before a file is chosen (ADR-079): a field guide (what
 * each column is and what a valid value looks like) and a sample sheet that can be downloaded or
 * previewed. Pure and shared by every import; each import supplies its own fields and examples.
 */

/** Example rows in a sample sheet start with this, so they are easy to spot if left in a file. */
export const EXAMPLE_PREFIX = "Example:";

export const EXAMPLE_ROW_WARNING =
  "This is an example row from the sample sheet. Delete it from your file if you don't want it.";

export const isExampleValue = (value: string | null | undefined): boolean =>
  (value ?? "").trimStart().startsWith(EXAMPLE_PREFIX);

/** One field an import can read, as its field guide describes it. */
export type ImportFieldGuide<F extends string> = {
  field: F;
  /** The field's name, as the column picker shows it and the sample sheet heads its column. */
  label: string;
  /** How the guide groups fields ("Contact", "Location"); absent for an import with no groups. */
  group?: string | undefined;
  /**
   * Set when a row cannot be imported without this field: the note shown, such as "Required" or
   * "Required, unless you use First name and Last name".
   */
  required?: string | undefined;
  /** What the field is for, in one sentence. */
  description: string;
  /** What a valid value looks like, in one sentence. */
  accepts: string;
  /** A few valid values, each one exactly as it could be typed into a cell. */
  examples: readonly string[];
  /** Seen only by people with access to private details. */
  private?: boolean | undefined;
};

/** A downloadable sample spreadsheet: these columns, headed by their labels, and these rows. */
export type ImportSampleSheet<F extends string> = {
  /** The download's file name, ending in .csv. */
  fileName: string;
  columns: readonly F[];
  /** Fictional rows, each name starting with `EXAMPLE_PREFIX`. */
  rows: readonly Partial<Record<F, string>>[];
};

/** The header row, then the example rows, ready for `toCsv` or a preview table. */
export function sampleSheetRows<F extends string>(
  sheet: ImportSampleSheet<F>,
  labels: Readonly<Record<F, string>>,
): string[][] {
  return [
    sheet.columns.map((f) => labels[f]),
    ...sheet.rows.map((row) => sheet.columns.map((f) => row[f] ?? "")),
  ];
}

/** The guide's fields in groups, keeping their order; fields without a group form one group. */
export function guideGroups<F extends string>(
  guide: readonly ImportFieldGuide<F>[],
): { label: string | null; fields: ImportFieldGuide<F>[] }[] {
  const groups: { label: string | null; fields: ImportFieldGuide<F>[] }[] = [];
  for (const entry of guide) {
    const label = entry.group ?? null;
    const group = groups.find((g) => g.label === label);
    if (group) group.fields.push(entry);
    else groups.push({ label, fields: [entry] });
  }
  return groups;
}

/** Labels by field, from the guide. */
export function guideLabels<F extends string>(
  guide: readonly ImportFieldGuide<F>[],
): Record<F, string> {
  return Object.fromEntries(guide.map((g) => [g.field, g.label])) as Record<F, string>;
}
