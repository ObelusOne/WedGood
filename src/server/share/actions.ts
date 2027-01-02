"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { ForbiddenError, requireCapability } from "@/server/auth/workspace-guard";
import { requireSessionUser } from "@/server/auth/session";
import { startReadingNewItems } from "@/server/intake/add";
import { createAdminClient } from "@/server/supabase/admin";
import { createUserClient } from "@/server/supabase/server";
import { claimShare, discardShare } from "./claim";

export type ShareActionState =
  { status: "idle" } | { status: "error"; message: string; fieldErrors: Record<string, string> };

const uuid = z.uuid();

/** "Add to To check" on the share page (ADR-082, INTAKE-9). */
export async function addSharedToCheck(
  _: ShareActionState,
  form: FormData,
): Promise<ShareActionState> {
  const parsed = z
    .object({ holdId: uuid, workspaceId: z.string() })
    .safeParse({ holdId: form.get("holdId"), workspaceId: form.get("workspaceId") ?? "" });
  if (!parsed.success)
    return { status: "error", message: "Reload the page and try again.", fieldErrors: {} };
  const { holdId, workspaceId } = parsed.data;
  if (!uuid.safeParse(workspaceId).success) {
    return {
      status: "error",
      message: "Please check the highlighted details.",
      fieldErrors: { workspaceId: "Choose a wedding." },
    };
  }
  await requireSessionUser(`/share/${holdId}`);
  try {
    await requireCapability(workspaceId, "budget.manage");
  } catch (e) {
    if (!(e instanceof ForbiddenError)) throw e;
    return {
      status: "error",
      message: "Please check the highlighted details.",
      fieldErrors: { workspaceId: "You can't add files to that wedding." },
    };
  }
  const admin = createAdminClient();
  if (!admin) {
    return {
      status: "error",
      message: "Uploads aren't set up on this server yet, so nothing was saved.",
      fieldErrors: {},
    };
  }
  const order = form.get("photoOrder");
  const result = await claimShare(await createUserClient(), admin, {
    holdId,
    workspaceId,
    combinePhotos: form.get("combinePhotos") === "on",
    photoOrder: typeof order === "string" ? order : "",
  });
  if (!result.ok) {
    return {
      status: "error",
      message: result.field ? "Please check the highlighted details." : result.message,
      fieldErrors: result.field ? { [result.field]: result.message } : {},
    };
  }
  revalidatePath(`/app/${workspaceId}`, "layout");
  await startReadingNewItems(workspaceId, result.itemIds);
  // The share page itself confirms what was added, with a way into To check.
  redirect(`/share/${holdId}`);
}

/** "Don't add": removes the person's own hold now. */
export async function discardSharedFiles(form: FormData): Promise<void> {
  const holdId = uuid.safeParse(form.get("holdId"));
  await requireSessionUser("/app");
  const admin = createAdminClient();
  if (holdId.success && admin) await discardShare(await createUserClient(), admin, holdId.data);
  redirect("/app");
}
