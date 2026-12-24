import "server-only";

import { cookies, headers } from "next/headers";
import {
  parseViewDefault,
  resolveResponsiveView,
  resolveView,
  SCREEN_COOKIE,
  screenOf,
  type Screen,
  VIEW_PARAM,
  type ListView,
  type ViewDefault,
} from "@/domain/display/view";

/**
 * The default list view is a per-browser display preference like list spacing (UX-18), not wedding
 * data, so it lives in a cookie scoped to one workspace's path and is never shared with anyone.
 */
export function viewCookie(workspaceId: string): { name: string; path: string } {
  return { name: `wg-view-${workspaceId}`, path: `/app/${workspaceId}` };
}

export async function readDefaultView(workspaceId: string): Promise<ViewDefault> {
  const store = await cookies();
  return parseViewDefault(store.get(viewCookie(workspaceId).name)?.value);
}

/** The view a listing page shows: `?layout=`, else the saved default, else the page's usual one. */
export async function pageView(
  workspaceId: string,
  query: Readonly<Record<string, string | readonly string[] | undefined>>,
  usual: ListView,
): Promise<ListView> {
  return resolveView({
    requested: query[VIEW_PARAM],
    saved: await readDefaultView(workspaceId),
    usual,
  });
}

/**
 * Like `pageView`, for a page whose usual view depends on the screen (RF-07A). `screen` is what the
 * page was drawn for, so a script can tell when the browser disagrees (see `ScreenHint`); `adaptive`
 * is false once anyone has chosen a view.
 */
export async function responsivePageView(
  workspaceId: string,
  query: Readonly<Record<string, string | readonly string[] | undefined>>,
  usual: Readonly<Record<Screen, ListView>>,
): Promise<{ view: ListView; screen: Screen; adaptive: boolean }> {
  const [saved, store, requestHeaders] = await Promise.all([
    readDefaultView(workspaceId),
    cookies(),
    headers(),
  ]);
  const screen = screenOf({
    cookie: store.get(SCREEN_COOKIE)?.value,
    userAgent: requestHeaders.get("user-agent"),
  });
  return {
    screen,
    ...resolveResponsiveView({ requested: query[VIEW_PARAM], saved, usual, screen }),
  };
}
