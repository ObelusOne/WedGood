/**
 * The check step every spreadsheet import shares (ADR-079): what one row looks like in the
 * review, how many rows will be imported or left out, column samples for the column picker, and
 * a sheet of the rows that need fixing so they can be corrected and imported again. Pure.
 */

export type ImportRowStatus = "ready" | "duplicate" | "invalid";
export type ImportCounts = Record<ImportRowStatus, number>;

/** One row as the review shows it. Each import adds its own details to it. */
export type ImportRowView<F extends string> = {
  /** 1-based line in the spreadsheet, counting the header as line 1. */
  line: number;
  status: ImportRowStatus;
  /** The row's name as read, or as written when it could not be read. */
  name: string;
  /** Its other main details on one line; empty when there are none. */
  summary: string;
  /** What to fix, by field. Set only on a row that needs fixing. */
  errors: Partial<Record<F, string>>;
  /** Things worth knowing that do not stop the import. */
  warnings: string[];
  /** Why the row is a possible duplicate. */
  duplicateOf: string | null;
};

/** Ready rows always; possible duplicates only when the person chose to include them. */
export const isImported = (status: ImportRowStatus, includeDuplicates: boolean): boolean =>
  status === "ready" || (includeDuplicates && status === "duplicate");

export type ImportTally = {
  /** Rows in the file, not counting the header. */
  total: number;
  toImport: number;
  /** Rows left out because they need fixing. */
  invalid: number;
  /** Possible duplicates left out (0 when they are included). */
  duplicatesLeftOut: number;
};

export function importTally(counts: ImportCounts, includeDuplicates: boolean): ImportTally {
  return {
    total: counts.ready + counts.duplicate + counts.invalid,
    toImport: counts.ready + (includeDuplicates ? counts.duplicate : 0),
    invalid: counts.invalid,
    duplicatesLeftOut: includeDuplicates ? 0 : counts.duplicate,
  };
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** "2 rows that need fixing and 1 possible duplicate", or null when nothing is left out. */
export function leftOutPhrase(tally: ImportTally): string | null {
  const parts = [
    tally.invalid > 0 && plural(tally.invalid, "row that needs fixing", "rows that need fixing"),
    tally.duplicatesLeftOut > 0 &&
      plural(tally.duplicatesLeftOut, "possible duplicate", "possible duplicates"),
  ].filter((p): p is string => typeof p === "string");
  return parts.length > 0 ? parts.join(" and ") : null;
}

/** The first value in each column, on one line and shortened, so a column picker can show it. */
export function columnSamples(
  headers: readonly string[],
  rows: readonly (readonly string[])[],
): string[] {
  return headers.map((_, i) => {
    const value = rows.find((r) => (r[i] ?? "").trim() !== "")?.[i] ?? "";
    const line = value.replace(/\s+/g, " ").trim();
    return line.length > 60 ? `${line.slice(0, 57)}…` : line;
  });
}

/** The heading of the column a fix list adds before the file's own columns. */
export const FIX_LIST_HEADING = "What to fix";

/**
 * The rows that need fixing, as a sheet to correct and import again: "What to fix" first, then
 * the file's own columns exactly as they were. Each row's problems are joined into one cell:
 * "Email: That email address doesn't look right. Phone: …". `rows` are the file's data rows in
 * order, so line N is `rows[N - 2]`.
 */
export function fixListSheet<F extends string>(
  headers: readonly string[],
  rows: readonly (readonly string[])[],
  review: readonly ImportRowView<F>[],
  labels: Readonly<Record<F, string>>,
): string[][] {
  const out: string[][] = [[FIX_LIST_HEADING, ...headers]];
  for (const r of review) {
    if (r.status !== "invalid") continue;
    const cells = rows[r.line - 2];
    if (!cells) continue;
    const problems = (Object.entries(r.errors) as [F, string][])
      .map(([field, message]) => `${labels[field] ?? field}: ${message}`)
      .join(" ");
    out.push([problems || "Check this row.", ...headers.map((_, i) => cells[i] ?? "")]);
  }
  return out;
}

/** A file name for a fix list: "guests.csv" becomes "guests-to-fix.csv". */
export function fixListFileName(source: string, fallback: string): string {
  const base = source
    .replace(/\.[a-z0-9]{1,5}$/i, "")
    .replace(/[^a-z0-9-_ ]+/gi, "")
    .trim()
    .replace(/\s+/g, "-")
    .toLowerCase();
  return `${base || fallback}-to-fix.csv`;
}
