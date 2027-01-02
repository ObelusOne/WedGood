import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { Badge } from "@/components/ui/badge";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Button } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";
import { CollectionEmpty } from "@/components/ui/collection-empty";
import { FocusModeButton } from "@/components/shell/focus-mode";
import { resolveTab, SectionTabs, type SectionTab } from "@/components/ui/section-tabs";
import { SelectField } from "@/components/ui/select-field";
import { ProgressBar } from "@/components/ui/progress-bar";
import { TrayButton } from "@/components/ui/tray";
import { overlapNotes, placeTables, type FloorTable } from "@/domain/seating/floor";
import { buildSeatingPlan, snapshotState } from "@/domain/seating/plan";
import { liveMealNote, seatingCountsLine } from "@/domain/seating/overview";
import { SeatBar } from "@/features/seating/seat-bar";
import { seatShares, seatingProgress } from "@/domain/seating/progress";
import { seatCards, tableCard } from "@/domain/seating/cards";
import { suggestSeating } from "@/domain/seating/suggest";
import { buildGuestViews } from "@/domain/seating/views";
import {
  AddElementForm,
  AddTableForm,
  FinalizeForm,
  SeatForm,
  StartPlanForm,
  SeatGroupForm,
  UnseatForm,
} from "@/features/seating/seating-forms";
import { FloorPlan, type FloorTableNode } from "@/features/seating/floor-plan";
import {
  ElementPanel,
  GuestFlags,
  GuestPanel,
  SuggestionPanel,
  TablePanel,
} from "@/features/seating/seating-panels";
import { hasCapability, requireWorkspace } from "@/server/auth/workspace-guard";
import { effectiveCapacity } from "@/domain/events/location";
import { loadEventLocations } from "@/server/events/location";
import { loadDriftRows } from "@/server/events/guarantee";
import { DriftNote } from "@/features/events/drift-note";
import { SeatingTotals } from "@/features/events/seating-totals";
import { loadEventDemand } from "@/server/events/demand";
import { loadSeating, loadSeatingVersions } from "@/server/seating/queries";

export const metadata: Metadata = { title: "Seating plan" };

const link = "font-semibold text-action-emphasis underline underline-offset-4";
const when = (iso: string) =>
  new Date(iso).toLocaleString("en-US", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "UTC",
  }) + " UTC";

export default async function SeatingPage({
  params,
  searchParams,
}: {
  params: Promise<{ w: string; eventId: string }>;
  searchParams: Promise<{ view?: string | string[]; tab?: string | string[] }>;
}) {
  const { w, eventId } = await params;
  const { view: viewParam, tab: tabParam } = await searchParams;
  // The floor plan is the default; the list is the same tables as cards, for small screens and screen readers.
  const showList = viewParam === "list";
  const access = await requireWorkspace(w);
  const wid = access.wedding.id;
  const base = `/app/${wid}`;
  const eventPath = `${base}/plan/events/${eventId}`;
  const seatingPath = `${eventPath}/seating`;
  if (!z.uuid().safeParse(eventId).success) notFound();

  if (!hasCapability(access, "seating.manage")) {
    // Totals only, under the same sharing rule as every other reply count.
    const counts =
      (
        await loadEventDemand(wid, {
          canManageGuests: hasCapability(access, "guests.manage"),
          shareGuestTotals: access.wedding.shareGuestTotals,
        })
      ).byEvent.get(eventId) ?? null;
    return (
      <section aria-labelledby="seating-heading" className="max-w-3xl space-y-3">
        <h2 id="seating-heading" className="text-title">
          Seating
        </h2>
        {counts && <SeatingTotals counts={counts} />}
        <p className="text-body-md text-ink-muted">
          Seating shows guest names and answers, so it is limited to the workspace owner and
          partner.
        </p>
      </section>
    );
  }

  const data = await loadSeating(wid, eventId);
  if (!data) notFound();
  const { event, layout } = data;
  if (!layout) {
    const counts =
      (
        await loadEventDemand(wid, {
          canManageGuests: hasCapability(access, "guests.manage"),
          shareGuestTotals: access.wedding.shareGuestTotals,
        })
      ).byEvent.get(eventId) ?? null;
    return (
      // RF-05C: one way forward, starting the chart. Only someone who can seat guests reaches here.
      <div className="max-w-3xl space-y-4">
        {counts && <SeatingTotals counts={counts} />}
        <CollectionEmpty
          kind="none"
          headingLevel={2}
          title={`No seating chart for ${event.name} yet`}
          testId="seating-empty"
          help="Start one to add tables and seat attending guests."
          action={<StartPlanForm workspaceId={wid} eventId={eventId} />}
        />
      </div>
    );
  }
  const versions = await loadSeatingVersions(wid, eventId);
  // The caterer count locked for this event, against today's replies. Seating is manager-only, so the
  // reply counts are always readable here.
  const drift = (
    await loadDriftRows(wid, {
      canManageGuests: true,
      shareGuestTotals: access.wedding.shareGuestTotals,
    })
  ).find((r) => r.eventId === eventId);
  // The room the event is held in. The event's own capacity wins over the space and the venue.
  const place = (await loadEventLocations(wid)).get(eventId) ?? null;
  const roomCapacity = effectiveCapacity({
    eventCapacity: event.capacity,
    eventKind: data.event.kind,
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
  const roomName =
    roomCapacity === null
      ? null
      : roomCapacity.source === "event"
        ? event.name
        : roomCapacity.source === "space"
          ? (place?.space?.name ?? null)
          : (place?.venue.name ?? null);

  // RD-05F: the queue and the tables are one working view, so a guest is seated without switching.
  // The old `?tab=tables`,
  // `?tab=queue` and `?tab=options` links open it (an unknown tab falls back to the first).
  const tabs: SectionTab[] = [
    { id: "seat", label: "Seat guests" },
    { id: "meals", label: "Meals" },
    { id: "final", label: "Final plan" },
  ];
  const tab = resolveTab(tabParam, tabs);
  const tabHref = (id: string) =>
    `${seatingPath}?${new URLSearchParams({ ...(showList && { view: "list" }), tab: id })}`;

  const plan = buildSeatingPlan({
    guests: data.guests,
    members: data.members,
    tables: data.tables,
    assignments: data.assignments,
    meals: data.meals,
    info: data.info,
  });
  const views = buildGuestViews({
    plan,
    guests: data.guests,
    members: data.members,
    info: data.info,
    meals: data.meals,
  });
  const state = snapshotState(layout);
  const progress = seatingProgress({
    state,
    totals: plan.totals,
    tableCount: plan.tables.length,
  });

  // The chart's state stays in view on every section: a finalized copy that has gone out of date
  // is a decision waiting, not a detail of the Final plan section.
  const header = (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
        {/* On a phone the Section chooser already says Seating, so the heading is for screen readers. */}
        <h2 id="seating-heading" className="sr-only text-title md:not-sr-only">
          Seating plan
        </h2>
        <span data-testid="seating-status">
          <Badge tone={progress.tone}>{progress.label}</Badge>
        </span>
        <span className="hidden text-body-sm text-ink-muted md:inline">{progress.summary}</span>
        {state === "stale" && tab !== "final" && (
          // The badge says it is out of date; Final plan explains what changed since.
          <Link
            href={tabHref("final")}
            className={`${link} inline-flex min-h-11 items-center text-body-sm`}
            data-testid="seating-stale"
          >
            Review the final plan
          </Link>
        )}
      </div>
      <div className="flex items-center gap-x-4">
        {/* On phones it moves to the end of the page, so the queue comes sooner. */}
        <Link
          href={`${base}/seating`}
          className={`${link} hidden min-h-11 items-center md:inline-flex`}
        >
          All seating charts
        </Link>
        {/* Phones keep the queue-first page and the bottom bar (RF-06C). */}
        <span className="hidden md:inline-flex">
          <FocusModeButton />
        </span>
      </div>
    </div>
  );
  const choices = plan.tables.map((t) => ({ id: t.id, label: t.label, open: t.open }));
  const shortBy = plan.totals.unassignedAccepted - plan.totals.openSeats;
  const tableVersion = new Map(data.tables.map((t) => [t.id, t.version]));
  const floorTables: FloorTable[] = data.tables.map((t) => ({
    id: t.id,
    label: t.label,
    capacity: t.capacity,
    shape: t.shape ?? "round",
    x: t.x,
    y: t.y,
  }));
  const placed = placeTables(floorTables, data.elements);
  const placedById = new Map(placed.map((p) => [p.id, p]));
  const overlapWarnings = overlapNotes(placed, data.elements);
  const t = plan.totals;
  const seats = seatShares(t, plan.tables.length);
  const suggestion = suggestSeating({ plan, info: data.info });
  // Anyone invited can be seated (ADR-070): attending guests first, then those who haven't answered.
  // Guests who declined are listed apart, folded, so they are seated only on purpose.
  const toSeat = [...plan.queue, ...plan.waitingQueue];
  const guestPanel = (id: string) => {
    const view = views.get(id);
    return view ? (
      <GuestPanel workspaceId={wid} layoutId={layout.id} base={base} view={view} tables={choices} />
    ) : null;
  };
  const tablePanel = (table: (typeof plan.tables)[number]) => {
    const spot = placedById.get(table.id);
    return (
      <TablePanel
        workspaceId={wid}
        layoutId={layout.id}
        table={table}
        version={tableVersion.get(table.id) ?? 0}
        views={views}
        candidates={[
          ...toSeat.map((g) => ({ id: g.id, name: g.name })),
          ...plan.declinedQueue.map((g) => ({ id: g.id, name: `${g.name} (declined)` })),
        ]}
        position={{ x: spot?.x ?? 0, y: spot?.y ?? 0 }}
        guestHrefBase={`${base}/guests`}
      />
    );
  };
  const floorNodes: FloorTableNode[] = plan.tables.flatMap((table) => {
    const spot = placedById.get(table.id);
    return spot
      ? [
          {
            id: table.id,
            label: table.label,
            capacity: table.capacity,
            shape: table.shape,
            x: spot.x,
            y: spot.y,
            size: spot.size,
            used: table.used,
            waiting: table.stats.waiting,
            declined: table.stats.declined,
            captain: table.seats.find((x) => x.captain)?.guest.name ?? null,
          },
        ]
      : [];
  });
  const guestLink = (id: string, name: string) => (
    <TrayButton
      label={name}
      title={name}
      triggerStyle="plain"
      ariaLabel={`${name} details`}
      className="font-semibold"
    >
      {guestPanel(id)}
    </TrayButton>
  );

  const warnings = [
    ...(roomCapacity !== null && t.capacity > roomCapacity.value
      ? [
          <p key="room" role="status" className="text-body-md text-danger">
            Your tables have {t.capacity} seats, which is more than the {roomCapacity.value}{" "}
            {roomCapacity.source === "event" ? "this event is set up for" : `${roomName} holds`}.
          </p>,
        ]
      : []),
    ...(shortBy > 0
      ? [
          <p key="short" role="status" className="text-body-md text-danger">
            You need {shortBy} more {shortBy === 1 ? "seat" : "seats"} for everyone who is
            attending. Add a table or make one larger.
          </p>,
        ]
      : []),
    ...plan.issues.map((issue) => (
      <p key={issue} role="alert" className="text-body-md text-danger">
        {issue}
      </p>
    )),
  ];

  // With a plan to draw, the switch shares the zoom row inside the floor plan; otherwise it stands
  // alone under the counts.
  const floorShown = !showList && (plan.tables.length > 0 || data.elements.length > 0);
  const viewSwitch = (
    <SegmentedControl
      label="Seating view"
      segments={[
        { href: seatingPath, label: "Floor plan", active: !showList },
        { href: `${seatingPath}?view=list`, label: "List", active: showList },
      ]}
    />
  );

  const tablesSection = (
    <section aria-labelledby="tables" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="tables" className="scroll-mt-24 text-title">
          Tables ({plan.tables.length})
        </h2>
        <div className="flex flex-wrap items-center gap-2">
          <TrayButton label="Add a table" title="Add a table" variant="primary" size="sm">
            <AddTableForm workspaceId={wid} layoutId={layout.id} />
          </TrayButton>
          {!showList && (
            <TrayButton
              label="Add to the room"
              title="Add to the room"
              description="A dance floor, stage, bar or anything else that takes up space."
              variant="outline"
              size="sm"
            >
              <AddElementForm
                workspaceId={wid}
                layoutId={layout.id}
                tables={placed}
                elements={data.elements}
              />
            </TrayButton>
          )}
        </div>
      </div>
      <div className="space-y-1">
        <p className="text-body-md" data-testid="seating-counts">
          {seatingCountsLine(t)}
        </p>
        {/* Every chair as one bar (ADR-080 amendment); the sentence above says the numbers. */}
        {seats && (
          <div className="max-w-xl pt-1">
            <SeatBar parts={seats.parts} scale={seats.scale} toSeat={0} counts={false} />
          </div>
        )}
        {roomCapacity !== null && (
          <p className="text-body-sm text-ink-muted" data-testid="room-capacity">
            Tables seat {t.capacity} · {roomName}{" "}
            {roomCapacity.source === "event" ? "is set up for" : "seats"} {roomCapacity.value}
          </p>
        )}
      </div>
      {!floorShown && viewSwitch}
      {plan.tables.length === 0 && (
        // "Add a table" above is the one way forward.
        <CollectionEmpty
          kind="none"
          variant="plain"
          title="No tables yet"
          help="Add your first table, then seat your guests."
          testId="tables-empty"
        />
      )}
      {floorShown && (
        <>
          <FloorPlan
            viewSwitch={viewSwitch}
            workspaceId={wid}
            tables={floorNodes}
            elements={data.elements}
            tablePanels={Object.fromEntries(plan.tables.map((tb) => [tb.id, tablePanel(tb)]))}
            tableCards={Object.fromEntries(plan.tables.map((tb) => [tb.id, tableCard(tb)]))}
            seatCards={Object.fromEntries(plan.tables.map((tb) => [tb.id, seatCards(tb, views)]))}
            waitingForSeat={toSeat.length}
            guestHrefBase={`${base}/guests`}
            elementPanels={Object.fromEntries(
              data.elements.map((e) => [
                e.id,
                <ElementPanel key={e.id} workspaceId={wid} element={e} />,
              ]),
            )}
          />
          {overlapWarnings.length > 0 && (
            <ul role="status" className="space-y-1 text-body-md text-ink-muted">
              {overlapWarnings.map((note) => (
                <li key={note}>{note}</li>
              ))}
            </ul>
          )}
        </>
      )}
      {showList &&
        plan.tables.map((table) => {
          const captain = table.seats.find((x) => x.captain);
          const st = table.stats;
          return (
            <Card key={table.id} className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <CardTitle>{table.label}</CardTitle>
                <TrayButton
                  label="Details and edit"
                  title={table.label}
                  description={`${table.shape === "round" ? "Round" : "Rectangular"} table`}
                  triggerStyle="link"
                  ariaLabel={`Details and edit for ${table.label}`}
                >
                  {tablePanel(table)}
                </TrayButton>
              </div>
              <ProgressBar
                label="Seats"
                value={table.used}
                max={table.capacity}
                valueText={`${table.used} of ${table.capacity} seats${table.open === 0 ? " (full)" : ""}`}
              />
              {table.used > 0 && (
                <p className="text-body-md text-ink-muted">
                  {st.accepted} attending
                  {st.waiting > 0 && ` · ${st.waiting} waiting to answer`}
                  {st.declined > 0 && ` · ${st.declined} declined`}
                  {captain && ` · Captain: ${captain.guest.name}`}
                </p>
              )}
              {table.used === 0 && (
                <p className="text-body-md text-ink-muted">No one is seated here yet.</p>
              )}
              {(st.plusOnes > 0 || st.children > 0 || st.dietary > 0 || st.accessibility > 0) && (
                <p className="flex flex-wrap gap-1.5">
                  {st.plusOnes > 0 && (
                    <Badge>
                      {st.plusOnes} {st.plusOnes === 1 ? "plus-one" : "plus-ones"}
                    </Badge>
                  )}
                  {st.children > 0 && (
                    <Badge>
                      {st.children} {st.children === 1 ? "child" : "children"}
                    </Badge>
                  )}
                  {st.dietary > 0 && <Badge>{st.dietary} dietary</Badge>}
                  {st.accessibility > 0 && <Badge>{st.accessibility} access</Badge>}
                </p>
              )}
              <ul className="space-y-2">
                {table.seats.map((seat) => {
                  const view = views.get(seat.guest.id);
                  return (
                    <li
                      key={seat.guest.id}
                      className="flex flex-wrap items-center justify-between gap-2 border-t border-border-hairline pt-2 first:border-t-0 first:pt-0"
                    >
                      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                        {guestLink(seat.guest.id, seat.guest.name)}
                        {view && <GuestFlags view={view} />}
                      </div>
                      <UnseatForm workspaceId={wid} layoutId={layout.id} guest={seat.guest} />
                    </li>
                  );
                })}
              </ul>
              {table.meals.some((m) => m.confirmed + m.tentative > 0) && (
                <p className="text-body-sm text-ink-muted">
                  Meals:{" "}
                  {table.meals
                    .filter((m) => m.confirmed + m.tentative > 0)
                    .map(
                      (m) =>
                        `${m.name} ${m.confirmed}${m.tentative ? ` (+${m.tentative} tentative)` : ""}`,
                    )
                    .join(" · ")}
                </p>
              )}
            </Card>
          );
        })}
    </section>
  );

  return (
    <div className="space-y-4" data-testid="seating-canvas">
      {header}
      <SectionTabs
        label="Chart sections"
        basePath={seatingPath}
        tabs={tabs}
        active={tab}
        keep={{ view: showList ? "list" : undefined }}
      />

      {tab === "seat" && warnings.length > 0 && (
        // Conflicts stay above both columns, whichever comes first on the screen.
        <div className="space-y-1" data-testid="seating-warnings">
          {warnings}
        </div>
      )}

      {tab === "seat" && (
        // Phones: the queue and its table choice first, then the tables. Wide screens: side by side.
        <div
          className="grid gap-6 lg:grid-cols-[minmax(0,20rem)_minmax(0,1fr)] lg:items-start"
          data-testid="seat-workspace"
        >
          <section aria-labelledby="queue" className="space-y-3">
            <h2 id="queue" className="scroll-mt-24 text-title">
              Guests to seat ({toSeat.length})
            </h2>
            {plan.tables.length === 0 && toSeat.length > 0 && (
              <p className="text-body-md text-ink-muted">Add a table, then seat your guests.</p>
            )}
            {toSeat.length === 0 && (
              <p className="text-body-md text-ink-muted">
                {data.members.length === 0
                  ? "No one is invited to this event yet. Guests appear here once they are."
                  : "Everyone who is attending or hasn't answered has a seat."}
              </p>
            )}
            {plan.waitingQueue.length > 0 && (
              <p className="text-body-sm text-ink-muted">
                Guests marked Waiting haven&apos;t answered. Their seat is held and counted apart.
              </p>
            )}
            {plan.tables.length > 0 && plan.queueGroups.length > 0 && (
              <div className="space-y-3">
                <h3 className="text-label-lg font-semibold">Seat together</h3>
                <ul className="space-y-3">
                  {plan.queueGroups.map((group) => (
                    <li
                      key={group.key}
                      className="space-y-2 rounded-card border border-border-hairline p-3"
                    >
                      <p className="font-semibold">{group.label}</p>
                      <p className="text-body-md text-ink-muted">
                        {group.guests.map((g) => g.name).join(", ")}
                      </p>
                      <SeatGroupForm
                        workspaceId={wid}
                        layoutId={layout.id}
                        groupLabel={group.label}
                        guests={group.guests}
                        tables={choices}
                      />
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <ul className="divide-y divide-border-hairline border-y border-border-hairline">
              {toSeat.map((g) => {
                const view = views.get(g.id);
                return (
                  // Name and table choice share a row when they fit; a long name wraps the choice below.
                  <li key={g.id} className="flex flex-wrap items-start gap-x-3 gap-y-1 py-2">
                    <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                      {guestLink(g.id, g.name)}
                      {view && <GuestFlags view={view} />}
                    </div>
                    {plan.tables.length > 0 && (
                      <div className="min-w-0 flex-1 basis-56">
                        <SeatForm
                          workspaceId={wid}
                          layoutId={layout.id}
                          guest={g}
                          tables={choices}
                          compact
                        />
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
            {plan.tables.length > 0 && toSeat.length > 0 && (
              <div className="space-y-2">
                <TrayButton
                  label="Suggest seating"
                  title="Suggested seating"
                  description="A starting point for guests who have no seat yet."
                  variant="outline"
                  size="sm"
                >
                  <SuggestionPanel
                    workspaceId={wid}
                    layoutId={layout.id}
                    revision={layout.revision}
                    suggestion={suggestion}
                  />
                </TrayButton>
              </div>
            )}
            {plan.declinedQueue.length > 0 && (
              <details
                className="border-t border-border-hairline pt-3"
                data-testid="declined-queue"
              >
                <summary className="flex min-h-11 cursor-pointer items-center text-label-lg font-semibold">
                  Declined ({plan.declinedQueue.length})
                </summary>
                <p className="text-body-sm text-ink-muted">
                  They said they aren&apos;t coming. You can still give them a seat; it is marked
                  declined and takes a chair.
                </p>
                <ul className="divide-y divide-border-hairline">
                  {plan.declinedQueue.map((g) => {
                    const view = views.get(g.id);
                    return (
                      <li key={g.id} className="flex flex-wrap items-start gap-x-3 gap-y-1 py-2">
                        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                          {guestLink(g.id, g.name)}
                          {view && <GuestFlags view={view} />}
                        </div>
                        {plan.tables.length > 0 && (
                          <div className="min-w-0 flex-1 basis-56">
                            <SeatForm
                              workspaceId={wid}
                              layoutId={layout.id}
                              guest={g}
                              tables={choices}
                              compact
                            />
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </details>
            )}
          </section>
          {tablesSection}
        </div>
      )}

      {tab === "meals" && (
        <section aria-labelledby="meals" className="space-y-3">
          <h2 id="meals" className="scroll-mt-24 text-title">
            Meal report
          </h2>
          <Card className="space-y-3">
            <div className="space-y-1" data-testid="live-meal-note">
              <p className="text-body-md">{liveMealNote(drift?.locked ?? null)}</p>
              {drift && (
                <DriftNote
                  locked={drift.locked}
                  yes={drift.yes}
                  waiting={drift.waiting}
                  href={`${eventPath}/meals#caterer-heading`}
                  testId="seating-drift-note"
                />
              )}
              <p>
                <Link
                  href={`${eventPath}/meals#caterer-heading`}
                  className={`${link} inline-flex min-h-11 items-center`}
                >
                  {drift ? "Caterer count" : "Lock a caterer count"}
                </Link>
              </p>
            </div>
            {t.accepted === 0 ? (
              <p className="text-body-md text-ink-muted">Meal totals appear when guests accept.</p>
            ) : (
              <>
                <p className="text-body-sm text-ink-muted">
                  Everyone who is attending, counted once. Declined guests are never included.
                </p>
                <table className="w-full text-left text-body-md">
                  <caption className="sr-only">Meal choices of guests who are attending</caption>
                  <thead>
                    <tr className="border-b border-border-hairline">
                      <th scope="col" className="py-2 pr-4 font-semibold">
                        Meal
                      </th>
                      <th scope="col" className="py-2 text-right font-semibold">
                        Guests
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {plan.meals.map((m) => (
                      <tr
                        key={m.mealOptionId ?? "none"}
                        className="border-b border-border-hairline"
                      >
                        <th scope="row" className="py-2 pr-4 font-normal">
                          {m.name}
                        </th>
                        <td className="py-2 text-right">{m.confirmed}</td>
                      </tr>
                    ))}
                    <tr>
                      <th scope="row" className="py-2 pr-4">
                        Total attending
                      </th>
                      <td className="py-2 text-right font-semibold">{t.accepted}</td>
                    </tr>
                  </tbody>
                </table>
                {t.acceptedWithoutMeal > 0 && (
                  <p role="status" className="text-body-md text-danger">
                    {t.acceptedWithoutMeal}{" "}
                    {t.acceptedWithoutMeal === 1 ? "guest hasn't" : "guests haven't"} chosen a meal
                    yet.
                  </p>
                )}
              </>
            )}
            <p className="flex flex-wrap gap-x-6 gap-y-1 text-body-md">
              <a
                href={`${seatingPath}/export?view=seating`}
                className={`${link} inline-flex min-h-11 items-center`}
              >
                Download seating as CSV
              </a>
              <a
                href={`${seatingPath}/export?view=meals`}
                className={`${link} inline-flex min-h-11 items-center`}
              >
                Download meal totals as CSV
              </a>
            </p>
            <p className="text-body-sm text-ink-muted">
              Downloads include names, tables and meals only. Dietary and access notes stay private
              for now.
            </p>
            <form
              method="get"
              action={`${seatingPath}/export/pdf`}
              aria-labelledby="print-heading"
              className="space-y-3 border-t border-border pt-4"
            >
              <h3 id="print-heading" className="scroll-mt-24 text-title">
                Print
              </h3>
              <p className="text-body-sm text-ink-muted">
                A table list for you, the venue or the caterer, or escort cards to cut out. Both
                show the plan as it is now and do not update. Cards are printed for confirmed guests
                only.
              </p>
              <div className="grid gap-4 sm:grid-cols-2">
                <SelectField label="Document" name="doc" defaultValue="table-list">
                  <option value="table-list">Table list</option>
                  <option value="cards">Escort cards (10 per sheet)</option>
                </SelectField>
                <SelectField label="Paper" name="paper" defaultValue="a4">
                  <option value="a4">A4</option>
                  <option value="letter">US Letter</option>
                </SelectField>
              </div>
              <label className="flex min-h-11 items-start gap-3 py-2 text-body-md">
                <input type="checkbox" name="meals" value="1" className="mt-1 size-5 shrink-0" />
                <span>Include meal choices</span>
              </label>
              <Button type="submit" variant="primary">
                Download PDF
              </Button>
            </form>
          </Card>
        </section>
      )}

      {tab === "final" && (
        <>
          <section aria-labelledby="final" className="space-y-3">
            <h2 id="final" className="scroll-mt-24 text-title">
              Final plan
            </h2>
            <Card className="space-y-3">
              {state === "none" && (
                <p className="text-body-md text-ink-muted">
                  Not finalized. Finalizing freezes a copy of this plan, with guest names and meals,
                  to share later. You can keep editing; the copy won&apos;t change.
                </p>
              )}
              {state === "current" && layout.finalizedAt && (
                <p className="text-body-md">
                  Finalized {when(layout.finalizedAt)}. The plan hasn&apos;t changed since.
                </p>
              )}
              {state === "stale" && layout.finalizedAt && (
                <div role="status" className="space-y-1">
                  <p className="text-body-md">
                    Finalized {when(layout.finalizedAt)}, but seating, an answer or a meal has
                    changed since.
                  </p>
                  {layout.frozen && (
                    <p className="text-body-sm text-ink-muted">
                      The frozen copy had {layout.frozen.accepted} attending and{" "}
                      {layout.frozen.confirmedSeated} seated.
                    </p>
                  )}
                </div>
              )}
              {state !== "current" && (
                <FinalizeForm
                  workspaceId={wid}
                  layoutId={layout.id}
                  revision={layout.revision}
                  label={state === "stale" ? "Finalize again" : "Finalize this plan"}
                />
              )}
            </Card>
          </section>

          {versions.length > 0 && (
            <section aria-labelledby="versions" className="space-y-3">
              <h2 id="versions" className="scroll-mt-24 text-title">
                Finalized versions ({versions.length})
              </h2>
              <p className="text-body-sm text-ink-muted">
                Each time you finalize, a copy is kept as it was. Older copies are never changed.
              </p>
              <ul className="space-y-2">
                {versions.map((v, i) => (
                  <li key={v.id}>
                    <Card className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
                      <div className="min-w-0 space-y-1">
                        <p className="text-body-md font-semibold">{when(v.finalizedAt)}</p>
                        <p className="text-body-sm text-ink-muted">
                          {v.accepted} attending, {v.confirmedSeated} seated
                          {v.tentativeSeated > 0
                            ? `, ${v.tentativeSeated} held for guests yet to answer`
                            : ""}
                          {v.declinedSeated > 0
                            ? `, ${v.declinedSeated} declined still seated`
                            : ""}
                        </p>
                      </div>
                      <div className="flex items-center gap-3">
                        {i === 0 && <Badge tone="neutral">Latest</Badge>}
                        <Link
                          href={`${seatingPath}/versions/${v.id}`}
                          className={`${link} inline-flex min-h-11 items-center`}
                        >
                          View
                        </Link>
                      </div>
                    </Card>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}

      <p className="md:hidden">
        <Link href={`${base}/seating`} className={`${link} inline-flex min-h-11 items-center`}>
          All seating charts
        </Link>
      </p>
    </div>
  );
}
