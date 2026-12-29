import { permanentRedirect } from "next/navigation";
import { requireWorkspace } from "@/server/auth/workspace-guard";

/**
 * Draft guest lists are retired (ADR-076, GC-2): a draft is now a "List: <name>" tag on the guest
 * list, and priorities with the headcount by priority do the rest. Old links to Draft lists, a
 * draft or the comparison land on the guest list.
 */
export default async function RetiredDraftListsPage({
  params,
}: {
  params: Promise<{ w: string; rest?: string[] }>;
}) {
  const { w } = await params;
  const access = await requireWorkspace(w);
  permanentRedirect(`/app/${access.wedding.id}/guests`);
}
