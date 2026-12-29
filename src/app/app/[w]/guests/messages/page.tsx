import { permanentRedirect } from "next/navigation";
import { z } from "zod";
import { requireWorkspace } from "@/server/auth/workspace-guard";

/**
 * Guest emails moved onto Invitations & replies (ADR-076, GC-4): each event's Emails section.
 * Old links keep their event and land on its emails.
 */
export default async function GuestMessagesPage({
  params,
  searchParams,
}: {
  params: Promise<{ w: string }>;
  searchParams: Promise<{ event?: string | string[] }>;
}) {
  const access = await requireWorkspace((await params).w);
  const { event } = await searchParams;
  const id = typeof event === "string" && z.uuid().safeParse(event).success ? event : null;
  permanentRedirect(
    `/app/${access.wedding.id}/guests/invitations${id ? `?tab=event-${id}#emails` : ""}`,
  );
}
