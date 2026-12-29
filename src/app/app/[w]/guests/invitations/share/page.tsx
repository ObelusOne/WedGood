import type { Metadata } from "next";
import { ButtonLink } from "@/components/ui/button";
import { PageHeader, PageTemplate } from "@/components/shell/page-template";
import { ShareByHandForm } from "@/features/events/share-by-hand-form";
import { hasCapability, requireWorkspace } from "@/server/auth/workspace-guard";
import { linkAddressConfigured } from "@/server/events/link-urls";
import { loadShareList } from "@/server/events/share-read";

export const metadata: Metadata = { title: "Share by hand" };

/**
 * Share invitations by hand (ADR-078, INV-4): the prepared invitations with no link yet, for the
 * couple to copy, download or print. Each link is made when they choose and shown once. Its own
 * page, not a tray (ADR-051): the list can be long and the links need room.
 */
export default async function ShareByHandPage({ params }: { params: Promise<{ w: string }> }) {
  const access = await requireWorkspace((await params).w);
  const wid = access.wedding.id;
  const back = `/app/${wid}/guests/invitations`;
  const title = "Share by hand";
  const header = (
    <div className="print:hidden">
      <PageHeader
        title={title}
        detail="For guests you’ll invite in person, by message or on paper. Each link is made when you choose, and shown once."
      />
    </div>
  );
  if (!hasCapability(access, "guests.manage")) {
    return (
      <PageTemplate kind="reading" header={<PageHeader title={title} />}>
        <p className="text-body-md">
          Invitation links give access to guest replies, so sharing them is limited to the people
          who manage the guest list.
        </p>
      </PageTemplate>
    );
  }
  const list = await loadShareList(wid);
  if (!list) {
    return (
      <PageTemplate kind="reading" header={header}>
        <p role="alert" className="text-body-md">
          We couldn&apos;t load your invitations. Reload the page to try again.
        </p>
      </PageTemplate>
    );
  }
  const ended =
    list.ended > 0 ? (
      <p className="text-body-md text-ink-muted">
        {list.ended} prepared {list.ended === 1 ? "invitation" : "invitations"} ended before{" "}
        {list.ended === 1 ? "it was" : "they were"} shared. Prepare invitations again for those
        guests.
      </p>
    ) : null;
  if (list.units.length === 0) {
    return (
      <PageTemplate kind="reading" header={header}>
        <div className="space-y-4">
          <p className="text-body-md">
            No invitations are waiting to be shared. Prepare invitations first, then come back here
            to make their links.
          </p>
          {ended}
          <div className="flex flex-wrap gap-3">
            <ButtonLink href={`${back}/bulk`} variant="primary">
              Prepare invitations
            </ButtonLink>
            <ButtonLink href={back} variant="outline">
              Back to invitations and replies
            </ButtonLink>
          </div>
        </div>
      </PageTemplate>
    );
  }
  if (!linkAddressConfigured()) {
    return (
      <PageTemplate kind="reading" header={header}>
        <p role="alert" className="text-body-md">
          Links can&apos;t be made because the app&apos;s web address isn&apos;t set up. Ask whoever
          runs this workspace to set it, then come back.
        </p>
      </PageTemplate>
    );
  }
  return (
    <PageTemplate kind="reading" header={header}>
      <div className="space-y-6">
        {ended}
        <ShareByHandForm workspaceId={wid} units={list.units} backHref={back} />
      </div>
    </PageTemplate>
  );
}
