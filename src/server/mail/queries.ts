import "server-only";
import { isRefusalReason, type RefusalReason } from "@/domain/mail/forwarding";
import { createUserClient } from "@/server/supabase/server";

/**
 * Forwarding reads (INTAKE-8), as the signed-in member: RLS lets only those who manage documents
 * (can_manage_budget) see the address and the counts; anyone else reads nothing.
 */

export type ForwardingAddress = { id: string; localPart: string };

export async function loadForwardingAddress(
  workspaceId: string,
): Promise<ForwardingAddress | null> {
  const supabase = await createUserClient();
  const { data, error } = await supabase
    .from("inbound_mail_addresses")
    .select("id, local_part")
    .eq("wedding_id", workspaceId)
    .is("replaced_at", null)
    .maybeSingle();
  if (error) throw new Error("Could not load the forwarding address");
  return data ? { id: data.id, localPart: data.local_part } : null;
}

export type RefusalCounts = Partial<Record<RefusalReason, number>>;

/** Messages refused for this wedding in the last 30 days (UTC), by reason. */
export async function loadRefusalCounts(workspaceId: string, today: Date): Promise<RefusalCounts> {
  const since = new Date(today.getTime() - 29 * 86_400_000).toISOString().slice(0, 10);
  const supabase = await createUserClient();
  const { data, error } = await supabase
    .from("inbound_mail_refusals")
    .select("reason, count")
    .eq("wedding_id", workspaceId)
    .gte("day", since);
  if (error) throw new Error("Could not load refused messages");
  const counts: RefusalCounts = {};
  for (const row of data) {
    if (isRefusalReason(row.reason)) counts[row.reason] = (counts[row.reason] ?? 0) + row.count;
  }
  return counts;
}
