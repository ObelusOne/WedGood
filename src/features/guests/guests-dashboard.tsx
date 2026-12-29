import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { ButtonLink } from "@/components/ui/button";
import { CollectionEmpty } from "@/components/ui/collection-empty";
import type { DashboardRow } from "@/domain/guests/dashboard";
import { listFitSentence } from "@/domain/venues/headcount";
import { ZonedDate } from "@/features/events/zoned-date";
import { cn } from "@/lib/cn";
import type { GuestsDashboard as Dashboard } from "@/server/guests/dashboard-read";
import type { ReplySplit, ReplyTrend } from "@/domain/guests/dashboard-charts";
import { BarList, ReplyBar, ReplyLegend, StatTiles, type Tile } from "./dashboard-charts";
import { ReplyTrendChart } from "./reply-trend-chart";
import { TierSummary } from "./tier-summary";

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

type Figure = {
  key: string;
  label: string;
  value: React.ReactNode;
  path: string | null;
};

/**
 * One figure: a link to the people it counts when this member may open that page. A list item,
 * not a definition list, so the figure can be one link read as "On the list, 4".
 */
function FigureCell({ base, figure }: { base: string; figure: Figure }) {
  const body = (
    <>
      <span className="text-body-sm text-ink-muted">{figure.label}</span>
      <span className="sr-only">: </span>
      {/* A linked number is underlined, so it reads as something that opens those guests. */}
      <span
        className={cn(
          "font-serif text-headline-sm text-ink tabular-nums",
          figure.path && "underline decoration-1 underline-offset-4",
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
          className="flex min-h-11 flex-col rounded-control px-2 py-1 hover:bg-surface-sunken"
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

function figuresFor(
  row: DashboardRow,
  canManage: boolean,
  split: ReplySplit | undefined,
): Figure[] {
  const noLink = split?.parts.find((p) => p.key === "noLink");
  const id = row.eventId;
  const link = (path: string) => (canManage ? path : null);
  const c = row.counts;
  return [
    ...(row.onList !== null
      ? [{ key: "on-list", label: "On the list", value: row.onList, path: `guests?on=${id}` }]
      : []),
    ...(c
      ? [
          {
            key: "with-link",
            label: "Have a link",
            value: c.withLink,
            path: link(`plan/events/${id}/guests`),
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
    ...(c
      ? [
          {
            key: "attending",
            label: "Attending",
            value: c.attending,
            path: link(`guests?event=${id}&reply=yes`),
          },
          {
            key: "declined",
            label: "Declined",
            value: c.declined,
            path: link(`guests?event=${id}&reply=no`),
          },
          {
            key: "waiting",
            label: "Waiting",
            value: c.waiting,
            path: link(`guests?event=${id}&reply=waiting`),
          },
          ...(c.notSent > 0
            ? [
                {
                  key: "not-sent",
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
            label: "No link yet",
            value: noLink.count,
            path: link(`plan/events/${id}/guests`),
          },
        ]
      : []),
  ];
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
  const figures = figuresFor(row, canManage, split);
  return (
    <li
      className="min-w-0 space-y-3 rounded-card border border-border-hairline bg-surface p-4"
      data-testid="dashboard-event"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h3 className="font-serif text-headline-sm wrap-anywhere">{row.name}</h3>
        {row.nextReplyBy && (
          <p className="text-body-sm text-ink-muted">
            {row.severalReplyDates ? "Next reply date " : "Reply by "}
            <ZonedDate iso={row.nextReplyBy} timeZone={row.timeZone} month="short" />
          </p>
        )}
      </div>
      {figures.length > 0 && (
        <ul
          aria-label={`${row.name} figures`}
          className="-mx-2 grid grid-cols-2 gap-1 sm:grid-cols-4 lg:grid-cols-7"
        >
          {figures.map((f) => (
            <FigureCell key={f.key} base={base} figure={f} />
          ))}
        </ul>
      )}
      {split && <ReplyBar split={split} eventName={row.name} />}
      {row.room && (
        <p className="text-body-sm" data-testid="dashboard-room">
          <span className="text-ink-muted">Room against the list: </span>
          <span className={cn(row.room.state === "short" && "font-semibold text-danger")}>
            {listFitSentence(row.room)}
          </span>
        </p>
      )}
      {trend && <ReplyTrendChart trend={trend} eventName={row.name} />}
    </li>
  );
}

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
  return (
    <div className="space-y-8" data-testid="guests-dashboard">
      {data.attention.length > 0 && (
        <section aria-labelledby="attention-heading" className="space-y-2">
          <h2 id="attention-heading" className="font-serif text-headline-sm">
            Needs attention
          </h2>
          <ul className="divide-y divide-border-hairline rounded-card border border-border-hairline bg-surface">
            {data.attention.map((item) => (
              <li key={item.key} data-testid="dashboard-attention">
                {item.path ? (
                  <Link
                    href={`${base}/${item.path}`}
                    className="flex min-h-12 items-center justify-between gap-3 px-4 py-2 font-semibold text-action-emphasis hover:bg-surface-sunken"
                  >
                    <span className="min-w-0 wrap-anywhere">{item.text}</span>
                    <ChevronRight aria-hidden="true" className="size-5 shrink-0 text-ink-muted" />
                  </Link>
                ) : (
                  <p className="flex min-h-12 items-center px-4 py-2">{item.text}</p>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      {tiles.length > 0 && !noGuests && (
        <section aria-labelledby="glance-heading" className="space-y-2">
          <h2 id="glance-heading" className="font-serif text-headline-sm">
            At a glance
          </h2>
          <StatTiles base={base} label="Guest totals" tiles={tiles} />
        </section>
      )}

      <section aria-labelledby="events-heading" className="space-y-2">
        <h2 id="events-heading" className="font-serif text-headline-sm">
          Your events
        </h2>
        {!data.totalsVisible && (
          <p className="text-body-md text-ink-muted">
            Guest numbers are private until the couple shares totals with everyone helping.
          </p>
        )}
        {charts.replies.size > 0 && (
          <ReplyLegend
            withNoLink={data.canManageGuests}
            withNotSent={[...charts.replies.values()].some((s) =>
              s.parts.some((p) => p.key === "notSent"),
            )}
          />
        )}
        <ul className="space-y-3">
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

      {mealEvents.length > 0 && (
        <section
          aria-labelledby="meals-heading"
          className="space-y-3"
          data-testid="dashboard-meals"
        >
          <h2 id="meals-heading" className="font-serif text-headline-sm">
            Meals
          </h2>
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
        </section>
      )}

      {data.guests && (
        <section aria-labelledby="list-heading" className="space-y-2">
          <div className="flex flex-wrap items-baseline justify-between gap-x-4">
            <h2 id="list-heading" className="font-serif text-headline-sm">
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
            <div className="space-y-6">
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
                  <BarList
                    base={base}
                    label="Guests by priority"
                    bars={charts.priority}
                    testId="dashboard-priority"
                  />
                </div>
              )}
              {tiers && <TierSummary placement="alone" levels={data.guests.levels} {...tiers} />}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
