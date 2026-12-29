"use server";

import { cookies } from "next/headers";
import { refresh, revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { COLUMN_KEYS_MAX, COLUMN_PAGES, serializeColumns } from "@/domain/display/columns";
import { VIEW_DEFAULTS } from "@/domain/display/view";
import { requireWorkspace } from "@/server/auth/workspace-guard";
import { columnsCookie } from "./columns";
import { viewCookie } from "./view";

const viewInput = z.object({ workspaceId: z.uuid(), view: z.enum(VIEW_DEFAULTS) });

/**
 * Saves the default list view (Table, List, Grid or each page's usual view) for this browser and
 * workspace. Any member may choose their own; it changes nothing anyone else sees.
 */
export async function setDefaultView(form: FormData): Promise<void> {
  const parsed = viewInput.safeParse({
    workspaceId: form.get("workspaceId"),
    view: form.get("view"),
  });
  if (!parsed.success) return;
  const { workspaceId, view } = parsed.data;
  await requireWorkspace(workspaceId);
  const { name, path } = viewCookie(workspaceId);
  const store = await cookies();
  store.set(name, view, {
    path,
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    maxAge: 60 * 60 * 24 * 365,
  });
  revalidatePath(path, "layout");
  redirect(`${path}/settings/display?saved=view`);
}

const columnsInput = z.object({
  workspaceId: z.uuid(),
  page: z.enum(COLUMN_PAGES),
  show: z.array(z.string().max(32)).max(COLUMN_KEYS_MAX),
  reset: z.boolean(),
});

/**
 * Saves which columns one page's table shows for this browser (ADR-077, GC-9), or clears the choice
 * with Reset, then redraws the page in place. Any member may choose their own; nothing anyone
 * else sees changes. Unknown keys are kept out by the page, which ignores them when read.
 */
export async function setTableColumns(form: FormData): Promise<void> {
  const parsed = columnsInput.safeParse({
    workspaceId: form.get("workspaceId"),
    page: form.get("page"),
    show: form.getAll("show").filter((v) => typeof v === "string"),
    reset: form.get("reset") === "1",
  });
  if (!parsed.success) return;
  const { workspaceId, page, show, reset } = parsed.data;
  await requireWorkspace(workspaceId);
  const { name, path } = columnsCookie(workspaceId, page);
  const store = await cookies();
  if (reset) store.delete({ name, path });
  else
    store.set(name, serializeColumns(show), {
      path,
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      maxAge: 60 * 60 * 24 * 365,
    });
  // Redraw the page in place, so the View menu stays open for the next tick.
  refresh();
}
