/**
 * The Guests dashboard (ADR-076, GC-3). Pure. A row per event with where its guests stand, and the
 * few things that need attention, each pointing at the page that lists exactly those people.
 *
 * Reply counts come only from `event_demand` (via `EventDemand`), so a member who may not see
 * guest totals gets none. Who is on each event's list, reminders and room against the list name
 * guests, so they are passed only for members who manage guests; everyone else gets counts with no
 * links, since the pages they would open are closed to them.
 */
import type { EventDemand } from "@/domain/events/demand";
import { capacityFit, type EffectiveCapacity, type Fit } from "@/domain/events/location";
import { instantToLocal } from "@/domain/timeline/zoned";

export type DashboardEvent = { id: string; name: string; timeZone: string };

export type DashboardRow = {
  eventId: string;
  name: string;
  timeZone: string;
  /** Null when this member may not see guest totals. */
  counts: {
    /** People with a link: active responses, plus-ones included. */
    withLink: number;
    attending: number;
    declined: number;
    waiting: number;
    /** Waiting, and the reply date or link expiry has passed. */
    late: number;
    /** Invitation prepared, not sent yet (ADR-078): not waiting, and never late. */
    notSent: number;
    /** Plus-one places allowed but not named yet. */
    openPlusOnes: number;
    /** Attending without a meal, only where the event offers meals; else null. */
    withoutMeal: number | null;
  } | null;
  /** Guest managers only: who is on the event's guest list (ADR-075), links or not. */
  onList: number | null;
  /** Guest managers with guest email on: people sent a reply reminder for this event. */
  reminded: number | null;
  /** The soonest reply date still ahead (ISO instant), and whether live links differ. */
  nextReplyBy: string | null;
  severalReplyDates: boolean;
  /** Guest managers only: the event's room against its list. Unknown capacity stays unknown. */
  room: Fit | null;
};

export type DashboardInput = {
  events: readonly DashboardEvent[];
  /** `event_demand` rows; empty when this member may not see totals. */
  demand: ReadonlyMap<string, EventDemand>;
  totalsVisible: boolean;
  /** Reply dates of live invitations; empty for anyone who may not read invitations. */
  deadlines: ReadonlyMap<string, readonly string[]>;
  /** Guest managers only, else null. */
  listed: ReadonlyMap<string, number> | null;
  reminded: ReadonlyMap<string, number> | null;
  capacities: ReadonlyMap<string, EffectiveCapacity> | null;
  now: Date;
};

export function dashboardRows(input: DashboardInput): DashboardRow[] {
  return input.events.map((e) => {
    const d = input.demand.get(e.id);
    const ahead = (input.deadlines.get(e.id) ?? [])
      .map((iso) => ({ iso, t: Date.parse(iso) }))
      .filter((x) => !Number.isNaN(x.t) && x.t >= input.now.getTime())
      .sort((a, b) => a.t - b.t);
    const days = new Set(ahead.map((x) => instantToLocal(new Date(x.t), e.timeZone).date));
    const onList = input.listed ? (input.listed.get(e.id) ?? 0) : null;
    return {
      eventId: e.id,
      name: e.name,
      timeZone: e.timeZone,
      counts: input.totalsVisible
        ? {
            withLink: d?.invited ?? 0,
            attending: d?.yes ?? 0,
            declined: d?.no ?? 0,
            waiting: d?.waiting ?? 0,
            late: d ? Math.max(d.waitingClosed - d.notSentClosed, 0) : 0,
            notSent: d?.notSent ?? 0,
            openPlusOnes: d?.openPlusOnes ?? 0,
            withoutMeal: d && d.meals.some((m) => m.active) ? d.yesWithoutMeal : null,
          }
        : null,
      onList,
      reminded: input.reminded ? (input.reminded.get(e.id) ?? 0) : null,
      nextReplyBy: ahead[0]?.iso ?? null,
      severalReplyDates: days.size > 1,
      room:
        input.capacities && onList !== null
          ? capacityFit(onList > 0 ? onList : null, input.capacities.get(e.id) ?? null)
          : null,
    };
  });
}

export type AttentionItem = {
  key: string;
  text: string;
  /** Workspace-relative path that lists exactly these people; null when this member can't open it. */
  path: string | null;
};

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * What needs doing, in a fixed order: guests on no event (managers only, once events exist), then
 * per event in event order: replies past the reply date, plus-one places not named, attending
 * without a meal. Links only for members who manage guests.
 */
export function dashboardAttention(input: {
  rows: readonly DashboardRow[];
  /** Guests still on the wedding on no event's list; null for members who can't see the list. */
  onNoEvent: number | null;
  canManageGuests: boolean;
}): AttentionItem[] {
  const link = (path: string) => (input.canManageGuests ? path : null);
  const items: AttentionItem[] = [];
  if (input.onNoEvent !== null && input.onNoEvent > 0 && input.rows.length > 0) {
    items.push({
      key: "no-event",
      text: `${plural(input.onNoEvent, "guest isn't", "guests aren't")} on any event yet`,
      path: link("guests?on=none"),
    });
  }
  for (const row of input.rows) {
    const c = row.counts;
    if (!c) continue;
    if (c.late > 0) {
      items.push({
        key: `late-${row.eventId}`,
        text: `${plural(c.late, "guest", "guests")} didn't answer by the reply date for ${row.name}`,
        path: link(`guests?event=${row.eventId}&reply=late`),
      });
    }
    if (c.openPlusOnes > 0) {
      items.push({
        key: `plus-${row.eventId}`,
        text: `${plural(c.openPlusOnes, "plus-one place", "plus-one places")} not named yet for ${row.name}`,
        path: link(`guests/invitations?tab=event-${row.eventId}`),
      });
    }
    if (c.withoutMeal !== null && c.withoutMeal > 0) {
      items.push({
        key: `meal-${row.eventId}`,
        text: `${plural(c.withoutMeal, "guest", "guests")} attending ${row.name} without a meal`,
        path: link(`guests?event=${row.eventId}&reply=no_meal`),
      });
    }
  }
  return items;
}
