import type { Metadata } from "next";
import { ButtonLink } from "@/components/ui/button";
import { PageHeader, PageTemplate } from "@/components/shell/page-template";
import { formatEventDate } from "@/domain/events/event";
import { BulkLinksFlow } from "@/features/events/bulk-links-flow";
import { zoneLabel } from "@/features/events/reply-by";
import { hasCapability, requireWorkspace } from "@/server/auth/workspace-guard";
import { loadEventData } from "@/server/events/queries";
import { partyLinksEnabled } from "@/server/rsvp/flags";

export const metadata: Metadata = { title: "Create links for everyone" };

/**
 * Links for everyone not yet invited (RF-03D, ADR-058): choose events and dates, check who gets a
 * link and tick the households to cover, then create. Its own page, not a tray (ADR-051): the list
 * can be long and the new links must not be lost to a tray that closes.
 */
export default async function BulkLinksPage({ params }: { params: Promise<{ w: string }> }) {
  const access = await requireWorkspace((await params).w);
  const wid = access.wedding.id;
  const back = `/app/${wid}/guests/invitations`;
  const title = "Create links for everyone";
  if (!hasCapability(access, "guests.manage")) {
    return (
      <PageTemplate kind="reading" header={<PageHeader title={title} />}>
        <p className="text-body-md">
          Invitation links give access to guest replies, so creating them is limited to the
          workspace owner and partner.
        </p>
      </PageTemplate>
    );
  }
  const data = await loadEventData(wid);
  const now = new Date();
  if (data.events.length === 0) {
    return (
      <PageTemplate kind="reading" header={<PageHeader title={title} />}>
        <p className="text-body-md">Add an event first. Guests are invited to each event.</p>
        <div>
          <ButtonLink href={back} variant="outline">
            Back to events and invitations
          </ButtonLink>
        </div>
      </PageTemplate>
    );
  }
  const defaultExpires = new Date(now.getTime() + 120 * 86_400_000).toISOString().slice(0, 10);
  return (
    <PageTemplate
      kind="reading"
      header={
        <div className="print:hidden">
          <PageHeader
            title={title}
            detail="Give everyone you haven’t invited yet a link to reply with. You choose exactly who gets one."
          />
        </div>
      }
    >
      <BulkLinksFlow
        workspaceId={wid}
        events={data.events.map((e) => ({
          id: e.id,
          name: e.name,
          date: formatEventDate(e.localDate),
        }))}
        defaultExpires={defaultExpires}
        zoneLabel={zoneLabel(access.wedding.timezone, now)}
        timeZone={access.wedding.timezone}
        allEventsLink={partyLinksEnabled()}
        backHref={back}
      />
    </PageTemplate>
  );
}
