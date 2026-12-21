import "server-only";
import { coupleTitle } from "@/domain/events/guest-event";
import { createUserClient } from "@/server/supabase/server";

/**
 * What the guest pages' title is set to, and what it would be if the couple left it alone (their
 * names, else the wedding's name), for a signed-in member. RLS limits the read.
 */
export async function loadGuestTitle(
  workspaceId: string,
): Promise<{ title: string | null; fallback: string }> {
  const supabase = await createUserClient();
  const { data, error } = await supabase
    .from("weddings")
    .select("guest_title, name, partner_one_name, partner_two_name")
    .eq("id", workspaceId)
    .maybeSingle();
  if (error || !data) throw new Error("Could not load the guest page title");
  return {
    title: data.guest_title,
    fallback: coupleTitle(data.name, data.partner_one_name, data.partner_two_name),
  };
}
