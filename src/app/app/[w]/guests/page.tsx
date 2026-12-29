import { CircleAlert, Mail, Phone } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader, PageTemplate } from "@/components/shell/page-template";
import { ActionMenu, type ActionCommand } from "@/components/ui/action-menu";
import { SelectCheckbox, SelectionProvider } from "@/components/ui/selection";
import {
  CollectionView,
  Initials,
  type CollectionColumn,
  type CollectionGroup,
} from "@/components/ui/collection-view";
import { ButtonLink } from "@/components/ui/button";
import { CollectionEmpty } from "@/components/ui/collection-empty";
import { ScreenHint } from "@/components/ui/screen-hint";
import { ViewMenu } from "@/components/ui/view-menu";
import { parseSpacing, queryHref } from "@/domain/display/view";
import { nameKey } from "@/domain/guests/import";
import { householdTones } from "@/domain/guests/household-tone";
import { PRIORITY_LABELS, isPriorityTier, tierOf } from "@/domain/guests/priority";
import { sideName } from "@/domain/guests/sides";
import { guestHref, guestRowId, listQueryString } from "@/domain/guests/list-return";
import {
  ANSWER_LABELS,
  OVERALL_REPLY_LABELS,
  REPLY_FILTER_LABELS,
  answerOf,
  describeSeat,
  isOverallReplyFilter,
  isReplyFilter,
  matchesOverallReply,
  matchesReply,
  needsMeal,
  needsSeat,
  overallReplyTotals,
  replyTotals,
  type GuestReplies,
  type GuestReply,
  type ReplyAnswer,
} from "@/domain/guests/replies";
import { plainNote } from "@/domain/notes/rich-notes";
import type { GuestBulkItem } from "@/domain/guests/bulk";
import { GuestAddMenu } from "@/features/guests/guest-add-menu";
import {
  GuestChangeProvider,
  GuestSelectionBar,
  type GuestChangeOptions,
} from "@/features/guests/guest-bulk";
import { GuestsTabs } from "@/features/guests/guests-tabs";
import { GuestFilters } from "@/features/guests/guest-filters";
import { GuestRowMenu } from "@/features/guests/guest-row-menu";
import { TierSummary } from "@/features/guests/tier-summary";
import { tierLevels } from "@/domain/guests/tiers";
import { ReplyButtons, type ReplyButton } from "@/features/guests/reply-buttons";
import { ReturnToRow } from "@/features/guests/return-to-row";
import { hasCapability, requireWorkspace } from "@/server/auth/workspace-guard";
import { loadEventRecords } from "@/server/events/queries";
import { loadEventLists } from "@/server/guests/event-lists-read";
import { loadEventRooms, loadPerGuestCostInputs } from "@/server/guests/tier-figures-read";
import { loadWeddingSettings } from "@/server/workspace/queries";
import {
  EVENT_STATUS_LABELS,
  guestEventStatuses,
  type GuestEventStatus,
} from "@/domain/guests/event-lists";
import {
  loadGuestNotes,
  loadGuestSides,
  loadGuests,
  type GuestRecord,
} from "@/server/guests/queries";
import { loadGuestEventAnswers, loadGuestReplies } from "@/server/guests/replies";
import { chooseColumns } from "@/server/display/columns";
import { responsivePageView } from "@/server/display/view";

export const metadata: Metadata = { title: "Guest list" };

const link = "font-semibold text-action-emphasis underline underline-offset-4";

type Query = {
  q?: string;
  age?: string;
  tag?: string;
  priority?: string;
  side?: string;
  party?: string;
  on?: string;
  view?: string;
  event?: string;
  reply?: string;
  layout?: string;
  spacing?: string;
  sort?: string;
  dir?: string;
};

/** A sort the table may honour: a column key or nothing. The table ignores keys it lacks. */
const sortKey = (v: string | undefined) => (v && /^[a-z_]{1,32}$/.test(v) ? v : undefined);

export default async function GuestsPage({
  params,
  searchParams,
}: {
  params: Promise<{ w: string }>;
  searchParams: Promise<Query>;
}) {
  const { w } = await params;
  const query = await searchParams;
  const access = await requireWorkspace(w);
  const wid = access.wedding.id;
  const base = `/app/${wid}`;
  // A table on a laptop, a list on a phone, until someone chooses a view (RF-07A).
  const {
    view: layout,
    screen,
    adaptive,
  } = await responsivePageView(wid, query, { narrow: "list", wide: "table" });
  const spacing = parseSpacing(query.spacing);

  if (!hasCapability(access, "guests.manage")) {
    return (
      <PageTemplate kind="reading" header={<PageHeader title="Guest list" />}>
        <p className="text-body-md">
          The guest list holds private contact details, so it is limited to the workspace owner and
          partner. Ask them if you need a guest&apos;s details.
        </p>
      </PageTemplate>
    );
  }

  const canSetTarget = hasCapability(access, "settings.edit");
  const [data, events, settings, costs, sides] = await Promise.all([
    loadGuests(wid),
    loadEventRecords(wid),
    loadWeddingSettings(wid),
    // Per-guest costs at each priority level (ADR-076); none for someone who can't read the budget.
    loadPerGuestCostInputs(wid).catch(() => null),
    loadGuestSides(wid),
  ]);
  const showArchived = query.view === "archived";
  // Replies follow event_demand, which leaves archived guests out, so the archived view has none.
  const event = showArchived ? undefined : events.find((e) => e.id === query.event);
  const canSeePrivate = hasCapability(access, "guests.sensitive.read");
  // One event: its answers, meals and seats. No event: each guest's answers across all events.
  const replies = event ? await loadGuestReplies(wid, event.id) : null;
  // Each guest's answers across events, and the event guest lists they are on (ADR-075). Both are
  // read in every view with events, since the bulk bar needs each guest's events.
  const [allAnswers, eventLists] =
    !showArchived && events.length > 0
      ? await Promise.all([loadGuestEventAnswers(wid), loadEventLists(wid)])
      : [null, null];
  const eventAnswers = event ? null : allAnswers;
  const notes = event && canSeePrivate ? await loadGuestNotes(wid) : null;
  const reply = replies
    ? isReplyFilter(query.reply) && (replies.asksMeal || query.reply !== "no_meal")
      ? query.reply
      : ""
    : eventAnswers && isOverallReplyFilter(query.reply)
      ? query.reply
      : "";
  const active = data.guests.filter((g) => !g.archived);
  const archivedCount = data.guests.length - active.length;
  const allTags = [...new Set(active.flatMap((g) => g.tags))].sort((a, b) => a.localeCompare(b));

  const q = (query.q ?? "").trim().slice(0, 100);
  const qKey = nameKey(q);
  const age = query.age === "adult" || query.age === "child" ? query.age : "";
  const tag = allTags.includes(query.tag ?? "") ? (query.tag ?? "") : "";
  const priority = isPriorityTier(query.priority) ? query.priority : "";
  // Side (ADR-077): a side's id, or "none" for guests without one.
  const side =
    query.side === "none" || sides.some((s) => s.id === query.side) ? (query.side ?? "") : "";
  const party = query.party === "yes" || query.party === "no" ? query.party : "";
  // "On the guest list for": an event's id, or "none" for guests on no event (ADR-075).
  const on =
    eventLists && (query.on === "none" || events.some((e) => e.id === query.on))
      ? (query.on ?? "")
      : "";
  const filtering =
    q !== "" ||
    age !== "" ||
    tag !== "" ||
    priority !== "" ||
    side !== "" ||
    party !== "" ||
    on !== "" ||
    reply !== "";
  const matches = (g: GuestRecord) =>
    (qKey === "" ||
      nameKey(g.fullName).includes(qKey) ||
      (g.email ?? "").toLowerCase().includes(q.toLowerCase())) &&
    (age === "" || g.ageGroup === age) &&
    (tag === "" || g.tags.includes(tag)) &&
    (priority === "" || tierOf(g.priority) === priority) &&
    (side === "" || (side === "none" ? g.sideId === null : g.sideId === side)) &&
    (party === "" || g.weddingParty === (party === "yes")) &&
    (on === "" ||
      (on === "none"
        ? (eventLists?.get(g.id)?.size ?? 0) === 0
        : (eventLists?.get(g.id)?.has(on) ?? false))) &&
    (replies === null || !isReplyFilter(reply) || matchesReply(replies.byGuest.get(g.id), reply)) &&
    (eventAnswers === null ||
      !isOverallReplyFilter(reply) ||
      matchesOverallReply(eventAnswers.get(g.id), reply));
  const visible = data.guests.filter((g) => g.archived === showArchived).filter(matches);

  const households = new Map(data.households.map((h) => [h.id, h]));
  const activeHouseholds = new Set(active.flatMap((g) => (g.householdId ? [g.householdId] : [])))
    .size;
  const groups = new Map<string, GuestRecord[]>();
  for (const g of visible) {
    const key = g.householdId ?? "";
    groups.set(key, [...(groups.get(key) ?? []), g]);
  }
  const ordered = [...groups.entries()].sort(([a], [b]) => {
    if (a === "") return 1;
    if (b === "") return -1;
    return (households.get(a)?.name ?? "").localeCompare(households.get(b)?.name ?? "");
  });
  // Every household in the order the list shows them, so a filter never changes a colour.
  const tones = householdTones(
    [...data.households].sort((a, b) => a.name.localeCompare(b.name)).map((h) => h.id),
  );
  const adults = active.filter((g) => g.ageGroup === "adult").length;
  const children = active.filter((g) => g.ageGroup === "child").length;
  const totals = replies
    ? replyTotals(
        active.map((g) => g.id),
        replies,
      )
    : null;
  const overallTotals = eventAnswers
    ? overallReplyTotals(
        active.map((g) => g.id),
        eventAnswers,
      )
    : null;
  const eventNames = new Map(events.map((e) => [e.id, e.name]));
  const eventOrder = new Map(events.map((e, i) => [e.id, i]));
  const replyHref = (f: string) => `${base}/guests?event=${event?.id ?? ""}&reply=${f}`;
  // The chosen event's exceptions, each a link to the filter that lists those guests.
  const exceptions =
    totals && replies
      ? [
          replies.asksMeal &&
            totals.no_meal > 0 &&
            reply !== "no_meal" && {
              filter: "no_meal",
              label: `${totals.no_meal} attending without a meal`,
            },
          totals.not_seated > 0 &&
            reply !== "not_seated" && {
              filter: "not_seated",
              label: `${totals.not_seated} attending, not seated`,
            },
        ].filter((x): x is { filter: string; label: string } => Boolean(x))
      : [];
  // How the list is shown for this visit; filters, Clear filters and View all keep it.
  const sort = sortKey(query.sort);
  const presentation = {
    layout: query.layout ? layout : undefined,
    spacing: spacing === "compact" ? spacing : undefined,
    sort,
    dir: sort && query.dir === "desc" ? "desc" : sort ? "asc" : undefined,
  };
  const clearHref = queryHref(`${base}/guests`, {
    view: showArchived ? "archived" : undefined,
    ...presentation,
    event: event?.id,
  });
  const criteria = [
    q && `“${q}”`,
    event && isReplyFilter(reply)
      ? REPLY_FILTER_LABELS[reply]
      : isOverallReplyFilter(reply)
        ? OVERALL_REPLY_LABELS[reply]
        : "",
    age === "adult" ? "Adults" : age === "child" ? "Children" : "",
    tag && `Tag: ${tag}`,
    priority && `Priority: ${priority === "none" ? "Not set" : PRIORITY_LABELS[priority]}`,
    side && (side === "none" ? "No side" : `Side: ${sideName(side, sides) ?? "a side"}`),
    party && (party === "yes" ? "In the wedding party" : "Not in the wedding party"),
    on && (on === "none" ? "On no event" : `On: ${eventNames.get(on) ?? "an event"}`),
  ].filter((c): c is string => Boolean(c));

  // The reply buttons (RF-07A): All, Attending, Waiting and Declined with their counts, each a link
  // that keeps search, tag, age, event and the view. With an event they count that event's answers;
  // with none, each guest's answers across events ("Declined" is then declined every event).
  const counts = totals ?? overallTotals;
  const replyHrefFor = (value: string) => {
    const params = new URLSearchParams();
    const keep: Record<string, string | undefined> = {
      view: showArchived ? "archived" : undefined,
      ...presentation,
      q: q || undefined,
      event: event?.id,
      age: age || undefined,
      tag: tag || undefined,
      priority: priority || undefined,
      side: side || undefined,
      party: party || undefined,
      on: on || undefined,
      reply: value || undefined,
    };
    for (const [k, v] of Object.entries(keep)) if (v) params.set(k, v);
    return params.size ? `${base}/guests?${params}` : `${base}/guests`;
  };
  const replyButtons: ReplyButton[] | null =
    counts && !showArchived
      ? [
          { key: "", label: "All", count: active.length },
          { key: "yes", label: "Attending", count: counts.yes },
          { key: "waiting", label: "Waiting", count: counts.waiting },
          // ADR-078: prepared invitations, only while there are some (or the filter is on).
          ...(counts.not_sent > 0 || reply === "not_sent"
            ? [{ key: "not_sent", label: "Not sent yet", count: counts.not_sent }]
            : []),
          { key: "no", label: "Declined", count: counts.no },
        ].map((b) => ({
          key: b.key || "all",
          label: b.label,
          count: b.count,
          href: replyHrefFor(b.key),
          active: reply === b.key,
        }))
      : null;

  // Import sits in the Add new menu (ADR-071); download is the page menu's only action, so the menu
  // appears once there is a list to download. An empty list also offers import in its body.
  const pageActions: ActionCommand[] = [
    ...(active.length > 0
      ? [
          {
            key: "csv",
            label: "Download the list as CSV",
            href: `${base}/guests/export`,
            download: true,
          },
        ]
      : []),
  ];
  // Each guest link carries this view, so the guest's page can return to it (and to the row).
  const listQuery = listQueryString(query);
  // Bulk edits (ADR-071) act on guests still on the list; archived guests are restored one by one.
  const selecting = !showArchived && active.length > 0;
  // Each guest's events for the bulk bar, true where they have a link (ADR-075).
  const onEventsOf = (id: string): Record<string, boolean> | undefined => {
    const listed = eventLists?.get(id);
    if (!listed) return eventLists ? {} : undefined;
    const linked = new Set((allAnswers?.get(id) ?? []).map((a) => a.eventId));
    return Object.fromEntries([...listed].map((e) => [e, linked.has(e)]));
  };
  const bulkItems: GuestBulkItem[] = active.map((g) => {
    const r = replies?.byGuest.get(g.id);
    return {
      id: g.id,
      name: g.fullName,
      version: g.version,
      householdName: g.householdId ? (households.get(g.householdId)?.name ?? null) : null,
      ageGroup: g.ageGroup === "adult" || g.ageGroup === "child" ? g.ageGroup : null,
      priority: g.priority,
      sideId: g.sideId,
      weddingParty: g.weddingParty,
      tags: g.tags,
      onEvents: onEventsOf(g.id),
      reply: replies ? (r ? { status: r.status, mealOptionId: r.mealOptionId } : null) : undefined,
    };
  });
  const shownIds = visible.map((g) => g.id);
  const bulkById = new Map(bulkItems.map((i) => [i.id, i]));
  // The Change choices' page-wide lists, given once for every row's menu and the bar (ADR-077).
  const changeOptions: GuestChangeOptions = {
    workspaceId: wid,
    event:
      replies && event
        ? { id: event.id, name: event.name, mealOptions: replies.mealOptions }
        : null,
    householdNames: data.households.map((h) => h.name),
    allTags,
    sides,
    events: eventLists ? events.map((e) => ({ id: e.id, name: e.name })) : [],
  };
  // Headcount by priority for the guests the filters show (ADR-076), with the room at the event
  // chosen under "On the guest list for", else the one whose replies are shown.
  const levels = showArchived
    ? []
    : tierLevels(
        visible.map((g) => ({
          priority: g.priority,
          ageGroup: g.ageGroup === "adult" || g.ageGroup === "child" ? g.ageGroup : null,
        })),
      );
  const roomEventId = on && on !== "none" ? on : event?.id;
  // The table's columns (ADR-077): each page declares them once with its defaults; people choose
  // which show under View › Columns. Email and Phone are off by default; Priority and Side show.
  const columns: CollectionColumn[] = [
    ...(replies
      ? [
          { key: "meal", label: "Meal" },
          { key: "seat", label: "Seat" },
        ]
      : [{ key: "age", label: "Age" }]),
    { key: "priority", label: "Priority" },
    ...(sides.length > 0 ? [{ key: "side", label: "Side" }] : []),
    { key: "wedding_party", label: "Wedding party", defaultHidden: true },
    ...(replies ? [] : [{ key: "tags", label: "Tags", sortable: false }]),
    { key: "email", label: "Email", defaultHidden: true },
    { key: "phone", label: "Phone", defaultHidden: true },
    ...(notes ? [{ key: "notes", label: "Dietary and access", wrap: true, sortable: false }] : []),
    ...(eventAnswers
      ? [{ key: "events", label: "Replies by event", wrap: true, sortable: false }]
      : []),
  ];
  const columnMenu = await chooseColumns(wid, "guests", columns);
  const roomEvent = roomEventId ? events.find((e) => e.id === roomEventId) : undefined;
  const room =
    roomEvent && levels.length > 0
      ? ((await loadEventRooms(wid, [roomEvent]))[0] ?? {
          eventId: roomEvent.id,
          eventName: roomEvent.name,
          placeName: null,
          capacity: null,
        })
      : null;
  const tierProps = {
    levels,
    filtered: filtering,
    target: settings.targetGuestCount,
    room,
    costs,
    setTarget: canSetTarget ? { workspaceId: wid, version: settings.version } : null,
  };

  return (
    <PageTemplate
      kind="list"
      // A phone keeps the list's first row above the bottom bar (RD-05A), so the gap is tighter.
      tightOnPhone
      header={
        <>
          <GuestsTabs base={base} active="list" />
          <PageHeader
            title="Guest list"
            inline
            detail={
              active.length > 0 && (
                <>
                  {active.length} {active.length === 1 ? "guest" : "guests"}
                  {/* Phones keep the title row to one line: households head the groups below, and the
                  Adult or child filter has the ages. */}
                  <span className="hidden sm:inline">
                    {" "}
                    · {activeHouseholds} {activeHouseholds === 1 ? "household" : "households"} ·{" "}
                    {adults} {adults === 1 ? "adult" : "adults"} · {children}{" "}
                    {children === 1 ? "child" : "children"}
                    {active.length - adults - children > 0 &&
                      ` · ${active.length - adults - children} age unspecified`}
                  </span>
                </>
              )
            }
            action={
              <GuestAddMenu
                workspaceId={wid}
                householdNames={data.households.map((h) => h.name)}
                showPrivate={canSeePrivate}
                importHref={`${base}/guests/import`}
              />
            }
            menu={
              <ActionMenu name="Guest list" label="Guest list actions" groups={[pageActions]} />
            }
          />
        </>
      }
    >
      <ReturnToRow />
      {adaptive && <ScreenHint drawn={screen} />}

      <GuestChangeProvider options={changeOptions}>
        <SelectionProvider storageKey={`guest-picks:${wid}`} options={bulkItems}>
          <section aria-labelledby="list" className="space-y-2 sm:space-y-4">
            {data.guests.length > 0 && (
              <>
                <GuestFilters
                  base={base}
                  q={q}
                  age={age}
                  tag={tag}
                  priority={priority}
                  side={side}
                  party={party}
                  sides={sides}
                  on={on}
                  listsShown={eventLists !== null}
                  allTags={allTags}
                  events={showArchived ? [] : events.map((e) => ({ id: e.id, name: e.name }))}
                  event={event?.id ?? ""}
                  reply={reply}
                  asksMeal={replies?.asksMeal ?? false}
                  anyNotSent={(counts?.not_sent ?? 0) > 0}
                  showArchived={showArchived}
                  presentation={presentation}
                  clearHref={clearHref}
                  view={
                    <ViewMenu
                      label="Guest list view"
                      path={`${base}/guests`}
                      query={query}
                      view={layout}
                      spacing={spacing}
                      columns={columnMenu}
                      titleLabel="Guest"
                    />
                  }
                />

                {replyButtons && (
                  <ReplyButtons
                    label={event ? `Guests by answer to ${event.name}` : "Guests by answer"}
                    buttons={replyButtons}
                  />
                )}
                {event && exceptions.length > 0 && (
                  /* Separate 44px targets: inline links on wrapped lines would overlap. */
                  <ul
                    className="-mt-1 flex flex-wrap gap-x-4 text-body-sm sm:-mt-2"
                    aria-label={`Needs attention for ${event.name}`}
                  >
                    {exceptions.map((x) => (
                      <li key={x.filter}>
                        <Link
                          href={replyHref(x.filter)}
                          className={`${link} inline-flex min-h-11 items-center`}
                        >
                          {x.label}
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
            <TierSummary placement="above" {...tierProps} />
            {/* The page title already names the list, so the heading and count are spoken only, unless
            the list is narrowed or archived; then the block takes no space (absolute). */}
            <div className={filtering || showArchived ? undefined : "sr-only"}>
              <h2 id="list" className={showArchived ? "font-serif text-headline-sm" : "sr-only"}>
                {showArchived ? "Archived guests" : "Your guests"}
              </h2>
              {/* The heading counts the whole list, so the count is spoken but only shown when narrowed. */}
              {data.guests.length > 0 && (
                <p
                  role="status"
                  className={filtering || showArchived ? "text-body-sm text-ink-muted" : "sr-only"}
                >
                  Showing {visible.length} {visible.length === 1 ? "guest" : "guests"}
                  {filtering ? " that match" : ""}.
                </p>
              )}
            </div>

            {ordered.length === 0 ? (
              data.guests.length === 0 ? (
                <CollectionEmpty
                  kind="none"
                  title="No guests yet"
                  testId="guest-empty"
                  help="Add people one at a time, or bring in a whole list at once."
                  action={
                    <ButtonLink href={`${base}/guests/import`} variant="outline">
                      Import a spreadsheet
                    </ButtonLink>
                  }
                />
              ) : filtering ? (
                <CollectionEmpty
                  kind="no-matches"
                  title={showArchived ? "No archived guests match." : "No guests match."}
                  criteria={criteria}
                  clearHref={clearHref}
                  testId="guest-empty"
                />
              ) : showArchived ? (
                <CollectionEmpty
                  kind="none"
                  title="No archived guests"
                  testId="guest-empty"
                  help="Guests you remove from the wedding are kept here, with their history."
                />
              ) : (
                <CollectionEmpty
                  kind="none"
                  title="No guests on the list"
                  testId="guest-empty"
                  help="Everyone you added has been removed from the wedding. Restore someone from the archive, or add a new guest."
                />
              )
            ) : (
              <CollectionView
                view={layout}
                spacing={spacing}
                label={showArchived ? "Archived guests" : "Your guests"}
                titleLabel="Guest"
                titleStyle="sans"
                headingLevel={3}
                testId="guest-collection"
                sorting={{ path: `${base}/guests`, query }}
                groupLabel="Household"
                inlineStatus
                columns={columns}
                hiddenColumns={columnMenu.hidden}
                groups={ordered.map(([hid, members]): CollectionGroup => {
                  const h = households.get(hid);
                  const address = canSeePrivate ? h?.address?.trim() : null;
                  return {
                    key: hid || "none",
                    label: h ? h.name : "No household",
                    heading: (
                      <>
                        {h ? h.name : "Individual guests"}
                        {address && (
                          <span className="block font-normal whitespace-pre-line">{address}</span>
                        )}
                      </>
                    ),
                    items: members.map((g) => {
                      const guestReply = replies?.byGuest.get(g.id);
                      const note = notes?.get(g.id);
                      const showNote =
                        guestReply !== undefined && guestReply.answer !== "no" && hasNote(note);
                      // Rows keep to names, households and replies (RD-05A): tags only. Age is in
                      // the table, the grid's cards and the Adult or child filter.
                      const ageTags = (
                        <AgeTags guest={layout === "grid" ? g : { ...g, ageGroup: null }} />
                      );
                      const hasAgeTags = Boolean(
                        (layout === "grid" && g.ageGroup) || g.tags.length > 0,
                      );
                      const r = replies ? replyValues(guestReply, replies) : null;
                      return {
                        key: g.id,
                        id: guestRowId(g.id),
                        testId: "guest-row",
                        title: g.fullName,
                        href: guestHref(base, g.id, listQuery),
                        leading: g.archived ? undefined : (
                          <SelectCheckbox id={g.id} name={g.fullName} phoneReveal />
                        ),
                        visual: (
                          <Initials
                            name={g.fullName}
                            tone={g.householdId ? tones.get(g.householdId) : undefined}
                          />
                        ),
                        status: replies
                          ? [
                              !guestReply && event && eventLists?.get(g.id)?.has(event.id)
                                ? { tone: "pending" as const, label: EVENT_STATUS_LABELS.no_link }
                                : answerStatus(guestReply),
                            ]
                          : undefined,
                        subtitle: [
                          guestReply?.isPlusOne ? "Plus-one" : null,
                          guestReply?.replyClosed ? "Reply date passed" : null,
                        ]
                          .filter(Boolean)
                          .join(" · "),
                        fields: [
                          // The table has a column for each and the grid's cards a line; the list keeps
                          // its rows to the name, household and replies (RD-05A).
                          {
                            key: "contact",
                            icon: g.email ? Mail : Phone,
                            value:
                              layout === "grid"
                                ? [g.email, g.phone].filter(Boolean).join(" · ") || null
                                : null,
                          },
                          { key: "email", value: g.email ?? null, tableOnly: true },
                          { key: "phone", value: g.phone ?? null, tableOnly: true },
                          {
                            key: "priority",
                            value: g.priority ? PRIORITY_LABELS[g.priority] : null,
                            tableOnly: true,
                          },
                          { key: "side", value: sideName(g.sideId, sides), tableOnly: true },
                          {
                            key: "wedding_party",
                            value: g.weddingParty ? "Yes" : null,
                            tableOnly: true,
                          },
                          ...(r
                            ? [
                                { key: "meal", value: r.meal, sort: guestReply?.meal ?? null },
                                {
                                  key: "seat",
                                  value: r.seat,
                                  sort: guestReply?.seat ? describeSeat(guestReply.seat) : null,
                                },
                                { key: "ageTags", value: hasAgeTags ? ageTags : null },
                              ]
                            : [
                                { key: "ageTags", value: hasAgeTags ? ageTags : null },
                                {
                                  key: "age",
                                  value:
                                    g.ageGroup === "adult"
                                      ? "Adult"
                                      : g.ageGroup === "child"
                                        ? "Child"
                                        : null,
                                  tableOnly: true,
                                },
                                {
                                  key: "tags",
                                  value:
                                    g.tags.length > 0 ? (
                                      <AgeTags guest={{ ...g, ageGroup: null }} />
                                    ) : null,
                                  tableOnly: true,
                                },
                              ]),
                          ...(notes
                            ? [
                                {
                                  key: "notes",
                                  labelled: false,
                                  value: showNote ? <NoteCell note={note} /> : null,
                                },
                              ]
                            : []),
                          ...(eventAnswers
                            ? [
                                {
                                  key: "events",
                                  labelled: false,
                                  value: (
                                    <EventAnswers
                                      statuses={guestEventStatuses(
                                        eventLists?.get(g.id),
                                        eventAnswers.get(g.id),
                                      )}
                                      names={eventNames}
                                      order={eventOrder}
                                    />
                                  ),
                                },
                              ]
                            : []),
                        ],
                        // Archived guests are restored from their page, so they have no menu.
                        actions: g.archived ? null : (
                          <GuestRowMenu
                            workspaceId={wid}
                            guestId={g.id}
                            version={g.version}
                            name={g.fullName}
                            item={bulkById.get(g.id)}
                          />
                        ),
                      };
                    }),
                  };
                })}
              />
            )}
            <TierSummary placement="after" {...tierProps} />
            {selecting && (
              <GuestSelectionBar {...changeOptions} items={bulkItems} shownIds={shownIds} />
            )}
            {(showArchived || archivedCount > 0) && (
              <p className="text-body-sm">
                {showArchived ? (
                  <Link
                    href={`${base}/guests`}
                    className={`${link} inline-flex min-h-11 items-center`}
                  >
                    Back to your guests
                  </Link>
                ) : (
                  <Link
                    href={`${base}/guests?view=archived`}
                    className={`${link} inline-flex min-h-11 items-center`}
                  >
                    View {archivedCount} archived {archivedCount === 1 ? "guest" : "guests"}
                  </Link>
                )}
              </p>
            )}
          </section>
        </SelectionProvider>
      </GuestChangeProvider>
    </PageTemplate>
  );
}

function Flag({ children }: { children: string }) {
  return (
    <span className="inline-flex items-start gap-1 font-semibold text-status-pending-fg">
      <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      {children}
    </span>
  );
}

const ANSWER_TONES = {
  yes: "confirmed",
  waiting: "pending",
  not_sent: "neutral",
  no: "neutral",
  not_invited: "neutral",
} as const satisfies Record<ReplyAnswer, string>;

/** The guest's answer for the chosen event, as a status. */
function answerStatus(reply: GuestReply | undefined) {
  const answer = answerOf(reply);
  return { tone: ANSWER_TONES[answer], label: ANSWER_LABELS[answer] };
}

/** Age group and tags, as small chips. */
function AgeTags({ guest }: { guest: GuestRecord }) {
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-1.5">
      {guest.ageGroup && (
        <span className="text-body-sm text-ink-muted">
          {guest.ageGroup === "adult" ? "Adult" : "Child"}
        </span>
      )}
      {guest.tags.map((t) => (
        <span
          key={t}
          className="max-w-full rounded-full bg-status-neutral-bg px-2 py-0.5 text-body-sm wrap-anywhere text-status-neutral-fg"
        >
          {t}
        </span>
      ))}
    </span>
  );
}

/** Answer, meal and seat for the chosen event, for the table and grid views. */
function replyValues(reply: GuestReply | undefined, replies: GuestReplies) {
  const answer = answerOf(reply);
  // Not attending: no meal or seat to show (the table prints its dash for an empty cell).
  const attending = reply?.answer === "yes";
  const meal = !attending ? null : !replies.asksMeal ? "Not asked" : undefined;
  const seat = reply?.seat ? describeSeat(reply.seat) : null;
  return {
    answer: (
      <>
        {ANSWER_LABELS[answer]}
        {reply?.isPlusOne && " (plus-one)"}
        {reply?.replyClosed && <span className="block text-ink-muted">Reply date passed</span>}
      </>
    ),
    meal:
      meal !== undefined ? (
        meal
      ) : needsMeal(reply) ? (
        <Flag>Not chosen</Flag>
      ) : (
        (reply?.meal ?? null)
      ),
    seat: needsSeat(reply) ? <Flag>{seat ? `Not confirmed (${seat})` : "Not seated"}</Flag> : seat,
  };
}

const hasNote = (n: { dietary: string | null; accessibility: string | null } | undefined) =>
  Boolean(n && (n.dietary || n.accessibility));

function NoteCell({
  note,
}: {
  note: { dietary: string | null; accessibility: string | null } | undefined;
}) {
  if (!hasNote(note)) return <span className="text-ink-muted">—</span>;
  return (
    <ul className="space-y-0.5">
      {note?.dietary && (
        <li className="wrap-anywhere whitespace-pre-line">
          <span className="font-semibold">Diet:</span> {plainNote(note.dietary)}
        </li>
      )}
      {note?.accessibility && (
        <li className="wrap-anywhere whitespace-pre-line">
          <span className="font-semibold">Access:</span> {plainNote(note.accessibility)}
        </li>
      )}
    </ul>
  );
}

/**
 * Every event this guest is on, in the order the events are listed: the reply where they have a
 * link, "No link yet" where they are only on the event's guest list (ADR-075).
 */
function EventAnswers({
  statuses,
  names,
  order,
}: {
  statuses: readonly GuestEventStatus[];
  names: ReadonlyMap<string, string>;
  order: ReadonlyMap<string, number>;
}) {
  if (statuses.length === 0) {
    return <span className="text-ink-muted">Not invited to any event</span>;
  }
  const sorted = [...statuses].sort(
    (a, b) => (order.get(a.eventId) ?? 0) - (order.get(b.eventId) ?? 0),
  );
  return (
    <ul className="flex flex-wrap gap-x-3 gap-y-0.5">
      {sorted.map((a) => (
        <li key={a.eventId} className="wrap-anywhere">
          <span className="font-semibold">{names.get(a.eventId) ?? "An event"}:</span>{" "}
          {EVENT_STATUS_LABELS[a.status]}
          {a.isPlusOne && " (plus-one)"}
        </li>
      ))}
    </ul>
  );
}
