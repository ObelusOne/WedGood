import { chooseColumns } from "@/server/display/columns";
import type { Metadata } from "next";
import { planBack, withBack } from "@/domain/tasks/return-path";
import Link from "next/link";
import { PageHeader, PageTemplate } from "@/components/shell/page-template";
import { GuestsTabs } from "@/features/guests/guests-tabs";
import { type BadgeTone } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { resolveTab, SectionTabs, type SectionTab } from "@/components/ui/section-tabs";
import { Card, CardTitle } from "@/components/ui/card";
import { type CollectionColumn, CollectionView } from "@/components/ui/collection-view";
import { TrayButton } from "@/components/ui/tray";
import { ViewMenu } from "@/components/ui/view-menu";
import type { ListView } from "@/domain/display/view";
import { EVENT_KIND_LABELS, effectiveEventZone, formatEventDate } from "@/domain/events/event";
import { invitationState, type InvitationState } from "@/domain/events/invitation";
import { partyGroups, partyIsLive, type PartyGroup } from "@/domain/events/party";
import { lockedTypes, summarizeAnswers } from "@/domain/guests/rsvp-form";
import { CountStrip } from "@/features/events/count-strip";
import { RsvpAnswers } from "@/features/events/rsvp-answers";
import { RsvpFormBuilder } from "@/features/events/rsvp-form-builder";
import { PartyLinkControls } from "@/features/events/party-forms";
import { EventForm, InviteForm } from "@/features/events/event-forms";
import { InvitationRowActions } from "@/features/events/invitation-row-actions";
import {
  invitationMailNote,
  SHARED_MEANING,
  invitationOverview,
  linkCountsText,
  mailMode,
  stillToInviteText,
} from "@/domain/events/invitation-overview";
import { hasCapability, requireWorkspace } from "@/server/auth/workspace-guard";
import { loadEventDemand } from "@/server/events/demand";
import { loadEventData, loadInvitationSubmissions } from "@/server/events/queries";
import { zoneLabel } from "@/features/events/reply-by";
import { ZonedDate } from "@/features/events/zoned-date";
import { loadGuests } from "@/server/guests/queries";
import { getMailProvider } from "@/server/mail/provider";
import { loadRsvpForms } from "@/server/events/rsvp-forms";
import { formBuilderEnabled, guestEmailEnabled, partyLinksEnabled } from "@/server/rsvp/flags";
import { listTimeZones } from "@/domain/wedding/settings";
import { pageView } from "@/server/display/view";
import { CollectionEmpty } from "@/components/ui/collection-empty";
import { InfoNote } from "@/components/ui/info-note";
import { PlannedGuestList, PrepareForEventLink } from "@/features/events/planned-guests";
import { EventEmails } from "@/features/guests/event-emails";
import { loadEventRoster } from "@/server/events/roster";
import { loadInvitationEmails } from "@/server/events/send-read";

export const metadata: Metadata = { title: "Invitations & replies" };

const link = "font-semibold text-action-emphasis underline underline-offset-4";
const STATE_LABEL: Record<InvitationState, string> = {
  open: "Open",
  closed: "Reply date passed",
  expired: "Link expired",
  revoked: "Revoked",
};
const STATE_TONE: Record<InvitationState, BadgeTone> = {
  open: "confirmed",
  closed: "pending",
  expired: "neutral",
  revoked: "neutral",
};
const STATUS_LABEL = {
  pending: "Waiting",
  accepted: "Attending",
  declined: "Not attending",
} as const;

const sentLabel = (n: number) => (n === 1 ? "Sent once" : `Sent ${n} times`);
const dayFmt = (iso: string) =>
  new Date(iso).toLocaleDateString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });

export default async function InvitationsPage({
  params,
  searchParams,
}: {
  params: Promise<{ w: string }>;
  searchParams: Promise<{
    tab?: string | string[];
    event?: string | string[];
    layout?: string | string[];
  }>;
}) {
  const { w } = await params;
  const query = await searchParams;
  // `?event=<id>` (the dashboard and the old Guest emails links) opens that event's tab (GC-4).
  const eventParam = typeof query.event === "string" ? query.event : undefined;
  const tabParam = query.tab ?? (eventParam ? `event-${eventParam}` : undefined);
  const access = await requireWorkspace(w);
  const wid = access.wedding.id;
  const base = `/app/${wid}`;
  // Opened from an event's tab here, its pages keep Invitations & replies marked, and their way back
  // returns to the same tab (ADR-080).
  const toEvent = (id: string, tool = "") =>
    withBack(`${base}/plan/events/${id}${tool}`, planBack("invitations", `tab=event-${id}`));

  if (!hasCapability(access, "guests.manage")) {
    return (
      <PageTemplate kind="reading" header={<PageHeader title="Invitations & replies" />}>
        <p className="text-body-md">
          Invitations hold private guest details, so they are limited to the workspace owner and
          partner.
        </p>
      </PageTemplate>
    );
  }

  const showForms = formBuilderEnabled();
  const [data, guestData, demand, submissions, forms, emailed] = await Promise.all([
    loadEventData(wid),
    loadGuests(wid),
    loadEventDemand(wid, {
      canManageGuests: true,
      shareGuestTotals: access.wedding.shareGuestTotals,
    }),
    loadInvitationSubmissions(wid),
    showForms ? loadRsvpForms(wid) : null,
    loadInvitationEmails(wid),
  ]);
  const now = new Date();
  const mail = getMailProvider();
  const guestById = new Map(guestData.guests.map((g) => [g.id, g]));
  const activeGuests = guestData.guests.filter((g) => !g.archived);
  const defaultExpires = new Date(now.getTime() + 120 * 86_400_000).toISOString().slice(0, 10);
  const showParties = partyLinksEnabled();
  const groups = showParties
    ? partyGroups({
        // Event order (date, then name), so each party lists its events as the guest sees them.
        invitations: [...data.invitations].sort(
          (a, b) =>
            data.events.findIndex((e) => e.id === a.eventId) -
            data.events.findIndex((e) => e.id === b.eventId),
        ),
        members: data.members,
        parties: data.parties,
        now,
      })
    : [];
  const livePartyIds = new Set(data.parties.filter((p) => partyIsLive(p, now)).map((p) => p.id));

  const tabs: SectionTab[] = [
    ...data.events.map((event) => ({ id: `event-${event.id}`, label: event.name })),
    ...(groups.length > 0 ? [{ id: "party-links", label: "All-event links" }] : []),
  ];
  const tab = resolveTab(tabParam, tabs);
  const view = await pageView(wid, query, "list");
  // The open event's guest list (ADR-075): who is on it without a link yet, to create theirs here.
  const openEvent = data.events.find((e) => tab === `event-${e.id}`) ?? null;
  const roster = openEvent ? await loadEventRoster(wid, openEvent.id) : null;
  const emailsOn = guestEmailEnabled();
  const canSend = hasCapability(access, "external.send");
  const layoutParam = Array.isArray(query.layout) ? query.layout[0] : query.layout;

  const invitationColumns: CollectionColumn[] = [
    { key: "guests", label: "Guests and answers", wrap: true, sortable: false },
    { key: "attending", label: "Attending", numeric: true },
    { key: "expires", label: "Link works until" },
    { key: "deadline", label: "Reply by" },
    { key: "plusOnes", label: "Plus-ones" },
  ];
  const invitationColumnsMenu = await chooseColumns(wid, "invitations", invitationColumns);
  // When an invitation was emailed (INV-3), through its own email or its all-events invitation's.
  const emailedOn = (inv: { id: string; partyId: string | null }) =>
    emailed.get(inv.partyId ? `party:${inv.partyId}` : `event:${inv.id}`) ?? null;
  // Prepared invitations with no link yet (ADR-078): Share by hand makes their links.
  const anyNotSent = data.invitations.some((i) => !i.issued && i.revokedAt === null);
  return (
    <PageTemplate
      kind="list"
      header={
        <>
          <GuestsTabs base={base} active="invitations" />
          <PageHeader
            title="Invitations & replies"
            detail="For each event: who still needs a link, their replies, and the emails you prepare and approve."
            action={
              <>
                {data.events.length > 0 && (
                  <ButtonLink href={`${base}/guests/invitations/bulk`} variant="outline">
                    Prepare invitations
                  </ButtonLink>
                )}
                {anyNotSent && emailsOn && (
                  <ButtonLink href={`${base}/guests/invitations/send`} variant="outline">
                    Send invitations
                  </ButtonLink>
                )}
                {anyNotSent && (
                  <ButtonLink href={`${base}/guests/invitations/share`} variant="outline">
                    Share by hand
                  </ButtonLink>
                )}
                <TrayButton
                  label="Add an event"
                  // The event's Invite guests is the main action once there is an event.
                  variant={data.events.length > 0 ? "outline" : "primary"}
                  title="Add an event"
                  description="Such as your ceremony or reception. Guests are invited to each event separately."
                >
                  <EventForm
                    workspaceId={wid}
                    submitLabel="Add event"
                    weddingZone={access.wedding.timezone}
                    timeZones={listTimeZones()}
                  />
                </TrayButton>
              </>
            }
          />
        </>
      }
    >
      {tabs.length > 1 && (
        <SectionTabs
          label="Events and invitation links"
          basePath={`${base}/guests/invitations`}
          tabs={tabs}
          active={tab}
          keep={{ layout: layoutParam }}
        />
      )}
      {tabs.length > 0 && (
        <div className="flex justify-end">
          <div className="relative">
            <ViewMenu
              placement="auto"
              label="Invitations view"
              path={`${base}/guests/invitations`}
              query={query}
              view={view}
              columns={invitationColumnsMenu}
              titleLabel="Invitation"
            />
          </div>
        </div>
      )}

      {tab === "party-links" && groups.length > 0 && (
        <PartyLinksSection
          workspaceId={wid}
          groups={groups}
          eventName={(invitationId) => {
            const inv = data.invitations.find((i) => i.id === invitationId);
            return data.events.find((e) => e.id === inv?.eventId)?.name ?? "Event";
          }}
          weddingZone={access.wedding.timezone}
          view={view}
        />
      )}

      {data.events.length === 0 && (
        <CollectionEmpty
          kind="none"
          title="No events yet"
          help="Add your first event, such as the ceremony or reception, to start inviting guests."
          action={
            <ButtonLink href={`${base}/plan/events?add=1`} variant="outline">
              Add your first event
            </ButtonLink>
          }
        />
      )}

      {data.events.map((event) => {
        if (tab !== `event-${event.id}`) return null;
        const members = data.members.filter((m) => m.eventId === event.id && m.active);
        const counts = demand.byEvent.get(event.id);
        const meals = data.mealOptions.filter((m) => m.eventId === event.id);
        const activeMeals = meals.filter((m) => m.active);
        const invitations = data.invitations.filter((i) => i.eventId === event.id);
        const eventZone = effectiveEventZone(event.timeZone, access.wedding.timezone);
        const invitedGuestIds = new Set(members.map((m) => m.guestId));
        const householdPicks = guestData.households
          .map((h) => {
            const inHousehold = activeGuests.filter((g) => g.householdId === h.id);
            return {
              id: h.id,
              name: h.name,
              total: inHousehold.length,
              invitable: inHousehold.filter((g) => !invitedGuestIds.has(g.id)).length,
            };
          })
          .filter((h) => h.total > 0);
        const soloPicks = activeGuests
          .filter((g) => g.householdId === null && !invitedGuestIds.has(g.id))
          .map((g) => ({ id: g.id, name: g.fullName }));
        const mealName = (id: string | null) =>
          id ? (meals.find((m) => m.id === id)?.name ?? "Unknown") : null;
        const eventHeading = `event-${event.id}`;
        const form = forms?.byEvent(event.id) ?? null;
        // Answers from people attending now, to questions guests are asked now (UX-11).
        const attendingIds = new Set(
          members.filter((m) => m.status === "accepted").map((m) => m.id),
        );
        const eventAnswers = forms ? forms.answers.filter((a) => a.eventId === event.id) : [];
        const askedKeys = new Set(form?.published?.definition.questions.map((q) => q.key) ?? []);
        const shownAnswers = eventAnswers
          .filter((a) => attendingIds.has(a.memberId) && askedKeys.has(a.questionKey))
          .map((a) => ({
            questionKey: a.questionKey,
            value: a.value,
            guestName: guestById.get(a.guestId)?.fullName ?? "Guest",
          }));
        const stillToInvite =
          householdPicks.reduce((n, h) => n + h.invitable, 0) + soloPicks.length;
        const overview = invitationOverview(invitations, now);
        const dateFact = (iso: string) => (
          <ZonedDate iso={iso} timeZone={eventZone} month="short" />
        );
        const without = (n: number) => (n > 0 ? ` · ${n} without a date` : "");
        const fact = "text-body-sm font-semibold text-ink-muted";
        return (
          <section key={event.id} aria-labelledby={eventHeading} className="space-y-6">
            {/* RD-05C: the event, replies, reply-by date, links and email state together, with
                Invite guests as the one main action. */}
            <Card className="space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <CardTitle>
                    <span id={eventHeading} className="scroll-mt-24 wrap-anywhere">
                      {event.name}
                    </span>
                  </CardTitle>
                  <p className="text-body-md text-ink-muted">
                    {[
                      EVENT_KIND_LABELS[event.kind].toLowerCase() === event.name.toLowerCase()
                        ? null
                        : EVENT_KIND_LABELS[event.kind],
                      formatEventDate(event.localDate) ?? "Date not set",
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                    {event.capacity !== null ? ` · capacity ${event.capacity}` : ""}
                    {event.targetAttendance !== null
                      ? ` · planning for ${event.targetAttendance}`
                      : ""}
                  </p>
                </div>
                <TrayButton
                  label="Invite guests"
                  title={`Invite guests to ${event.name}`}
                  description="Choose who gets a link to reply with."
                >
                  <InviteForm
                    workspaceId={wid}
                    eventId={event.id}
                    households={householdPicks}
                    guests={soloPicks}
                    defaultExpires={defaultExpires}
                    zoneLabel={zoneLabel(eventZone, now)}
                  />
                </TrayButton>
              </div>
              {counts && (
                <CountStrip demand={counts} eventName={event.name} capacity={event.capacity} />
              )}
              {counts && counts.yes > 0 && (
                <div>
                  <h3 className="text-label-lg font-semibold">Meal choices so far</h3>
                  <ul className="flex flex-wrap gap-x-4 text-body-sm text-ink-muted">
                    {counts.meals
                      .filter((m) => m.count > 0)
                      .map((m) => (
                        <li key={m.id}>
                          {m.name}: {m.count}
                        </li>
                      ))}
                    {counts.yesWithoutMeal > 0 && <li>No choice yet: {counts.yesWithoutMeal}</li>}
                  </ul>
                </div>
              )}
              <dl
                className="grid gap-x-6 gap-y-3 border-t border-border-hairline pt-4 text-body-md sm:grid-cols-2"
                aria-label={`Invitations for ${event.name} at a glance`}
              >
                <div>
                  <dt className={fact}>Reply by</dt>
                  <dd data-testid="reply-by">
                    {overview.replyBy.kind === "none" ? (
                      "No date set"
                    ) : overview.replyBy.kind === "one" ? (
                      <>
                        {dateFact(overview.replyBy.iso)}
                        {without(overview.replyBy.withoutDate)}
                      </>
                    ) : (
                      <>
                        Several dates, earliest {dateFact(overview.replyBy.earliest)}
                        {without(overview.replyBy.withoutDate)}
                      </>
                    )}
                  </dd>
                </div>
                <div>
                  <dt className={fact}>
                    Links
                    <InfoNote label="What “Shared” means">{SHARED_MEANING}</InfoNote>
                  </dt>
                  <dd data-testid="link-counts">{linkCountsText(overview.links)}</dd>
                </div>
                <div>
                  <dt className={fact}>Still to invite</dt>
                  <dd>{stillToInviteText(stillToInvite)}</dd>
                </div>
                <div className="sm:col-span-2">
                  <dt className={fact}>Email</dt>
                  <dd className="space-y-1">
                    <p data-testid="mail-status">{invitationMailNote(mailMode(mail))}</p>
                    {emailsOn && (
                      <a href="#emails" className={`${link} inline-flex min-h-11 items-center`}>
                        Prepare reply confirmations and reminders
                        <span className="sr-only"> for {event.name}</span>
                      </a>
                    )}
                  </dd>
                </div>
              </dl>
            </Card>

            {roster && (
              <NeedsALink
                workspaceId={wid}
                event={{ id: event.id, name: event.name }}
                roster={roster}
              />
            )}

            <div className="space-y-3">
              <h3 className="text-title">Invitations ({invitations.length})</h3>
              {invitations.length === 0 ? (
                <CollectionEmpty
                  kind="none"
                  variant="plain"
                  title="No invitations for this event yet"
                  help="Use Invite guests above to give people a link to reply with."
                />
              ) : (
                (() => {
                  const parts = invitations.map((inv) => {
                    const state = invitationState(inv, now);
                    const invMembers = data.members.filter((m) => m.invitationId === inv.id);
                    const sends = submissions.get(inv.id) ?? [];
                    const inAllEventsLink =
                      inv.partyId !== null && livePartyIds.has(inv.partyId) && state !== "revoked";
                    return {
                      inv,
                      attending: invMembers.filter((m) => m.active && m.status === "accepted")
                        .length,
                      status: [
                        ...(state !== "revoked"
                          ? [
                              !inv.issued
                                ? { tone: "neutral" as const, label: "Not sent yet" }
                                : emailedOn(inv)
                                  ? {
                                      tone: "confirmed" as const,
                                      label: `Emailed ${dayFmt(emailedOn(inv)!)}`,
                                    }
                                  : inv.deliveryStatus === "shared_manually"
                                    ? {
                                        tone: "confirmed" as const,
                                        label: `Shared by you ${dayFmt(inv.deliveryMarkedAt ?? inv.expiresAt)}`,
                                      }
                                    : { tone: "neutral" as const, label: "Not shared yet" },
                            ]
                          : []),
                        { tone: STATE_TONE[state], label: STATE_LABEL[state] },
                      ],
                      also: (
                        <>
                          {inAllEventsLink && (
                            <p className="text-body-sm text-ink-muted">
                              Also answered through the link for all events.
                            </p>
                          )}
                          {state === "expired" && (
                            <p className="text-body-sm">
                              Guests can’t open this link any more, and a new link would end on the
                              same date. Record an answer they give you with Change an answer, or
                              revoke it and invite them again.
                            </p>
                          )}
                        </>
                      ),
                      meta:
                        state === "revoked" ? null : (
                          <p className="text-body-sm text-ink-muted">
                            {state === "expired" ? "Link ended " : "Link works until "}
                            <ZonedDate iso={inv.expiresAt} timeZone={eventZone} month="short" />
                            {inv.deadline && (
                              <>
                                {" · reply by "}
                                <ZonedDate iso={inv.deadline} timeZone={eventZone} month="short" />
                              </>
                            )}
                            {inv.plusOneQuota > 0
                              ? ` · plus-ones ${inv.plusOnesUsed} of ${inv.plusOneQuota} used`
                              : ""}
                          </p>
                        ),
                      guests: (
                        <ul className="space-y-1">
                          {invMembers.map((m) => {
                            const guest = guestById.get(m.guestId);
                            return (
                              <li key={m.id} className="text-body-md">
                                {guest?.fullName ?? "Guest"}
                                {m.isPlusOne ? " (plus-one)" : ""}:{" "}
                                <span className="font-semibold">
                                  {m.active ? STATUS_LABEL[m.status] : "No longer invited"}
                                </span>
                                {m.active && m.mealOptionId ? ` · ${mealName(m.mealOptionId)}` : ""}
                              </li>
                            );
                          })}
                        </ul>
                      ),
                      actions: (
                        <>
                          {sends.length > 0 && (
                            <TrayButton
                              triggerStyle="link"
                              label={sentLabel(sends.length)}
                              ariaLabel={`${sentLabel(sends.length)} by the guest for ${inv.label}`}
                              title="What the guest sent"
                              description={inv.label}
                            >
                              <p className="text-body-sm text-ink-muted">
                                One line for each time the guest pressed Send and something changed.
                                Sends that changed nothing are not listed. Names, answers and notes
                                are not kept here; the fingerprint only shows whether two sends were
                                the same.
                              </p>
                              <ol className="mt-3 space-y-3">
                                {sends.map((x) => (
                                  <li key={x.id} className="space-y-1 text-body-md">
                                    <p className="font-semibold">
                                      <ZonedDate
                                        iso={x.submittedAt}
                                        timeZone={eventZone}
                                        month="short"
                                      />
                                      {x.partyId ? " · through the link for all events" : ""}
                                    </p>
                                    <p className="text-body-sm text-ink-muted">
                                      {x.acceptedCount} accepted · {x.declinedCount} declined
                                      {x.plusOneAdded ? " · plus-one added" : ""}
                                      {x.plusOnesRemoved > 0
                                        ? ` · ${x.plusOnesRemoved} ${x.plusOnesRemoved === 1 ? "plus-one" : "plus-ones"} removed`
                                        : ""}
                                      {x.detailsCount > 0
                                        ? ` · notes saved for ${x.detailsCount} ${x.detailsCount === 1 ? "person" : "people"}`
                                        : ""}
                                      {x.answersCount > 0
                                        ? ` · answered your questions for ${x.answersCount} ${x.answersCount === 1 ? "person" : "people"}`
                                        : ""}
                                    </p>
                                    <p className="text-body-sm text-ink-muted">
                                      {x.customForm
                                        ? `Your questions, version ${x.formVersion}`
                                        : "Standard form"}{" "}
                                      · workspace revision {x.acceptedRevision} · fingerprint{" "}
                                      <span className="font-mono">
                                        {x.payloadHash.slice(0, 10)}
                                      </span>
                                    </p>
                                  </li>
                                ))}
                              </ol>
                            </TrayButton>
                          )}
                          {state !== "revoked" && (
                            <InvitationRowActions
                              workspaceId={wid}
                              eventName={event.name}
                              invitation={{
                                id: inv.id,
                                version: inv.version,
                                label: inv.label,
                                shared: inv.deliveryStatus === "shared_manually",
                                issued: inv.issued,
                                state,
                                inAllEventsLink,
                              }}
                              people={invMembers
                                .filter((m) => m.active)
                                .map((m) => ({
                                  memberId: m.id,
                                  name: guestById.get(m.guestId)?.fullName ?? "Guest",
                                  status: m.status,
                                  mealOptionId: m.mealOptionId,
                                }))}
                              meals={activeMeals.map((m) => ({ id: m.id, name: m.name }))}
                            />
                          )}
                        </>
                      ),
                    };
                  });
                  return (
                    <CollectionView
                      view={view}
                      label={`Invitations for ${event.name}`}
                      titleLabel="Invitation"
                      titleStyle="body"
                      headingLevel={4}
                      testId="invitation-collection"
                      sorting={{ path: `${base}/guests/invitations`, query }}
                      columns={invitationColumns}
                      hiddenColumns={invitationColumnsMenu.hidden}
                      items={parts.map((p) => ({
                        key: p.inv.id,
                        id: `invitation-${p.inv.id}`,
                        title: p.inv.label,
                        status: p.status,
                        details: p.also,
                        fields: [
                          // The list keeps the dates on one line; the table splits them.
                          { key: "meta", value: p.meta },
                          { key: "guests", value: p.guests, labelled: false },
                          { key: "attending", value: p.attending, tableOnly: true },
                          {
                            key: "expires",
                            sort: p.inv.expiresAt,
                            tableOnly: true,
                            value: (
                              <ZonedDate iso={p.inv.expiresAt} timeZone={eventZone} month="short" />
                            ),
                          },
                          {
                            key: "deadline",
                            sort: p.inv.deadline,
                            tableOnly: true,
                            value: p.inv.deadline ? (
                              <ZonedDate iso={p.inv.deadline} timeZone={eventZone} month="short" />
                            ) : null,
                          },
                          {
                            key: "plusOnes",
                            tableOnly: true,
                            sort: p.inv.plusOneQuota > 0 ? p.inv.plusOnesUsed : null,
                            value:
                              p.inv.plusOneQuota > 0
                                ? `${p.inv.plusOnesUsed} of ${p.inv.plusOneQuota} used`
                                : null,
                          },
                        ],
                        actions: p.actions,
                      }))}
                    />
                  );
                })()
              )}
            </div>

            {/* Setting up what guests are asked is separate from making and sharing links. */}
            <section aria-labelledby={`asked-${event.id}`} className="space-y-2">
              <h3 id={`asked-${event.id}`} className="text-title">
                What guests are asked
              </h3>
              <p className="text-body-sm text-ink-muted">
                Every invitation to {event.name} asks these.
              </p>
              <div className="flex flex-wrap items-center gap-3">
                {/* Meals belong to the event; this invitation asks about whatever the event offers. */}
                <ButtonLink href={toEvent(event.id, "/meals")} variant="outline" size="sm">
                  {`Meal choices (${activeMeals.length})`}
                  <span className="sr-only"> for {event.name}</span>
                </ButtonLink>
                {form && (
                  <TrayButton
                    label={`Guest questions (${form.published?.definition.questions.length ?? 0})`}
                    variant="outline"
                    size="sm"
                    title="Guest questions"
                    description={event.name}
                  >
                    <RsvpFormBuilder
                      workspaceId={wid}
                      eventId={event.id}
                      eventName={event.name}
                      version={form.version}
                      draft={form.draft}
                      published={
                        form.published
                          ? {
                              version: form.published.version,
                              definition: form.published.definition,
                              publishedOn: dayFmt(form.published.publishedAt),
                            }
                          : null
                      }
                      lockedTypes={Object.fromEntries(lockedTypes(form.history))}
                    />
                  </TrayButton>
                )}
                {form?.published && form.published.definition.questions.length > 0 && (
                  <TrayButton
                    label="Answers"
                    ariaLabel={`Answers to your questions for ${event.name}`}
                    variant="outline"
                    size="sm"
                    title="Answers to your questions"
                    description={event.name}
                  >
                    <RsvpAnswers
                      summaries={summarizeAnswers(form.published.definition, shownAnswers)}
                      hiddenCount={eventAnswers.length - shownAnswers.length}
                    />
                  </TrayButton>
                )}
                <Link
                  href={toEvent(event.id)}
                  className={`${link} inline-flex min-h-11 items-center`}
                >
                  Open the event page<span className="sr-only"> for {event.name}</span>
                </Link>
              </div>
            </section>

            {emailsOn && (
              <EventEmails
                workspaceId={wid}
                wedding={access.wedding}
                event={{ id: event.id, name: event.name }}
                canSend={canSend}
              />
            )}
          </section>
        );
      })}
    </PageTemplate>
  );
}

/**
 * Who is on the event's guest list without a link yet (ADR-075), with one action: Prepare
 * invitations with this event chosen (ADR-078), as on the event's own guest list page.
 */
function NeedsALink({
  workspaceId,
  event,
  roster,
}: {
  workspaceId: string;
  event: { id: string; name: string };
  roster: Awaited<ReturnType<typeof loadEventRoster>>;
}) {
  const { roster: linked, planned } = roster;
  if (planned.length === 0 && linked.length === 0) return null;
  return (
    <section
      aria-labelledby={`needs-link-${event.id}`}
      className="space-y-3"
      data-testid="needs-link"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 id={`needs-link-${event.id}`} className="text-title">
          Needs an invitation ({planned.length})
        </h3>
        <PrepareForEventLink
          workspaceId={workspaceId}
          eventId={event.id}
          eventName={event.name}
          count={planned.length}
        />
      </div>
      {planned.length === 0 ? (
        <p className="text-body-md text-ink-muted">
          Everyone on the {event.name} guest list has an invitation.
        </p>
      ) : (
        <PlannedGuestList
          workspaceId={workspaceId}
          eventId={event.id}
          eventName={event.name}
          guests={planned}
        />
      )}
    </section>
  );
}

const BLOCKED: Record<Exclude<PartyGroup["blocked"], null | "has_link">, string> = {
  too_few_events: "Invite them to another event to make one link.",
  same_event_twice:
    "They have two invitations to the same event, so these can't share one link. Revoke one first.",
  too_many_events: "One link can cover up to 12 events.",
};

/** UX-06: one link per household for every event it is invited to. */
function PartyLinksSection({
  workspaceId,
  groups,
  eventName,
  weddingZone,
  view,
}: {
  workspaceId: string;
  groups: PartyGroup[];
  eventName: (invitationId: string) => string;
  weddingZone: string;
  view: ListView;
}) {
  const parts = groups.map((g) => {
    const covered = g.party
      ? g.invitationIds.filter((id) => !g.notInLink.includes(id))
      : g.invitationIds;
    return {
      g,
      status: [
        g.party
          ? { tone: "confirmed" as const, label: "Link made" }
          : { tone: "neutral" as const, label: "No link yet" },
      ],
      covers: `${g.party ? "Covers " : "Would cover "}${covered.map(eventName).join(", ")}`,
      notes: (
        <>
          {g.party && (
            <p className="text-body-sm text-ink-muted">
              Link works until{" "}
              <ZonedDate iso={g.party.expiresAt} timeZone={weddingZone} month="short" />. Each event
              keeps its own reply-by date.
            </p>
          )}
          {g.notInLink.length > 0 && (
            <p className="text-body-sm text-ink-muted">
              Not in this link: {g.notInLink.map(eventName).join(", ")}. To include it, revoke this
              link and make a new one.
            </p>
          )}
          {g.blocked && g.blocked !== "has_link" && (
            <p className="text-body-sm text-ink-muted">{BLOCKED[g.blocked]}</p>
          )}
        </>
      ),
      controls: (
        <PartyLinkControls
          workspaceId={workspaceId}
          label={g.label}
          invitationIds={g.invitationIds}
          canCreate={g.blocked === null}
          party={g.party ? { id: g.party.id, version: g.party.version } : null}
          events={covered.map(eventName)}
        />
      ),
    };
  });
  return (
    <section aria-labelledby="party-links" className="space-y-3">
      <h2 id="party-links" className="scroll-mt-24 text-title">
        One link for all events
      </h2>
      <p className="text-body-md text-ink-muted">
        A household invited to more than one event can answer them all from one link. Their link for
        each event keeps working, and both show the same answers.
      </p>
      <CollectionView
        view={view}
        label="Links for all events"
        titleLabel="Household"
        titleStyle="body"
        headingLevel={3}
        testId="party-link-collection"
        columns={[
          { key: "covers", label: "Events" },
          { key: "notes", label: "Notes" },
        ]}
        items={parts.map((p) => ({
          key: p.g.key,
          title: p.g.label,
          status: p.status,
          fields: [
            { key: "covers", value: p.covers, labelled: false },
            { key: "notes", value: p.notes, labelled: false },
          ],
          actions: p.controls,
        }))}
      />
    </section>
  );
}
