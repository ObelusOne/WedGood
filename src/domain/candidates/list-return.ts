/**
 * The way back from a venue or vendor record to the list it was opened from, as it was left: the
 * same search, filters, places, layout and sort, landing on that record's row (RD-04A,
 * docs/04-UX-FLOWS.md "Preserve the originating filtered view when returning").
 *
 * The list passes `back` to the record link: which list (`venues`, `vendors` or `saved`, the mixed
 * All saved list) and its query. Only that list's own parameters survive, each a short value, so
 * `back` can never point anywhere but one of the three lists of this workspace.
 */

import { cleanPlanBack, planReturn } from "@/domain/tasks/return-path";

export type CandidateList = "venues" | "vendors" | "saved";

const LISTS: Record<CandidateList, string> = {
  venues: "discover/venues",
  vendors: "discover/vendors",
  saved: "discover",
};

/** The lists' query parameters, in the order they are written back. */
const KEPT = [
  "q",
  "stage",
  "category",
  "venueCategory",
  "favorites",
  "price",
  "seated",
  "unknown",
  "country",
  "state",
  "region",
  "city",
  "review",
  "layout",
  "spacing",
  "sort",
  "dir",
];
const MAX_VALUE = 120;

type Query = Readonly<Record<string, string | readonly string[] | undefined>>;

/** The list's current query, kept parameters only, as a query string without "?" ("" if none). */
export function candidateListQuery(query: Query): string {
  const params = new URLSearchParams();
  for (const key of KEPT) {
    const raw = query[key];
    const value = typeof raw === "string" ? raw.trim() : undefined;
    if (value && value.length <= MAX_VALUE) params.set(key, value);
  }
  return params.toString();
}

/** The DOM id of a record's row on a list. */
export const candidateRowId = (candidateId: string) => `candidate-${candidateId}`;

/** The `back` value a list gives its record links. */
export function candidateBack(list: CandidateList, listQuery: string): string {
  return listQuery ? `${list}?${listQuery}` : list;
}

/** A record's page, carrying the list it came from so its back link returns to the same view. */
export function candidateHref(base: string, candidateId: string, back: string | null): string {
  const path = `${base}/discover/${candidateId}`;
  return back ? `${path}?${new URLSearchParams({ back })}` : path;
}

/** Splits `back` into a known list and its kept query; null for anything else. */
function parseBack(back: string | undefined): { list: CandidateList; query: string } | null {
  const raw = typeof back === "string" ? back.slice(0, 2000) : "";
  const at = raw.indexOf("?");
  const name = at === -1 ? raw : raw.slice(0, at);
  const list = (Object.keys(LISTS) as CandidateList[]).find((l) => l === name);
  if (!list) return null;
  const params = new URLSearchParams(at === -1 ? "" : raw.slice(at + 1));
  return { list, query: candidateListQuery(Object.fromEntries(params.entries())) };
}

/** `back` cleaned to a list and its kept parameters, for carrying across the record's sections. */
export function cleanBack(back: string | undefined): string | null {
  const parsed = parseBack(back);
  // A record opened from the Checklist or Needs attention returns there (RD-03C).
  return parsed ? candidateBack(parsed.list, parsed.query) : cleanPlanBack(back);
}

/**
 * Where a record's back link goes, workspace-relative, and the list's name for the crumb. A missing
 * or unrecognised `back` gives the record's own kind list, without a row anchor (it came from
 * somewhere else, such as My team, a direct link or a reminder).
 */
export function candidateListReturn(
  back: string | undefined,
  kind: "venue" | "vendor",
  candidateId: string,
): { path: string; label: string } {
  const parsed = parseBack(back);
  const plan = parsed ? null : planReturn(back);
  if (plan) return plan;
  if (!parsed) {
    const list: CandidateList = kind === "venue" ? "venues" : "vendors";
    return { path: LISTS[list], label: labelFor(list) };
  }
  const { list, query } = parsed;
  return {
    path: `${LISTS[list]}${query ? `?${query}` : ""}#${candidateRowId(candidateId)}`,
    label: labelFor(list),
  };
}

function labelFor(list: CandidateList): string {
  return list === "venues" ? "Venues" : list === "vendors" ? "Vendors" : "All saved";
}
