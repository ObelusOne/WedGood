import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { ButtonLink } from "@/components/ui/button";
import { CollectionEmpty } from "@/components/ui/collection-empty";
import { TrayButton } from "@/components/ui/tray";
import { CountStrip, TotalsHidden } from "@/features/events/count-strip";
import { EventRosterList } from "@/features/events/event-roster-list";
import { AddToEventListForm } from "@/features/events/add-to-list-form";
import { PlannedGuestList, PrepareForEventLink } from "@/features/events/planned-guests";
import { hasCapability, requireWorkspace } from "@/server/auth/workspace-guard";
import { loadEventDemand } from "@/server/events/demand";
import { effectiveCapacity } from "@/domain/events/location";
import { loadEventLocations } from "@/server/events/location";
import { loadEventRecords } from "@/server/events/queries";
import { loadEventRoster } from "@/server/events/roster";
import { loadEventLabels } from "@/server/timeline/queries";

export const metadata: Metadata = { title: "Event guest list" };

/**
 * The event's Guests tab: reply counts, then who is invited. The roster shows names and answers, so it
 * is for people who manage guests; others see the totals when the owner shares them.
 */
export default async function EventGuestListPage({
  params,
}: {
  params: Promise<{ w: string; eventId: string }>;
}) {
  const { w, eventId } = await params;
  const access = await requireWorkspace(w);
  if (!z.uuid().safeParse(eventId).success) notFound();
  const id = access.wedding.id;
  const base = `/app/${id}`;
  const canManage = hasCapability(access, "guests.manage");
  const [labels, demand, records, locations] = await Promise.all([
    loadEventLabels(id),
    loadEventDemand(id, {
      canManageGuests: canManage,
      shareGuestTotals: access.wedding.shareGuestTotals,
    }),
    canManage ? loadEventRecords(id) : Promise.resolve([]),
    loadEventLocations(id),
  ]);
  const event = labels.find((row) => row.id === eventId);
  if (!event) notFound();
  const counts = demand.byEvent.get(eventId) ?? null;
  const record = records.find((e) => e.id === eventId) ?? null;
  const place = locations.get(eventId) ?? null;
  const capacity = effectiveCapacity({
    eventCapacity: record?.capacity ?? null,
    eventKind: event.kind,
    venue: place
      ? {
          seatedCapacity: place.venue.seatedCapacity,
          ceremonyCapacity: place.venue.ceremonyCapacity,
          archived: place.venue.archived,
        }
      : null,
    space: place?.space
      ? { seatedCapacity: place.space.seatedCapacity, archived: place.space.archived }
      : null,
  });

  const responses = (
    <section aria-labelledby="who-heading" className="space-y-3">
      <h2 id="who-heading" className="font-serif text-headline-sm">
        Responses
      </h2>
      {counts ? (
        <CountStrip demand={counts} eventName={event.name} capacity={capacity?.value ?? null} />
      ) : (
        <TotalsHidden />
      )}
    </section>
  );

  if (!canManage) return <div className="max-w-4xl space-y-5">{responses}</div>;

  const { roster, planned, available, masterCount } = await loadEventRoster(id, eventId);
  // ADR-075: the event's guest list is everyone the couple means to invite; some have links.
  const notSent = roster.filter((g) => g.answer === "not_sent").length;
  const replied = roster.filter((g) => g.answer === "yes" || g.answer === "no").length;
  const plannedIds = new Set(planned.map((g) => g.id));
  const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

  return (
    <div className="max-w-4xl space-y-5">
      {responses}
      <section aria-labelledby="roster-heading" className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="roster-heading" className="font-serif text-headline-sm">
            {event.name} guest list
          </h2>
          {masterCount > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <PrepareForEventLink
                workspaceId={id}
                eventId={eventId}
                eventName={event.name}
                count={planned.length}
              />
              {/* ADR-078: adding plans who is invited; preparing invitations is the next step. */}
              <TrayButton
                label="Add guests"
                size="sm"
                title={`Add guests to ${event.name}`}
                description="Put people on this event's guest list. Nothing is sent."
              >
                <AddToEventListForm
                  workspaceId={id}
                  eventId={eventId}
                  eventName={event.name}
                  candidates={available.filter((g) => !plannedIds.has(g.id))}
                />
              </TrayButton>
            </div>
          )}
        </div>
        <p className="text-body-md text-ink-muted">
          Add guests to plan who is invited, then prepare their invitations when you’re ready.
          Removing someone here takes them off {event.name} only; they stay on your guest list.
        </p>
        {roster.length + planned.length > 0 && (
          <p className="text-body-sm" data-testid="event-list-counts">
            {plural(roster.length + planned.length, "guest", "guests")} on the list ·{" "}
            {roster.length - notSent} with a link · {replied} replied
            {notSent > 0 && ` · ${notSent} not sent yet`}
          </p>
        )}
        {/* Back to the Guests tabs (GC-6): the Dashboard, the master list and this event's tab. */}
        <nav aria-label="Guests" className="tool-nav">
          <Link href={`${base}/guests/overview`} className="tool-link">
            Guests dashboard
          </Link>
          <Link href={`${base}/guests`} className="tool-link">
            Guest list
          </Link>
          <Link href={`${base}/guests/invitations?tab=event-${eventId}`} className="tool-link">
            Invitations &amp; replies<span className="sr-only"> for {event.name}</span>
          </Link>
        </nav>
        {planned.length > 0 && (
          <section aria-labelledby="planned-heading" className="space-y-3">
            <h3 id="planned-heading" className="text-body-md font-semibold">
              No invitation yet ({planned.length})
            </h3>
            <PlannedGuestList
              workspaceId={id}
              eventId={eventId}
              eventName={event.name}
              guests={planned}
            />
          </section>
        )}
        {roster.length > 0 ? (
          <EventRosterList
            workspaceId={id}
            eventId={eventId}
            eventName={event.name}
            guests={roster}
          />
        ) : planned.length > 0 ? null : (
          // RF-05C: with people on the guest list, "Add guests" above is the one way forward; with
          // nobody yet, the way forward is the guest list itself.
          <CollectionEmpty
            kind="none"
            headingLevel={3}
            title="No guests on this list yet"
            testId="roster-empty"
            help={
              masterCount
                ? "Add guests to plan who is invited. Nothing is sent until you prepare and send invitations."
                : "Add people to your guest list first, then invite them here."
            }
            action={
              masterCount === 0 && (
                <ButtonLink href={`${base}/guests`} variant="outline" size="sm">
                  Open the guest list
                </ButtonLink>
              )
            }
          />
        )}
      </section>
    </div>
  );
}
