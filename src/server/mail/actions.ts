"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { ForbiddenError, requireCapability } from "@/server/auth/workspace-guard";
import { createUserClient } from "@/server/supabase/server";

export type ForwardingActionState =
  { status: "idle" } | { status: "ok"; message: string } | { status: "error"; message: string };

/**
 * Creates the wedding's forwarding address, or replaces it (INTAKE-8). `current` is the address
 * being replaced, empty to create the first; the database refuses a replace of an address that
 * was already replaced, so two clicks never make two addresses.
 */
export async function replaceForwardingAddress(
  _: ForwardingActionState,
  form: FormData,
): Promise<ForwardingActionState> {
  const parsed = z
    .object({ workspaceId: z.uuid(), current: z.union([z.uuid(), z.literal("")]) })
    .safeParse({ workspaceId: form.get("workspaceId"), current: form.get("current") ?? "" });
  if (!parsed.success) return { status: "error", message: "Reload the page and try again." };
  const { workspaceId, current } = parsed.data;
  try {
    await requireCapability(workspaceId, "budget.manage");
  } catch (e) {
    if (e instanceof ForbiddenError) {
      return {
        status: "error",
        message: "Only members who manage documents can change the forwarding address.",
      };
    }
    throw e;
  }
  const supabase = await createUserClient();
  const { error } = await supabase.rpc("replace_inbound_address", {
    p_wedding: workspaceId,
    ...(current !== "" && { p_current: current }),
  });
  if (error) {
    return {
      status: "error",
      message:
        error.code === "55000"
          ? "The address was changed meanwhile. Reload to see the current one."
          : "The address couldn't be changed. Try again.",
    };
  }
  revalidatePath(`/app/${workspaceId}`, "layout");
  return {
    status: "ok",
    message:
      current === ""
        ? "Your forwarding address is ready."
        : "Replaced. The old address no longer works; use the new one below.",
  };
}
