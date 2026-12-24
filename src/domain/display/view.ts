/**
 * How a page shows its records: a table, a list or a grid of cards. Every listing page offers all
 * three, always in this order. The URL (`?layout=`) wins for one visit; otherwise the person's saved
 * default; otherwise the page's own usual view, so nothing changes until someone chooses.
 */
export const LIST_VIEWS = ["table", "list", "grid"] as const;
export type ListView = (typeof LIST_VIEWS)[number];

export const LIST_VIEW_LABELS: Record<ListView, string> = {
  table: "Table",
  list: "List",
  grid: "Grid",
};

/** The saved default: one of the views, or "auto" for each page's usual view. */
export const VIEW_DEFAULTS = ["auto", ...LIST_VIEWS] as const;
export type ViewDefault = (typeof VIEW_DEFAULTS)[number];

export const VIEW_DEFAULT_LABELS: Record<ViewDefault, string> = {
  auto: "Each page’s usual view",
  table: "Table",
  list: "List",
  grid: "Grid",
};

/** The query parameter a view link sets. `view` is already taken by some pages (archived guests). */
export const VIEW_PARAM = "layout";

export function isListView(value: unknown): value is ListView {
  return typeof value === "string" && (LIST_VIEWS as readonly string[]).includes(value);
}

export function isViewDefault(value: unknown): value is ViewDefault {
  return typeof value === "string" && (VIEW_DEFAULTS as readonly string[]).includes(value);
}

/** Anything missing or unrecognised falls back to "auto". */
export function parseViewDefault(value: unknown): ViewDefault {
  return isViewDefault(value) ? value : "auto";
}

export function resolveView({
  requested,
  saved,
  usual,
}: {
  requested: unknown;
  saved: unknown;
  usual: ListView;
}): ListView {
  const wanted = Array.isArray(requested) ? requested[0] : requested;
  if (isListView(wanted)) return wanted;
  if (isListView(saved)) return saved;
  return usual;
}

/**
 * The screen a page is drawn for: "narrow" is a phone or a small tablet, "wide" a laptop or desktop
 * (from 1024px, where the desktop sidebar appears). A page may usually show different views on the
 * two (RF-07A): a table needs width, a list does not.
 */
export const SCREENS = ["narrow", "wide"] as const;
export type Screen = (typeof SCREENS)[number];
export const SCREEN_MIN_WIDTH = 1024;
/** A per-browser display hint, like the saved view. It carries no wedding data. */
export const SCREEN_COOKIE = "wg-screen";

export function parseScreen(value: unknown): Screen | undefined {
  return value === "narrow" || value === "wide" ? value : undefined;
}

/**
 * The screen to draw for: the browser's own report (the cookie its script sets) when it has one,
 * else a guess from the user agent so the first paint is right for most phones.
 */
export function screenOf({
  cookie,
  userAgent,
}: {
  cookie: unknown;
  userAgent: string | null | undefined;
}): Screen {
  return (
    parseScreen(cookie) ?? (/Mobi|Android|iPhone|iPod/i.test(userAgent ?? "") ? "narrow" : "wide")
  );
}

/**
 * The view for a page whose usual view depends on the screen. Anyone's own choice (`?layout=` or
 * the saved default) always wins; `adaptive` says nobody has chosen, so the screen decided.
 */
export function resolveResponsiveView({
  requested,
  saved,
  usual,
  screen,
}: {
  requested: unknown;
  saved: unknown;
  usual: Readonly<Record<Screen, ListView>>;
  screen: Screen;
}): { view: ListView; adaptive: boolean } {
  const wanted = Array.isArray(requested) ? requested[0] : requested;
  const chosen = isListView(wanted) ? wanted : isListView(saved) ? saved : null;
  return chosen
    ? { view: chosen, adaptive: false }
    : { view: usual[screen], adaptive: usual.narrow !== usual.wide };
}

/**
 * The link for one view, keeping every other query value (filters, tabs, archived) as it is.
 * Params that are empty or absent are dropped.
 */
export function viewHref(
  path: string,
  query: Readonly<Record<string, string | readonly string[] | undefined>>,
  view: ListView,
): string {
  const next = new URLSearchParams();
  for (const [key, raw] of Object.entries(query)) {
    if (key === VIEW_PARAM) continue;
    const value = typeof raw === "string" ? raw : raw?.[0];
    if (value) next.set(key, value);
  }
  next.set(VIEW_PARAM, view);
  return `${path}?${next}`;
}

/**
 * Row spacing for the List view, chosen for one visit (`?spacing=compact`) and never saved.
 * Comfortable is the default. Compact trims padding only; targets keep their size.
 */
export const ROW_SPACINGS = ["comfortable", "compact"] as const;
export type RowSpacing = (typeof ROW_SPACINGS)[number];

export const ROW_SPACING_LABELS: Record<RowSpacing, string> = {
  comfortable: "Comfortable",
  compact: "Compact",
};

export const SPACING_PARAM = "spacing";

export function parseSpacing(value: unknown): RowSpacing {
  const v = Array.isArray(value) ? value[0] : value;
  return v === "compact" ? "compact" : "comfortable";
}

/**
 * The link for a spacing choice, keeping every other query value. Comfortable is the default, so
 * choosing it drops the parameter.
 */
export function spacingHref(
  path: string,
  query: Readonly<Record<string, string | readonly string[] | undefined>>,
  spacing: RowSpacing,
): string {
  const next = new URLSearchParams();
  for (const [key, raw] of Object.entries(query)) {
    if (key === SPACING_PARAM) continue;
    const value = typeof raw === "string" ? raw : raw?.[0];
    if (value) next.set(key, value);
  }
  if (spacing === "compact") next.set(SPACING_PARAM, spacing);
  const qs = next.toString();
  return qs ? `${path}?${qs}` : path;
}

/** A link to `path` with only the given values that are set, in the order given. */
export function queryHref(
  path: string,
  values: Readonly<Record<string, string | null | undefined>>,
): string {
  const next = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) if (value) next.set(key, value);
  const qs = next.toString();
  return qs ? `${path}?${qs}` : path;
}
