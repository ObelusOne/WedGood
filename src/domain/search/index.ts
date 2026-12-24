/**
 * Search everything (RF-06D, decision D8). Pure and framework-free: how a typed query is cleaned,
 * which kinds of record exist and in what order they are listed, how matches rank, and what the
 * browser may remember. The server decides who may see what (`src/server/search`); nothing here
 * grants access.
 *
 * Search reads names and titles only. A result carries an id, a title and a link, never notes,
 * contact details, dietary or access information, amounts or anything else on the record.
 */

export const SEARCH_MIN_LENGTH = 2;
export const SEARCH_MAX_LENGTH = 80;
/** Results shown for one kind. */
export const SEARCH_GROUP_LIMIT = 5;
/** Rows read for one kind before ranking, so a prefix match is not lost behind earlier substrings. */
export const SEARCH_FETCH_LIMIT = 25;

/** In the order they are listed. */
export const SEARCH_KINDS = [
  "venue",
  "vendor",
  "booking",
  "task",
  "event",
  "guest",
  "household",
] as const;
export type SearchKind = (typeof SEARCH_KINDS)[number];

export function isSearchKind(value: unknown): value is SearchKind {
  return typeof value === "string" && (SEARCH_KINDS as readonly string[]).includes(value);
}

export const SEARCH_KIND_LABELS: Record<SearchKind, { plural: string; singular: string }> = {
  venue: { plural: "Venues", singular: "Venue" },
  vendor: { plural: "Vendors", singular: "Vendor" },
  booking: { plural: "Bookings", singular: "Booking" },
  task: { plural: "Tasks", singular: "Task" },
  event: { plural: "Events", singular: "Event" },
  guest: { plural: "Guests", singular: "Guest" },
  household: { plural: "Households", singular: "Household" },
};

export type SearchResult = {
  kind: SearchKind;
  id: string;
  title: string;
  href: string;
};

export type SearchGroup = { kind: SearchKind; label: string; results: SearchResult[] };

/**
 * What the typed text means: trimmed, whitespace collapsed, capped. Null when it is too short to
 * search. `*` is dropped because the database's pattern filter reads it as a wildcard.
 */
export function normalizeSearchQuery(raw: string): string | null {
  const text = raw
    .replace(/[*\u0000-\u001f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const capped = text.slice(0, SEARCH_MAX_LENGTH).trim();
  return capped.length >= SEARCH_MIN_LENGTH ? capped : null;
}

/** A case-insensitive "contains" pattern with LIKE's own characters taken literally. */
export function containsPattern(query: string): string {
  return `%${query.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

const fold = (text: string) => text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();

/**
 * 0 when the title starts with the query, 1 when a word in it does, 2 when it only contains it, and
 * null when it does not match. Accents and case are ignored, so "jose" finds "José".
 */
export function matchRank(title: string, query: string): 0 | 1 | 2 | null {
  const t = fold(title);
  const q = fold(query);
  if (q === "") return null;
  if (t.startsWith(q)) return 0;
  const at = t.indexOf(q);
  if (at < 0) return null;
  return /[\s\-–—/(&.,']/.test(t.charAt(at - 1)) ? 1 : 2;
}

/**
 * Keeps what matches, best first (then alphabetically), and cuts to `limit`. The database's
 * "contains" filter is looser than this on accents, so this is also the last filter.
 */
export function rankResults(
  results: readonly SearchResult[],
  query: string,
  limit: number = SEARCH_GROUP_LIMIT,
): SearchResult[] {
  return results
    .flatMap((result) => {
      const rank = matchRank(result.title, query);
      return rank === null ? [] : [{ result, rank }];
    })
    .sort(
      (a, b) =>
        a.rank - b.rank ||
        a.result.title.localeCompare(b.result.title) ||
        a.result.id.localeCompare(b.result.id),
    )
    .slice(0, limit)
    .map(({ result }) => result);
}

/** Results by kind in the listed order, leaving out kinds with nothing. */
export function groupResults(results: readonly SearchResult[]): SearchGroup[] {
  return SEARCH_KINDS.flatMap((kind) => {
    const inKind = results.filter((r) => r.kind === kind);
    return inKind.length > 0
      ? [{ kind, label: SEARCH_KIND_LABELS[kind].plural, results: inKind }]
      : [];
  });
}

/** Which kinds this member may search; the server applies the same rule before it asks the database. */
export function searchableKinds(can: { guests: boolean }): SearchKind[] {
  return SEARCH_KINDS.filter((kind) =>
    kind === "guest" || kind === "household" || kind === "event" ? can.guests : true,
  );
}

// ─── Recent items ──────────────────────────────────────────────────────────────────────────────

export const RECENT_LIMIT = 6;

/**
 * Guests and households are never remembered: a name on a shared computer is private information
 * the couple did not ask the browser to keep (docs/10-SECURITY.md).
 */
export const RECENT_KINDS: readonly SearchKind[] = ["venue", "vendor", "booking", "task", "event"];

export function isRememberable(kind: SearchKind): boolean {
  return RECENT_KINDS.includes(kind);
}

/** Adds a chosen result to the front of the list, once, up to the limit. Guests are not kept. */
export function addRecent(recents: readonly SearchResult[], chosen: SearchResult): SearchResult[] {
  if (!isRememberable(chosen.kind)) return [...recents];
  return [chosen, ...recents.filter((r) => !(r.kind === chosen.kind && r.id === chosen.id))].slice(
    0,
    RECENT_LIMIT,
  );
}

/**
 * Reads what the browser stored. It is only a list of places to go back to, so anything that is not
 * exactly that (a stored value edited by hand, an old shape, a link that leaves this workspace) is
 * dropped rather than trusted.
 */
export function parseRecents(raw: string | null, base: string): SearchResult[] {
  if (!raw) return [];
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: SearchResult[] = [];
  for (const item of value) {
    if (typeof item !== "object" || item === null) continue;
    const { kind, id, title, href } = item as Record<string, unknown>;
    if (
      !isSearchKind(kind) ||
      !isRememberable(kind) ||
      typeof id !== "string" ||
      typeof title !== "string" ||
      typeof href !== "string"
    )
      continue;
    if (id.length === 0 || id.length > 64 || title.length === 0 || title.length > 160) continue;
    if (!href.startsWith(`${base}/`) || href.includes("//", base.length) || /[\s\\]/.test(href))
      continue;
    const key = `${kind}:${id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ kind, id, title, href });
    if (out.length === RECENT_LIMIT) break;
  }
  return out;
}

export const recentsKey = (workspaceId: string) => `wedding-search-recents:${workspaceId}`;
