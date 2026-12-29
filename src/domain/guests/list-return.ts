/**
 * The way back from a guest's page to the guest list as it was left: the same search, event,
 * filters, archive view and presentation, landing on that guest's row (RD-05A, docs/04-UX-FLOWS.md
 * "Preserve the originating filtered view when returning").
 *
 * The list passes its query to the guest link as `back`. Only the list's own parameters survive,
 * each a short value, so `back` can never point anywhere but the guest list of this workspace.
 */

/** The guest list's query parameters, in the order they are written back. */
const KEPT = [
  "q",
  "event",
  "reply",
  "age",
  "tag",
  "priority",
  "side",
  "party",
  "on",
  "view",
  "layout",
  "spacing",
  "sort",
  "dir",
];
const MAX_VALUE = 100;

type Query = Readonly<Record<string, string | readonly string[] | undefined>>;

/** The list's current query, kept parameters only, as a query string without "?" ("" if none). */
export function listQueryString(query: Query): string {
  const params = new URLSearchParams();
  for (const key of KEPT) {
    const raw = query[key];
    const value = typeof raw === "string" ? raw.trim() : undefined;
    if (value && value.length <= MAX_VALUE) params.set(key, value);
  }
  return params.toString();
}

/** A guest's page, carrying the list's query so its back link returns to the same view. */
export function guestHref(base: string, guestId: string, listQuery: string): string {
  const path = `${base}/guests/${guestId}`;
  return listQuery ? `${path}?${new URLSearchParams({ back: listQuery })}` : path;
}

/** The DOM id of a guest's row on the list. */
export const guestRowId = (guestId: string) => `guest-${guestId}`;

/**
 * The workspace-relative path back to the list (for the breadcrumb): `back` cleaned to the list's
 * own parameters, then the guest's row. Anything else in `back` is dropped.
 */
export function guestListReturn(back: string | undefined, guestId: string): string {
  const parsed = new URLSearchParams(typeof back === "string" ? back.slice(0, 2000) : "");
  const query = listQueryString(Object.fromEntries(parsed.entries()));
  return `guests${query ? `?${query}` : ""}#${guestRowId(guestId)}`;
}
