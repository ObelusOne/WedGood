/**
 * The way back from a record or tool to the list it was opened from (RD-03C, RD-07C,
 * docs/04-UX-FLOWS.md "Preserve the originating filtered view when returning"): the Checklist as it
 * was left (same "Related to" filter, layout and sort), Needs attention, or Shared with you (the
 * incoming comments under Home), landing on the row.
 *
 * Links carry it as `back`: `checklist`, `checklist?about=…`, `attention` or `shared`, optionally
 * followed by `#task-[id]`, `#attention-[key]` or `#comment-[id]`. Only those three lists, their own
 * parameters and a row anchor of the matching shape survive, so `back` can never lead outside this
 * wedding's own pages.
 */

export type PlanOrigin = "checklist" | "attention" | "shared";

const PATHS: Record<PlanOrigin, string> = {
  checklist: "plan",
  attention: "plan/attention",
  shared: "shared",
};
const LABELS: Record<PlanOrigin, string> = {
  checklist: "Checklist",
  attention: "Needs attention",
  shared: "Shared with you",
};

/** The Checklist's own query parameters, in the order they are written back. */
const KEPT = ["about", "layout", "sort", "dir"] as const;
const MAX_VALUE = 120;
const ANCHOR = {
  checklist: /^task-[0-9a-f-]{36}$/i,
  attention: /^attention-[\w:.-]{1,160}$/,
  shared: /^comment-[0-9a-f-]{36}$/i,
};

type Query = Readonly<Record<string, string | readonly string[] | undefined>>;

/** The Checklist's current query, kept parameters only, without "?" ("" if none). */
export function checklistQuery(query: Query): string {
  const params = new URLSearchParams();
  for (const key of KEPT) {
    const raw = query[key];
    const value = typeof raw === "string" ? raw.trim() : undefined;
    if (value && value.length <= MAX_VALUE) params.set(key, value);
  }
  return params.toString();
}

/** The `back` value for a link opened from a row of the Checklist or Needs attention. */
export function planBack(origin: PlanOrigin, listQuery: string, anchor?: string): string {
  const query = origin === "checklist" && listQuery ? `?${listQuery}` : "";
  const hash = anchor && ANCHOR[origin].test(anchor) ? `#${anchor}` : "";
  return `${origin}${query}${hash}`;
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

/**
 * Where `back` returns to, workspace-relative, with the list's name; null for anything that is not
 * one of the two planning lists (the caller then uses its own parent).
 */
export function planReturn(
  back: string | null | undefined,
): { path: string; label: string } | null {
  const raw = typeof back === "string" ? back.slice(0, 2000) : "";
  const hashAt = raw.indexOf("#");
  const head = hashAt === -1 ? raw : raw.slice(0, hashAt);
  const anchor = hashAt === -1 ? "" : raw.slice(hashAt + 1);
  const qAt = head.indexOf("?");
  const name = qAt === -1 ? head : head.slice(0, qAt);
  const origin = (Object.keys(PATHS) as PlanOrigin[]).find((o) => o === name);
  if (!origin) return null;
  const query =
    origin === "checklist"
      ? checklistQuery(
          Object.fromEntries(new URLSearchParams(qAt === -1 ? "" : head.slice(qAt + 1))),
        )
      : "";
  const hash = anchor && ANCHOR[origin].test(anchor) ? `#${anchor}` : "";
  return { path: `${PATHS[origin]}${query ? `?${query}` : ""}${hash}`, label: LABELS[origin] };
}

/** `back` cleaned to a known list, its kept parameters and anchor, for carrying further; or null. */
export function cleanPlanBack(back: string | null | undefined): string | null {
  const parsed = planReturn(back);
  if (!parsed) return null;
  const origin = (Object.keys(PATHS) as PlanOrigin[]).find((o) => parsed.label === LABELS[o])!;
  const hashAt = parsed.path.indexOf("#");
  const anchor = hashAt === -1 ? undefined : parsed.path.slice(hashAt + 1);
  const head = hashAt === -1 ? parsed.path : parsed.path.slice(0, hashAt);
  const qAt = head.indexOf("?");
  return planBack(origin, qAt === -1 ? "" : head.slice(qAt + 1), anchor);
}
