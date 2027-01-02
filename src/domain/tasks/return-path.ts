/**
 * The way back from a record or tool to the list it was opened from (RD-03C, RD-07C, ADR-080,
 * docs/04-UX-FLOWS.md "Preserve the originating filtered view when returning"): the Checklist as it
 * was left (same "Related to" filter, layout and sort), Needs attention, Shared with you (the
 * incoming comments under Home), landing on the row; or, for an event's pages opened from another
 * section, that section's page: Seating, Meals, Budget, the Guests Dashboard or Invitations &
 * replies (on the same event's tab).
 *
 * Links carry it as `back`: an origin's name, optionally followed by its own parameters (`?about=…`
 * for the Checklist, `?tab=…` for Invitations & replies) and a row anchor (`#task-[id]`,
 * `#attention-[key]` or `#comment-[id]`). Only those origins, their own parameters and an anchor of
 * the matching shape survive, so `back` can never lead outside this wedding's own pages.
 */

export type PlanOrigin =
  | "checklist"
  | "attention"
  | "shared"
  | "seating"
  | "meals"
  | "budget"
  | "dashboard"
  | "invitations";

type Origin = {
  path: string;
  label: string;
  /** The origin's own query parameters, in the order they are written back. */
  kept?: readonly string[];
  /** The shape of a row anchor on the origin's page. */
  anchor?: RegExp;
  /**
   * The origin is a page of another section that opens an event's pages (ADR-080): while there,
   * the menu keeps this page marked instead of Plan › Events.
   */
  marks?: true;
};

/** The Checklist's own query parameters, in the order they are written back. */
const CHECKLIST_KEPT = ["about", "layout", "sort", "dir"] as const;

const ORIGINS: Record<PlanOrigin, Origin> = {
  checklist: {
    path: "plan",
    label: "Checklist",
    kept: CHECKLIST_KEPT,
    anchor: /^task-[0-9a-f-]{36}$/i,
  },
  attention: {
    path: "plan/attention",
    label: "Needs attention",
    anchor: /^attention-[\w:.-]{1,160}$/,
  },
  shared: { path: "shared", label: "Shared with you", anchor: /^comment-[0-9a-f-]{36}$/i },
  seating: { path: "seating", label: "Seating", marks: true },
  meals: { path: "plan/meals", label: "Meals", marks: true },
  budget: { path: "plan/budget", label: "Budget", marks: true },
  dashboard: { path: "guests/overview", label: "Dashboard", marks: true },
  // The event's tab on Invitations & replies (`tab=event-[id]`), or another of its tabs.
  invitations: {
    path: "guests/invitations",
    label: "Invitations & replies",
    kept: ["tab"],
    marks: true,
  },
};

const NAMES = Object.keys(ORIGINS) as PlanOrigin[];
const MAX_VALUE = 120;

type Query = Readonly<Record<string, string | readonly string[] | undefined>>;

function keptQuery(keys: readonly string[], query: Query): string {
  const params = new URLSearchParams();
  for (const key of keys) {
    const raw = query[key];
    const value = typeof raw === "string" ? raw.trim() : undefined;
    if (value && value.length <= MAX_VALUE) params.set(key, value);
  }
  return params.toString();
}

/** The Checklist's current query, kept parameters only, without "?" ("" if none). */
export function checklistQuery(query: Query): string {
  return keptQuery(CHECKLIST_KEPT, query);
}

/** The `back` value for a link opened from a row of one of the origins. */
export function planBack(origin: PlanOrigin, listQuery: string, anchor?: string): string {
  const spec = ORIGINS[origin];
  const query = spec.kept && listQuery ? keptQuery(spec.kept, queryOf(listQuery)) : "";
  const hash = anchor && spec.anchor?.test(anchor) ? `#${anchor}` : "";
  return `${origin}${query ? `?${query}` : ""}${hash}`;
}

/** Adds `back` to a workspace-relative or absolute in-app href, before any fragment it has. */
export function withBack(href: string, back: string): string {
  const hashAt = href.indexOf("#");
  const path = hashAt === -1 ? href : href.slice(0, hashAt);
  const hash = hashAt === -1 ? "" : href.slice(hashAt);
  const qAt = path.indexOf("?");
  const params = new URLSearchParams(qAt === -1 ? "" : path.slice(qAt + 1));
  params.set("back", back);
  return `${qAt === -1 ? path : path.slice(0, qAt)}?${params.toString()}${hash}`;
}

const queryOf = (raw: string): Query => Object.fromEntries(new URLSearchParams(raw));

/** `back` split into a known origin, its kept parameters and a matching anchor; or null. */
function parse(
  back: string | null | undefined,
): { origin: PlanOrigin; query: string; anchor: string } | null {
  const raw = typeof back === "string" ? back.slice(0, 2000) : "";
  const hashAt = raw.indexOf("#");
  const head = hashAt === -1 ? raw : raw.slice(0, hashAt);
  const anchor = hashAt === -1 ? "" : raw.slice(hashAt + 1);
  const qAt = head.indexOf("?");
  const name = qAt === -1 ? head : head.slice(0, qAt);
  const origin = NAMES.find((o) => o === name);
  if (!origin) return null;
  const spec = ORIGINS[origin];
  return {
    origin,
    query: spec.kept ? keptQuery(spec.kept, queryOf(qAt === -1 ? "" : head.slice(qAt + 1))) : "",
    anchor: anchor && spec.anchor?.test(anchor) ? anchor : "",
  };
}

/**
 * Where `back` returns to, workspace-relative, with the list's name; null for anything that is not
 * one of the origins (the caller then uses its own parent).
 */
export function planReturn(
  back: string | null | undefined,
): { path: string; label: string } | null {
  const parsed = parse(back);
  if (!parsed) return null;
  const spec = ORIGINS[parsed.origin];
  const query = parsed.query ? `?${parsed.query}` : "";
  const hash = parsed.anchor ? `#${parsed.anchor}` : "";
  return { path: `${spec.path}${query}${hash}`, label: spec.label };
}

/** `back` cleaned to a known origin, its kept parameters and anchor, for carrying further; or null. */
export function cleanPlanBack(back: string | null | undefined): string | null {
  const parsed = parse(back);
  return parsed ? planBack(parsed.origin, parsed.query, parsed.anchor || undefined) : null;
}

/**
 * The menu page to keep marked for `back`, by its path (`seating` for Guests › Seating), when the
 * origin is a page of another section that opens an event's pages (ADR-080); otherwise null, and
 * the menu follows the route as before.
 */
export function originMenuPath(back: string | null | undefined): string | null {
  const parsed = parse(back);
  return parsed && ORIGINS[parsed.origin].marks ? ORIGINS[parsed.origin].path : null;
}
