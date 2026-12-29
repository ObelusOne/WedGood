import type { Metadata } from "next";
import { ButtonLink } from "@/components/ui/button";
import { PageHeader, PageTemplate } from "@/components/shell/page-template";
import { bulkEventSummaries } from "@/domain/events/bulk-links";
import { formatEventDate } from "@/domain/events/event";
import { BulkLinksFlow } from "@/features/events/bulk-links-flow";
import { zoneLabel } from "@/features/events/reply-by";
import { hasCapability, requireWorkspace } from "@/server/auth/workspace-guard";
import { previewBulkLinks } from "@/server/events/bulk-link-actions";
import { loadEventData } from "@/server/events/queries";
import { countGuestsOnNoEvent } from "@/server/guests/event-lists-read";
import { partyLinksEnabled } from "@/server/rsvp/flags";

export const metadata: Metadata = { title: "Prepare invitations" };

/**
 * Invitations for the people on the events' guest lists who have none yet (RF-03D, EVT-4,
 * ADR-078 INV-2): choose events and dates, check who is invited and tick the households to cover,
 * then prepare. Each household or guest is invited to exactly the events they are on. Nothing is
 * sent and no link is made. Its own page, not a tray (ADR-051): the list can be long.
 */
export default async function BulkLinksPage({
  params,
  searchParams,
}: {
  params: Promise<{ w: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const access = await requireWorkspace((await params).w);
  // `?event=` comes from an event's "Prepare invitations for N guests": start with that event only.
  const eventParam = (await searchParams).event;
  const wid = access.wedding.id;
  const back = `/app/${wid}/guests/invitations`;
  const title = "Prepare invitations";
  if (!hasCapability(access, "guests.manage")) {
    return (
      <PageTemplate kind="reading" header={<PageHeader title={title} />}>
        <p className="text-body-md">
          Invitations give access to guest replies, so preparing them is limited to the people who
          manage the guest list.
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
  // Who is on each event's list without a link, from the same plan the check and the create use,
  // and how many guests are on no list at all (they can't get a link here until they are on one).
  const [everything, unlisted] = await Promise.all([
    previewBulkLinks(
      wid,
      data.events.map((e) => e.id),
    ),
    countGuestsOnNoEvent(wid),
  ]);
  const summaries = new Map(
    (everything.status === "ok"
      ? bulkEventSummaries(
          everything.rows,
          data.events.map((e) => e.id),
        )
      : []
    ).map((s) => [s.eventId, s]),
  );
  return (
    <PageTemplate
      kind="reading"
      header={
        <div className="print:hidden">
          <PageHeader
            title={title}
            detail="Prepare an invitation for the people on each event’s guest list, for the events they are on. You choose exactly who."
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
          waiting: summaries.get(e.id)?.people ?? 0,
          blocked: summaries.get(e.id)?.blocked ?? 0,
        }))}
        unlisted={unlisted}
        guestsHref={`/app/${wid}/guests`}
        defaultExpires={defaultExpires}
        zoneLabel={zoneLabel(access.wedding.timezone, now)}
        timeZone={access.wedding.timezone}
        allEventsLink={partyLinksEnabled()}
        initialEvent={data.events.find((e) => e.id === eventParam)?.id ?? null}
        backHref={back}
      />
    </PageTemplate>
  );
}
