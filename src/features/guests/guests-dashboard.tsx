import { Armchair, CalendarClock, ChevronRight, CircleAlert, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { ButtonLink } from "@/components/ui/button";
import { CollectionEmpty } from "@/components/ui/collection-empty";
import type { DashboardRow } from "@/domain/guests/dashboard";
import { withBack } from "@/domain/tasks/return-path";
import { listFitSentence } from "@/domain/venues/headcount";
import { ZonedDate } from "@/features/events/zoned-date";
import { cn } from "@/lib/cn";
import type { GuestsDashboard as Dashboard } from "@/server/guests/dashboard-read";
import {
  REPLY_PARTS,
  type ReplyPart,
  type ReplySplit,
  type ReplyTrend,
} from "@/domain/guests/dashboard-charts";
import { BarList, GlanceCard, ReplyBar, ReplySwatch, type Tile } from "./dashboard-charts";
import { ReplyTrendChart } from "./reply-trend-chart";
import { TierSummary } from "./tier-summary";

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

type Figure = {
  key: string;
  label: string;
  value: React.ReactNode;
  path: string | null;
  /** The reply bar part this figure counts: its swatch is the bar's key. */
  part?: ReplyPart;
};

/**
 * One figure: a link to the people it counts when this member may open that page. A list item,
 * not a definition list, so the figure can be one link read as "On the list, 4".
 */
function FigureCell({ base, figure }: { base: string; figure: Figure }) {
  const body = (
    <>
      <span className="flex items-center gap-1.5 text-body-sm text-ink-muted">
        {figure.part && <ReplySwatch part={figure.part} />}
        {figure.label}
      </span>
      <span className="sr-only">: </span>
      {/* A linked number is underlined, so it reads as something that opens those guests. */}
      <span
        className={cn(
          "text-title text-ink tabular-nums",
          figure.part && "pl-[1.125rem]",
          figure.path &&
            "underline decoration-border-control decoration-1 underline-offset-4 group-hover:decoration-action-emphasis",
        )}
      >
        {figure.value}
      </span>
    </>
  );
  return (
    <li className="min-w-0">
      {figure.path ? (
        <Link
          href={`${base}/${figure.path}`}
          className="group flex min-h-11 flex-col rounded-control px-2 py-1 hover:bg-surface-sunken"
          data-testid={`figure-${figure.key}`}
        >
          {body}
        </Link>
      ) : (
        <p className="flex min-h-11 flex-col px-2 py-1" data-testid={`figure-${figure.key}`}>
          {body}
        </p>
      )}
    </li>
  );
}

/** A small figure for the line above the bar: who is on the list, has a link, was reminded. */
function MetaFigure({ base, figure }: { base: string; figure: Figure }) {
  const body = (
    <>
      <span className="text-ink-muted">{figure.label}</span>
      <span className="sr-only">: </span>
      <span
        className={cn(
          "font-semibold text-ink tabular-nums",
          figure.path &&
            "underline decoration-border-control decoration-1 underline-offset-4 group-hover:decoration-action-emphasis",
        )}
      >
        {figure.value}
      </span>
    </>
  );
  return (
    <li className="min-w-0">
      {figure.path ? (
        <Link
          href={`${base}/${figure.path}`}
          className="group inline-flex min-h-11 items-center gap-1 rounded-control px-2 text-body-sm hover:bg-surface-sunken"
          data-testid={`figure-${figure.key}`}
        >
          {body}
        </Link>
      ) : (
        <p
          className="inline-flex min-h-11 items-center gap-1 px-2 text-body-sm"
          data-testid={`figure-${figure.key}`}
        >
          {body}
        </p>
      )}
    </li>
  );
}

function figuresFor(
  row: DashboardRow,
  canManage: boolean,
  split: ReplySplit | undefined,
): { meta: Figure[]; replies: Figure[] } {
  const noLink = split?.parts.find((p) => p.key === "noLink");
  const id = row.eventId;
  const link = (path: string) => (canManage ? path : null);
  // An event's guest list opened from here keeps the Dashboard marked and returns to it (ADR-080).
  const c = row.counts;
  const meta: Figure[] = [
    ...(row.onList !== null
      ? [{ key: "on-list", label: "On the list", value: row.onList, path: `guests?on=${id}` }]
      : []),
    ...(c
      ? [
          {
            key: "with-link",
            label: "Have a link",
            value: c.withLink,
            path: link(withBack(`plan/events/${id}/guests`, "dashboard")),
          },
        ]
      : []),
    ...(row.reminded !== null
      ? [
          {
            key: "reminded",
            label: "Sent a reminder",
            value: row.reminded,
            path: `guests/invitations?tab=event-${id}#emails`,
          },
        ]
      : []),
  ];
  const replies: Figure[] = [
    ...(c
      ? [
          {
            key: "attending",
            part: "attending" as const,
            label: "Attending",
            value: c.attending,
            path: link(`guests?event=${id}&reply=yes`),
          },
          {
            key: "declined",
            part: "declined" as const,
            label: "Declined",
            value: c.declined,
            path: link(`guests?event=${id}&reply=no`),
          },
          {
            key: "waiting",
            part: "waiting" as const,
            label: "Waiting",
            value: c.waiting,
            path: link(`guests?event=${id}&reply=waiting`),
          },
          ...(c.notSent > 0
            ? [
                {
                  key: "not-sent",
                  part: "notSent" as const,
                  label: "Not sent yet",
                  value: c.notSent,
                  path: link(`guests?event=${id}&reply=not_sent`),
                },
              ]
            : []),
        ]
      : []),
    // The reply bar's last part, so every part of it is printed here too (ADR-077).
    ...(noLink
      ? [
          {
            key: "no-link",
            part: "noLink" as const,
            label: "No link yet",
            value: noLink.count,
            path: link(withBack(`plan/events/${id}/guests`, "dashboard")),
          },
        ]
      : []),
  ];
  // Figures in the bar's order (attending, waiting, not sent, declined, no link), so the key reads
  // left to right like the marks.
  const order = (f: Figure) => (f.part ? REPLY_PARTS.indexOf(f.part) : 0);
  return { meta, replies: replies.toSorted((a, b) => order(a) - order(b)) };
}

function EventCard({
  base,
  row,
  canManage,
  split,
  trend,
}: {
  base: string;
  row: DashboardRow;
  canManage: boolean;
  split: ReplySplit | undefined;
  trend: ReplyTrend | undefined;
}) {
  const { meta, replies } = figuresFor(row, canManage, split);
  return (
    <li
      className="flex min-w-0 flex-col gap-3 rounded-card border border-border-hairline bg-surface p-4 shadow-ambient-sm sm:p-5"
      data-testid="dashboard-event"
    >
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <h3 className="text-title wrap-anywhere">{row.name}</h3>
        {row.nextReplyBy && (
          <p className="inline-flex items-center gap-1.5 rounded-full bg-surface-sunken px-3 py-1 text-body-sm text-ink-muted">
            <CalendarClock aria-hidden="true" className="size-4 shrink-0" />
            {row.severalReplyDates ? "Next reply date " : "Reply by "}
            <ZonedDate iso={row.nextReplyBy} timeZone={row.timeZone} month="short" />
          </p>
        )}
      </div>
      {meta.length > 0 && (
        <ul aria-label={`${row.name} guest list`} className="-mx-2 -mt-2 flex flex-wrap gap-x-1">
          {meta.map((f) => (
            <MetaFigure key={f.key} base={base} figure={f} />
          ))}
        </ul>
      )}
      {split && <ReplyBar split={split} eventName={row.name} />}
      {replies.length > 0 && (
        <ul
          aria-label={`${row.name} replies`}
          className="-mx-2 grid grid-cols-2 gap-1 sm:grid-cols-[repeat(auto-fit,minmax(6rem,1fr))]"
        >
          {replies.map((f) => (
            <FigureCell key={f.key} base={base} figure={f} />
          ))}
        </ul>
      )}
      {row.room && (
        <p
          className={cn(
            "flex items-start gap-1.5 text-body-sm",
            row.room.state === "short" ? "text-danger" : "text-ink-muted",
          )}
          data-testid="dashboard-room"
        >
          {row.room.state === "short" ? (
            <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          ) : (
            <Armchair aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          )}
          <span>
            <span>Room against the list: </span>
            <span className={cn(row.room.state === "short" ? "font-semibold" : "text-ink")}>
              {listFitSentence(row.room)}
            </span>
          </span>
        </p>
      )}
      {trend && (
        <div className="border-t border-border-hairline pt-3">
          <ReplyTrendChart trend={trend} eventName={row.name} />
        </div>
      )}
    </li>
  );
}

const sectionHeading = "text-title";
const panel =
  "min-w-0 space-y-4 rounded-card border border-border-hairline bg-surface p-4 shadow-ambient-sm sm:p-5";

/**
 * The Guests dashboard (ADR-076, GC-3): what needs attention, where each event's guests stand, and
 * the whole list by priority. Read-only: every figure opens the page that lists those people, for
 * members who may open it; everyone else sees counts only.
 */
export function GuestsDashboard({
  base,
  data,
  tiers,
}: {
  base: string;
  data: Dashboard;
  /** Props for the whole list's headcount by priority (guest managers only). */
  tiers: Omit<React.ComponentProps<typeof TierSummary>, "placement" | "levels"> | null;
}) {
  if (data.events === 0) {
    return (
      <CollectionEmpty
        kind="none"
        title="No events yet"
        testId="dashboard-empty"
        help="Add the ceremony, reception and anything else you're hosting, then put guests on each one."
        action={
          data.canManageGuests ? (
            <ButtonLink href={`${base}/plan/events?several=1`} variant="outline">
              Add your events
            </ButtonLink>
          ) : undefined
        }
      />
    );
  }
  const noGuests = data.guests !== null && data.guests.active === 0;
  const { charts } = data;
  const t = charts.totals;
  const tiles: Tile[] = t
    ? [
        { key: "on-list", label: "On the list", value: t.onList, path: "guests" },
        { key: "adults", label: "Adults", value: t.adults, path: "guests?age=adult" },
        { key: "children", label: "Children", value: t.children, path: "guests?age=child" },
        { key: "households", label: "Households", value: t.households, path: null },
        {
          key: "wedding-party",
          label: "Wedding party",
          value: t.weddingParty,
          path: "guests?party=yes",
        },
        // Counts only: never the notes themselves, and only for those who may read them.
        ...(charts.needs
          ? [
              {
                key: "dietary",
                label: "Dietary needs noted",
                value: charts.needs.dietary,
                path: null,
              },
              {
                key: "access",
                label: "Access needs noted",
                value: charts.needs.access,
                path: null,
              },
            ]
          : []),
      ]
    : [];
  const mealEvents = data.rows.filter((r) => charts.meals.has(r.eventId));
  // A chart of zeros says nothing: until someone has a priority, a prompt replaces the bars and
  // the headcount by level (which would only repeat "Not set").
  const prioritiesSet = charts.priority?.some((b) => b.key !== "none" && b.count > 0) ?? false;
  const showList = data.guests !== null;
  const pairLower = mealEvents.length > 0 && showList;
  return (
    <div className="space-y-8" data-testid="guests-dashboard">
      {data.attention.length > 0 && (
        <section aria-labelledby="attention-heading" className="space-y-2">
          <h2 id="attention-heading" className={cn(sectionHeading, "flex items-center gap-2")}>
            Needs attention
            <span className="rounded-full bg-danger-bg px-2 font-sans text-label-md font-semibold text-on-danger-bg tabular-nums">
              {data.attention.length}
            </span>
          </h2>
          <ul className="divide-y divide-border-hairline overflow-hidden rounded-card border border-border-hairline bg-surface shadow-ambient-sm">
            {data.attention.map((item) => (
              <li key={item.key} data-testid="dashboard-attention">
                {item.path ? (
                  <Link
                    href={`${base}/${item.path}`}
                    className="flex min-h-12 items-center gap-3 px-4 py-2 font-semibold text-ink transition-colors hover:bg-surface-sunken"
                  >
                    <CircleAlert aria-hidden="true" className="size-5 shrink-0 text-danger" />
                    <span className="min-w-0 flex-1 wrap-anywhere">{item.text}</span>
                    <ChevronRight aria-hidden="true" className="size-5 shrink-0 text-ink-muted" />
                  </Link>
                ) : (
                  <p className="flex min-h-12 items-center gap-3 px-4 py-2">
                    <CircleAlert aria-hidden="true" className="size-5 shrink-0 text-danger" />
                    <span className="min-w-0 flex-1 wrap-anywhere">{item.text}</span>
                  </p>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      {tiles.length > 0 && !noGuests && (
        <section aria-labelledby="glance-heading" className="space-y-2">
          <h2 id="glance-heading" className={sectionHeading}>
            At a glance
          </h2>
          <GlanceCard base={base} label="Guest totals" tiles={tiles} />
        </section>
      )}

      <section aria-labelledby="events-heading" className="space-y-2">
        <h2 id="events-heading" className={sectionHeading}>
          Your events
        </h2>
        {!data.totalsVisible && (
          <p className="text-body-md text-ink-muted">
            Guest numbers are private until the couple shares totals with everyone helping.
          </p>
        )}
        <ul
          className={cn(
            "grid items-start gap-3 sm:gap-4",
            data.rows.length > 1 && "xl:grid-cols-2",
          )}
        >
          {data.rows.map((row) => (
            <EventCard
              key={row.eventId}
              base={base}
              row={row}
              canManage={data.canManageGuests}
              split={charts.replies.get(row.eventId)}
              trend={charts.trends.get(row.eventId)}
            />
          ))}
        </ul>
      </section>

      {(mealEvents.length > 0 || showList) && (
        <div className={cn("grid items-start gap-8 lg:gap-4", pairLower && "lg:grid-cols-2")}>
          {mealEvents.length > 0 && (
            <section
              aria-labelledby="meals-heading"
              className="space-y-2"
              data-testid="dashboard-meals"
            >
              <div className="flex min-h-11 items-center">
                <h2 id="meals-heading" className={sectionHeading}>
                  Meals
                </h2>
              </div>
              <div className={panel}>
                {mealEvents.map((row) => (
                  <div key={row.eventId} className="space-y-1">
                    <h3 className="text-body-md font-semibold text-ink">{row.name}</h3>
                    <BarList
                      base={base}
                      label={`Meal choices for ${row.name}`}
                      bars={charts.meals.get(row.eventId) ?? []}
                    />
                  </div>
                ))}
              </div>
            </section>
          )}

          {data.guests && (
            <section aria-labelledby="list-heading" className="space-y-2">
              <div className="flex min-h-11 flex-wrap items-center justify-between gap-x-4">
                <h2 id="list-heading" className={sectionHeading}>
                  Your guest list
                </h2>
                {!noGuests && (
                  <Link
                    href={`${base}/guests`}
                    className="inline-flex min-h-11 items-center font-semibold text-action-emphasis underline underline-offset-4"
                  >
                    {plural(data.guests.active, "guest", "guests")}
                  </Link>
                )}
              </div>
              {noGuests ? (
                <CollectionEmpty
                  kind="none"
                  title="No guests yet"
                  testId="dashboard-no-guests"
                  help="Add people one at a time, or bring in a whole list at once."
                  action={
                    <ButtonLink href={`${base}/guests`} variant="outline">
                      Start your guest list
                    </ButtonLink>
                  }
                />
              ) : (
                <div className={panel}>
                  {charts.sides && charts.sides.length > 0 && (
                    <div className="space-y-1">
                      <h3 className="text-body-md font-semibold text-ink">By side</h3>
                      <BarList
                        base={base}
                        label="Guests by side"
                        bars={charts.sides}
                        testId="dashboard-sides"
                      />
                    </div>
                  )}
                  {charts.priority && (
                    <div className="space-y-1">
                      <h3 className="text-body-md font-semibold text-ink">By priority</h3>
                      {prioritiesSet ? (
                        <BarList
                          base={base}
                          label="Guests by priority"
                          bars={charts.priority}
                          testId="dashboard-priority"
                        />
                      ) : (
                        <div data-testid="dashboard-no-priority">
                          <p className="text-body-sm text-ink-muted">
                            No priorities set yet. Mark who you must invite and who comes if
                            there&rsquo;s room, and this shows your headcount at each level.
                          </p>
                          <Link
                            href={`${base}/guests`}
                            className="inline-flex min-h-11 items-center text-body-sm font-semibold text-action-emphasis underline underline-offset-4"
                          >
                            Set priorities
                          </Link>
                        </div>
                      )}
                    </div>
                  )}
                  {tiers && prioritiesSet && (
                    <TierSummary placement="alone" levels={data.guests.levels} {...tiers} />
                  )}
                </div>
              )}
            </section>
          )}
        </div>
      )}
    </div>
  );
}
