import "server-only";
import type { EffectiveCapacity } from "@/domain/events/location";
import {
  dashboardAttention,
  dashboardRows,
  type AttentionItem,
  type DashboardRow,
} from "@/domain/guests/dashboard";
import { todayInZone } from "@/domain/dates/date-only";
import {
  guestTotals,
  mealBars,
  priorityBars,
  replySplit,
  replyTrend,
  sideBars,
  type Bar,
  type GuestFact,
  type GuestTotals,
  type NeedCounts,
  type ReplySplit,
  type ReplyTrend,
} from "@/domain/guests/dashboard-charts";
import { readPriority } from "@/domain/guests/priority";
import { tierLevels, type TierLevel } from "@/domain/guests/tiers";
import { hasCapability, type WorkspaceAccess } from "@/server/auth/workspace-guard";
import { loadEventDemand } from "@/server/events/demand";
import { loadEventRecords } from "@/server/events/queries";
import { loadReplyDeadlines } from "@/server/events/reply-dates";
import { collectPages } from "@/server/events/roster";
import { guestEmailEnabled } from "@/server/rsvp/flags";
import { createUserClient } from "@/server/supabase/server";
import { loadEventLabels } from "@/server/timeline/queries";
import { loadEventLists } from "./event-lists-read";
import { loadGuestSides } from "./queries";
import { loadEventRooms } from "./tier-figures-read";

export type GuestsDashboard = {
  canManageGuests: boolean;
  /** Reply counts are visible: guest managers, or anyone once the couple shares totals. */
  totalsVisible: boolean;
  events: number;
  rows: DashboardRow[];
  attention: AttentionItem[];
  /** Guest managers only, else null. */
  guests: { active: number; levels: TierLevel[] } | null;
  /** The charts (ADR-077, GC-11). */
  charts: DashboardCharts;
};

export type DashboardCharts = {
  /** Guest managers only: the whole list. */
  totals: GuestTotals | null;
  sides: Bar[] | null;
  priority: Bar[] | null;
  /** Per event, while totals are visible: replies as parts of one bar, and meal choices. */
  replies: ReadonlyMap<string, ReplySplit>;
  meals: ReadonlyMap<string, Bar[]>;
  /** Guest managers only: answers over time per event. */
  trends: ReadonlyMap<string, ReplyTrend>;
  /** Members who may read dietary and access notes: how many guests have each, never the text. */
  needs: NeedCounts | null;
};

type MemberRow = {
  guest_id: string;
  event_id: string;
  rsvp_status: string;
  responded_at: string | null;
};

/** Active answers, for who has a link and when each answer came. Guest managers only (RLS). */
async function loadMembers(workspaceId: string): Promise<MemberRow[]> {
  const supabase = await createUserClient();
  return collectPages((from, to) =>
    supabase
      .from("invitation_members")
      .select("guest_id, event_id, rsvp_status, responded_at")
      .eq("wedding_id", workspaceId)
      .eq("active", true)
      .order("id")
      .range(from, to),
  );
}

/** How many guests on the list have dietary or access notes, the couple's or their own. */
async function loadNeedCounts(
  workspaceId: string,
  active: ReadonlySet<string>,
): Promise<NeedCounts> {
  const supabase = await createUserClient();
  const rows = await collectPages((from, to) =>
    supabase
      .from("guest_private_details")
      .select("guest_id, dietary, guest_dietary, accessibility, guest_accessibility")
      .eq("wedding_id", workspaceId)
      .order("guest_id")
      .range(from, to),
  );
  const on = rows.filter((r) => active.has(r.guest_id));
  return {
    dietary: on.filter((r) => r.dietary || r.guest_dietary).length,
    access: on.filter((r) => r.accessibility || r.guest_accessibility).length,
  };
}

/** People sent a reply reminder, per event. RLS limits guest emails to guest managers. */
async function loadReminded(workspaceId: string): Promise<Map<string, number>> {
  const supabase = await createUserClient();
  const rows = await collectPages((from, to) =>
    supabase
      .from("guest_messages")
      .select("id, event_id, guest_id")
      .eq("wedding_id", workspaceId)
      .eq("kind", "reply_reminder")
      .eq("status", "sent")
      .order("id")
      .range(from, to),
  );
  const people = new Map<string, Set<string>>();
  for (const r of rows) {
    const set = people.get(r.event_id) ?? new Set<string>();
    set.add(r.guest_id);
    people.set(r.event_id, set);
  }
  return new Map([...people].map(([event, set]) => [event, set.size]));
}

/**
 * Everything the Guests dashboard shows (ADR-076, GC-3), read as the caller. Reply counts follow
 * `event_demand`'s gate. The guest list, event lists, reply dates, reminders and room against the
 * lists name guests or come from invitations, so they are read only for guest managers.
 */
export async function loadGuestsDashboard(access: WorkspaceAccess): Promise<GuestsDashboard> {
  const wid = access.wedding.id;
  const canManageGuests = hasCapability(access, "guests.manage");
  const [events, demand] = await Promise.all([
    loadEventLabels(wid),
    loadEventDemand(wid, {
      canManageGuests,
      shareGuestTotals: access.wedding.shareGuestTotals,
    }),
  ]);

  let managed: {
    deadlines: ReadonlyMap<string, readonly string[]>;
    listed: Map<string, number>;
    reminded: Map<string, number> | null;
    capacities: Map<string, EffectiveCapacity>;
    onNoEvent: number;
    active: number;
    levels: TierLevel[];
    facts: GuestFact[];
    sides: { id: string; name: string }[];
    noLink: Map<string, number>;
    answeredAt: Map<string, string[]>;
    needs: NeedCounts | null;
  } | null = null;
  if (canManageGuests) {
    const supabase = await createUserClient();
    const [deadlines, lists, guests, records, reminded, sides, members] = await Promise.all([
      loadReplyDeadlines(wid),
      loadEventLists(wid),
      collectPages((from, to) =>
        supabase
          .from("guests")
          .select("id, household_id, priority, age_group, side_id, wedding_party")
          .eq("wedding_id", wid)
          .is("archived_at", null)
          .order("id")
          .range(from, to),
      ),
      loadEventRecords(wid),
      guestEmailEnabled() ? loadReminded(wid) : Promise.resolve(null),
      loadGuestSides(wid),
      loadMembers(wid),
    ]);
    const activeIds = new Set(guests.map((g) => g.id));
    // Who has a link per event, and when each current answer was given, for guests on the wedding.
    const linked = new Map<string, Set<string>>();
    const answeredAt = new Map<string, string[]>();
    for (const m of members) {
      if (!activeIds.has(m.guest_id)) continue;
      const set = linked.get(m.event_id) ?? new Set<string>();
      set.add(m.guest_id);
      linked.set(m.event_id, set);
      if (m.rsvp_status !== "pending" && m.responded_at) {
        answeredAt.set(m.event_id, [...(answeredAt.get(m.event_id) ?? []), m.responded_at]);
      }
    }
    const noLink = new Map<string, number>();
    // Only guests still on the wedding count on a list or as on no event.
    const listed = new Map<string, number>();
    let onNoEvent = 0;
    for (const g of guests) {
      const on = lists.get(g.id);
      if (!on || on.size === 0) onNoEvent += 1;
      for (const eventId of on ?? []) {
        listed.set(eventId, (listed.get(eventId) ?? 0) + 1);
        if (!linked.get(eventId)?.has(g.id)) noLink.set(eventId, (noLink.get(eventId) ?? 0) + 1);
      }
    }
    const rooms = await loadEventRooms(wid, records);
    managed = {
      deadlines,
      listed,
      reminded,
      capacities: new Map(
        rooms.flatMap((r) => (r.capacity ? [[r.eventId, r.capacity] as const] : [])),
      ),
      onNoEvent,
      active: guests.length,
      facts: guests.map((g) => ({
        householdId: g.household_id,
        ageGroup: g.age_group === "adult" || g.age_group === "child" ? g.age_group : null,
        sideId: g.side_id,
        weddingParty: g.wedding_party,
        priority: readPriority(g.priority),
      })),
      sides,
      noLink,
      answeredAt,
      needs: hasCapability(access, "guests.sensitive.read")
        ? await loadNeedCounts(wid, activeIds)
        : null,
      levels: tierLevels(
        guests.map((g) => ({
          priority: readPriority(g.priority),
          ageGroup: g.age_group === "adult" || g.age_group === "child" ? g.age_group : null,
        })),
      ),
    };
  }

  const rows = dashboardRows({
    events: events.map((e) => ({ id: e.id, name: e.name, timeZone: e.effectiveTimeZone })),
    demand: demand.byEvent,
    totalsVisible: demand.visible,
    deadlines: managed?.deadlines ?? new Map(),
    listed: managed?.listed ?? null,
    reminded: managed?.reminded ?? null,
    capacities: managed?.capacities ?? null,
    now: new Date(),
  });
  return {
    canManageGuests,
    totalsVisible: demand.visible,
    events: events.length,
    rows,
    attention: dashboardAttention({
      rows,
      onNoEvent: managed?.onNoEvent ?? null,
      canManageGuests,
    }),
    guests: managed ? { active: managed.active, levels: managed.levels } : null,
    charts: {
      totals: managed ? guestTotals(managed.facts) : null,
      sides: managed ? sideBars(managed.facts, managed.sides, true) : null,
      priority: managed ? priorityBars(managed.facts, true) : null,
      replies: new Map(
        rows.flatMap((r) => {
          const split = replySplit(
            r.counts,
            managed ? (managed.noLink.get(r.eventId) ?? 0) : null,
            r.room && r.room.state !== "unknown" ? r.room.capacity : null,
          );
          return split ? [[r.eventId, split] as const] : [];
        }),
      ),
      meals: new Map(
        rows.flatMap((r) => {
          const bars = mealBars(
            demand.byEvent.get(r.eventId)?.meals ?? [],
            r.counts?.withoutMeal ?? null,
          );
          return bars.length > 0 ? [[r.eventId, bars] as const] : [];
        }),
      ),
      trends: new Map(
        managed
          ? rows.flatMap((r) => {
              const trend = replyTrend({
                answeredAt: managed?.answeredAt.get(r.eventId) ?? [],
                timeZone: r.timeZone,
                today: todayInZone(r.timeZone),
                replyBy: r.nextReplyBy,
              });
              return trend ? [[r.eventId, trend] as const] : [];
            })
          : [],
      ),
      needs: managed?.needs ?? null,
    },
  };
}
