import "server-only";

import { cookies } from "next/headers";
import {
  columnSettings,
  parseColumnCookie,
  type ColumnDeclaration,
  type ColumnMenu,
  type ColumnPage,
} from "@/domain/display/columns";

/** The cookie holding one page's chosen columns, scoped to the workspace's path (ADR-077). */
export function columnsCookie(workspaceId: string, page: ColumnPage) {
  return { name: `wg-cols-${workspaceId}-${page}`, path: `/app/${workspaceId}` };
}

/**
 * The columns a page's table shows for this browser: pass `hidden` to `CollectionView` as
 * `hiddenColumns` and the whole result to `ViewMenu` as `columns`.
 */
export async function chooseColumns(
  workspaceId: string,
  page: ColumnPage,
  columns: readonly ColumnDeclaration[],
): Promise<ColumnMenu> {
  const store = await cookies();
  const saved = parseColumnCookie(store.get(columnsCookie(workspaceId, page).name)?.value);
  return { ...columnSettings(columns, saved), workspaceId, page };
}
