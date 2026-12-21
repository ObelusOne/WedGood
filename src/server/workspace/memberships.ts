import "server-only";

import { isMembershipRole } from "@/domain/permissions";
import { createUserClient } from "@/server/supabase/server";

export type OtherWorkspace = { id: string; name: string };

/**
 * The signed-in member's other active workspaces, for the account menu (RF-06A). Row-level security
 * already limits memberships to the member's own, and the filter on `user_id` says so again.
 */
export async function loadOtherWorkspaces(
  userId: string,
  currentWorkspaceId: string,
): Promise<OtherWorkspace[]> {
  const supabase = await createUserClient();
  const { data, error } = await supabase
    .from("memberships")
    .select("role, weddings!inner(id, name)")
    .eq("user_id", userId)
    .eq("status", "active")
    .order("created_at");
  if (error) throw new Error("Could not load your workspaces");
  return data.flatMap((row) => {
    const wedding = Array.isArray(row.weddings) ? row.weddings[0] : row.weddings;
    return wedding && isMembershipRole(row.role) && wedding.id !== currentWorkspaceId
      ? [{ id: wedding.id, name: wedding.name }]
      : [];
  });
}
