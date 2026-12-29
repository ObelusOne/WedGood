/**
 * Chosen table columns (ADR-077, GC-9). Every page with a Table view lets a person tick which of
 * its columns to show, with Reset back to the page's defaults. The record's name column always
 * shows and is not a choice. The choice is a per-browser display preference for one page of one
 * workspace, stored as the column keys in a cookie; it carries no wedding data and is never shared.
 * List and Grid keep their own fields.
 *
 * A page declares its columns once (each `CollectionColumn`, with `defaultHidden` for those off by
 * default). Keys saved for a column a page no longer has are ignored; a column the page has but the
 * saved choice never mentions stays hidden, because the choice lists what to show.
 */

/** Pages with a Table view, which name their cookie. A page not listed here saves nothing. */
export const COLUMN_PAGES = [
  "guests",
  "invitations",
  "events",
  "tasks",
  "meals",
  "lodging",
  "packages",
  "seating",
  "day-of",
  "bookings",
  "design",
  "compare",
  "members",
  "venues",
  "vendors",
  "discover",
] as const;
export type ColumnPage = (typeof COLUMN_PAGES)[number];

export const isColumnPage = (v: unknown): v is ColumnPage =>
  typeof v === "string" && (COLUMN_PAGES as readonly string[]).includes(v);

const KEY = /^[a-z][a-z0-9_]{0,31}$/i;
/** The most keys a saved choice keeps. */
export const COLUMN_KEYS_MAX = 40;

export type ColumnDeclaration = { key: string; label: string; defaultHidden?: boolean | undefined };

export type ColumnChoice = { key: string; label: string; shown: boolean };

export type ColumnSettings = {
  /** Columns the table leaves out. */
  hidden: ReadonlySet<string>;
  /** Every choosable column in the page's order, with whether it shows. */
  choices: ColumnChoice[];
  /** A saved choice differs from the page's defaults. */
  customized: boolean;
};

/** What the View menu's Columns section needs. */
export type ColumnMenu = ColumnSettings & { workspaceId: string; page: ColumnPage };

/** Reads a saved choice: the keys to show, or null when nothing usable is saved. */
export function parseColumnCookie(raw: string | null | undefined): string[] | null {
  if (typeof raw !== "string") return null;
  // "-" is a saved choice of no columns besides the name.
  if (raw === "-") return [];
  const keys = [...new Set(raw.split(",").map((k) => k.trim()))].filter((k) => KEY.test(k));
  return keys.length === 0 ? null : keys.slice(0, COLUMN_KEYS_MAX);
}

/** The cookie value for the columns to show ("-" for none). */
export function serializeColumns(keys: readonly string[]): string {
  const clean = [...new Set(keys)].filter((k) => KEY.test(k)).slice(0, COLUMN_KEYS_MAX);
  return clean.length === 0 ? "-" : clean.join(",");
}

/** Which of the page's columns show, from its defaults and any saved choice. */
export function columnSettings(
  columns: readonly ColumnDeclaration[],
  saved: readonly string[] | null,
): ColumnSettings {
  const defaults = new Set(columns.filter((c) => !c.defaultHidden).map((c) => c.key));
  const known = saved?.filter((k) => columns.some((c) => c.key === k));
  // A saved choice that names none of this page's columns (all stale) is treated as no choice.
  const shownKeys =
    saved && (saved.length === 0 || (known && known.length > 0)) ? new Set(known) : defaults;
  const choices = columns.map((c) => ({ key: c.key, label: c.label, shown: shownKeys.has(c.key) }));
  return {
    hidden: new Set(choices.filter((c) => !c.shown).map((c) => c.key)),
    choices,
    customized: choices.some((c) => c.shown !== defaults.has(c.key)),
  };
}
