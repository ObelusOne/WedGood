/**
 * Links for the people on the events' guest lists who have none yet (RF-03D, ADR-058, EVT-4,
 * ADR-075). Pure.
 *
 * The database decides who may get a link (`event_link_plan`): each household or guest gets links
 * for exactly the events they are on. This file only counts, words and formats what it says, and
 * picks the ticks the page starts with. The couple can only narrow what the database offers; the
 * create call checks every tick again.
 */
import { toCsv } from "@/domain/guests/csv";
import { endOfLocalDay } from "@/domain/timeline/zoned";

/** Households (or guests on their own) one call can cover. Tick the rest and run it again. */
export const BULK_LINK_LIMIT = 200;

export type BulkStatus =
  | "new"
  | "has_link"
  /** On an invitation prepared and not sent yet (ADR-078). Nothing to do here. */
  | "prepared"
  | "expired"
  | "revoked_before"
  | "too_large";

/** Why someone on an event's list gets no link there. "has_link" is simply nothing to do. */
export type BulkSkipReason =
  "has_link" | "prepared" | "household_link" | "expired" | "revoked_before";

/** A person who would get a link, and the events (by id) they are invited to. */
export type BulkPerson = { name: string; events: string[] };

/** People on a chosen event's list who get no link for it, and why. */
export type BulkSkip = { event: string; reason: BulkSkipReason; guests: number };

export type BulkPreviewRow = {
  key: string;
  label: string;
  status: BulkStatus;
  /** Guests who would be on the links. Zero unless the status is "new". */
  guests: number;
  /** Someone on the link was named by a guest as their plus-one; the couple has not chosen them. */
  plusOne: boolean;
  /** The events (by id) this row gets a link for: the chosen events they are on, in order. */
  events: string[];
  /** Who would be invited, with each person's events. Empty unless the status is "new". */
  people: BulkPerson[];
  /** Who is on a chosen list but gets no link there, and why. */
  skipped: BulkSkip[];
};

export type BulkCounts = {
  /** Households and single guests who may get a link. */
  eligible: number;
  /** People on those links. */
  people: number;
  /** Eligible rows with a person a guest named as their plus-one. */
  withPlusOne: number;
  /** Eligible rows that also have an event left out for a reason the couple should see. */
  partial: number;
  hasLink: number;
  /** Already on a prepared invitation, not sent yet (ADR-078). */
  prepared: number;
  /** Their link passed its end date. Left alone: replacing it here would drop their replies. */
  expired: number;
  revokedBefore: number;
  tooLarge: number;
};

/** Reasons worth telling the couple about on a row that still gets links. Already linked is not. */
const NOTEWORTHY: readonly BulkSkipReason[] = ["household_link", "expired", "revoked_before"];

/** Whether a row that gets links also has an event left out that the couple should know about. */
export function hasLeftOutEvent(row: Pick<BulkPreviewRow, "skipped">): boolean {
  return row.skipped.some((s) => NOTEWORTHY.includes(s.reason));
}

export function bulkCounts(rows: readonly BulkPreviewRow[]): BulkCounts {
  const fresh = rows.filter((r) => r.status === "new");
  return {
    eligible: fresh.length,
    people: fresh.reduce((n, r) => n + r.guests, 0),
    withPlusOne: fresh.filter((r) => r.plusOne).length,
    partial: fresh.filter(hasLeftOutEvent).length,
    hasLink: rows.filter((r) => r.status === "has_link").length,
    prepared: rows.filter((r) => r.status === "prepared").length,
    expired: rows.filter((r) => r.status === "expired").length,
    revokedBefore: rows.filter((r) => r.status === "revoked_before").length,
    tooLarge: rows.filter((r) => r.status === "too_large").length,
  };
}

/**
 * The ticks the check starts with: everyone who may get a link, except rows with a plus-one a guest
 * named, so nobody is invited without the couple saying so. At most one call's worth, in list order.
 */
export function defaultBulkSelection(rows: readonly BulkPreviewRow[]): Set<string> {
  return new Set(
    rows
      .filter((r) => r.status === "new" && !r.plusOne)
      .slice(0, BULK_LINK_LIMIT)
      .map((r) => r.key),
  );
}

/** What the ticked rows add up to. A key that is not an eligible row counts for nothing. */
export function bulkSelectionTotals(
  rows: readonly BulkPreviewRow[],
  selected: ReadonlySet<string>,
): { households: number; people: number; plusOnes: number } {
  const picked = rows.filter((r) => r.status === "new" && selected.has(r.key));
  return {
    households: picked.length,
    people: picked.reduce((n, r) => n + r.guests, 0),
    plusOnes: picked.filter((r) => r.plusOne).length,
  };
}

export type BulkFilter = "new" | "has_link" | "blocked";

export const BULK_FILTERS: readonly BulkFilter[] = ["new", "has_link", "blocked"];

export const BULK_FILTER_LABEL: Record<BulkFilter, string> = {
  new: "Can be invited",
  has_link: "Already invited",
  blocked: "Can't be included",
};

export function bulkFilterOf(status: BulkStatus): BulkFilter {
  return status === "new"
    ? "new"
    : status === "has_link" || status === "prepared"
      ? "has_link"
      : "blocked";
}

/**
 * Hashes the call needs for the rows ticked: one per event invitation, plus one link for all of a
 * row's events when it has several. Rows differ in how many events they are on, so this counts
 * from each ticked row, not from the number of events chosen.
 */
export function bulkTokensNeeded(rows: readonly Pick<BulkPreviewRow, "events">[]): number {
  return rows.reduce((n, r) => n + r.events.length + (r.events.length >= 2 ? 1 : 0), 0);
}

/**
 * One event's place in the plan: how many people are on its list without a link and can be given
 * one here (`people`, in `rows` households or guests), and how many more are on its list but can't
 * get one here (`blocked`): a household's link that would have to be extended, a link that ended,
 * or one that was revoked. People who already have a working link are in neither.
 */
export type BulkEventSummary = { eventId: string; people: number; rows: number; blocked: number };

/**
 * For each event, who is on its guest list with no link yet, among the rows that can get links,
 * and who can't be given one and why that matters. An event nobody is waiting on has zero. Events
 * not in `eventIds` are left out.
 */
export function bulkEventSummaries(
  rows: readonly BulkPreviewRow[],
  eventIds: readonly string[],
): BulkEventSummary[] {
  return eventIds.map((eventId) => {
    const waiting = rows.filter((r) => r.status === "new" && r.events.includes(eventId));
    const people = waiting.reduce(
      (n, r) => n + r.people.filter((p) => p.events.includes(eventId)).length,
      0,
    );
    const blocked = rows.reduce(
      (n, r) =>
        n +
        r.skipped
          .filter((k) => k.event === eventId && NOTEWORTHY.includes(k.reason))
          .reduce((m, k) => m + k.guests, 0),
      0,
    );
    return { eventId, people, rows: waiting.length, blocked };
  });
}

/** What an event's line says on the first step: who is waiting, and who can't be given a link here. */
export function bulkEventLine(summary: Pick<BulkEventSummary, "people" | "blocked">): string {
  const { people, blocked } = summary;
  const cant = blocked > 0 ? ` · ${blocked} can't be invited here` : "";
  if (people === 0) {
    return blocked > 0
      ? `Nobody can be invited here${cant}`
      : "Everyone on its list has an invitation";
  }
  return `${people} ${people === 1 ? "person" : "people"} on its list without an invitation${cant}`;
}

const isIdList = (v: unknown): v is string[] =>
  Array.isArray(v) && v.every((x) => typeof x === "string");

/** The people the planner returns, as `[{name, events: [ids]}]`. Anything else is read as nobody. */
export function parseBulkPeople(value: unknown): BulkPerson[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item): BulkPerson[] => {
    if (item === null || typeof item !== "object") return [];
    const { name, events } = item as Record<string, unknown>;
    return typeof name === "string" && isIdList(events) ? [{ name, events }] : [];
  });
}

const SKIP_REASONS: readonly string[] = [
  "has_link",
  "prepared",
  "household_link",
  "expired",
  "revoked_before",
];

/** The left-out events the planner returns, as `[{event, reason, guests}]`. */
export function parseBulkSkips(value: unknown): BulkSkip[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item): BulkSkip[] => {
    if (item === null || typeof item !== "object") return [];
    const { event, reason, guests } = item as Record<string, unknown>;
    return typeof event === "string" &&
      typeof reason === "string" &&
      SKIP_REASONS.includes(reason) &&
      typeof guests === "number"
      ? [{ event, reason: reason as BulkSkipReason, guests }]
      : [];
  });
}

const sameSet = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((x) => b.includes(x));

const nameOf = (names: ReadonlyMap<string, string>, id: string) => names.get(id) ?? "an event";

/** The events a row gets a link for, by name: "Ceremony, Reception". */
export function bulkRowEvents(
  row: Pick<BulkPreviewRow, "events">,
  names: ReadonlyMap<string, string>,
): string {
  return row.events.map((id) => nameOf(names, id)).join(", ");
}

/**
 * When the people on one row are not all invited to the same events (a household where Ada comes
 * to both and Bo only to the ceremony), who goes to what. Null when everyone is on every event of
 * the row, so the line says nothing then.
 */
export function bulkPeopleLine(
  row: Pick<BulkPreviewRow, "events" | "people">,
  names: ReadonlyMap<string, string>,
): string | null {
  return bulkPeopleLines(row, names)?.join(" · ") ?? null;
}

/** The same, one entry per person, for a screen that gives each person a line of their own. */
export function bulkPeopleLines(
  row: Pick<BulkPreviewRow, "events" | "people">,
  names: ReadonlyMap<string, string>,
): string[] | null {
  if (row.people.every((p) => sameSet(p.events, row.events))) return null;
  return row.people.map((p) => `${p.name}: ${p.events.map((id) => nameOf(names, id)).join(", ")}`);
}

const SKIP_TEXT: Record<BulkSkipReason, (n: number) => string> = {
  has_link: (n) => `${n === 1 ? "already has" : "already have"} a link`,
  prepared: (n) => `${n === 1 ? "already has" : "already have"} an invitation, not sent yet`,
  household_link: (n) =>
    `${n === 1 ? "isn't" : "aren't"} on the household's existing link, which stays as it is`,
  expired: (n) => `${n === 1 ? "has a link that" : "have links that"} ended, left alone`,
  revoked_before: (n) =>
    `${n === 1 ? "had a link that was" : "had links that were"} revoked, left out`,
};

/**
 * The events on a row's lists that get no link, each with the reason. On a row that does get links,
 * people who simply already have one are not mentioned; on a row left alone, every reason is.
 */
export function bulkSkipLines(
  row: Pick<BulkPreviewRow, "status" | "skipped">,
  names: ReadonlyMap<string, string>,
): string[] {
  return row.skipped
    .filter((s) => row.status !== "new" || NOTEWORTHY.includes(s.reason))
    .map(
      (s) =>
        `${nameOf(names, s.event)}: ${s.guests} ${s.guests === 1 ? "person" : "people"} ${SKIP_TEXT[s.reason](s.guests)}`,
    );
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** What the check says above the list, in order of importance. Empty lines are left out. */
export function bulkPreviewLines(counts: BulkCounts, events: number): string[] {
  const lines: string[] = [];
  if (counts.eligible === 0) {
    lines.push("Everyone on these events' guest lists already has an invitation.");
  } else {
    const who = plural(counts.eligible, "household or guest", "households and guests");
    lines.push(
      events >= 2
        ? `${who} can be invited to the events they are on (${plural(counts.people, "person", "people")}), with one invitation for all of them. Untick anyone you are not ready to invite.`
        : `${who} can be invited (${plural(counts.people, "person", "people")}). Untick anyone you are not ready to invite.`,
    );
  }
  if (counts.partial > 0) {
    lines.push(
      `${plural(counts.partial, "of them has", "of them have")} an event they can't be invited to here, such as one a household already has a link for or one that ended. ${counts.partial === 1 ? "It is" : "They are"} named on the row.`,
    );
  }
  if (counts.withPlusOne > 0) {
    lines.push(
      `${plural(counts.withPlusOne, "of them includes", "of them include")} someone a guest named as their plus-one. ${counts.withPlusOne === 1 ? "It starts" : "They start"} unticked, so nobody is invited by accident.`,
    );
  }
  if (counts.prepared > 0) {
    lines.push(
      `${plural(counts.prepared, "household or guest already has", "households and guests already have")} an invitation prepared and not sent yet. ${counts.prepared === 1 ? "It is" : "They are"} left alone.`,
    );
  }
  if (counts.hasLink > 0) {
    lines.push(
      `${plural(counts.hasLink, "household or guest already has", "households and guests already have")} a link. ${counts.hasLink === 1 ? "It is" : "They are"} left alone. To replace a link, use New link on its row.`,
    );
  }
  if (counts.expired > 0) {
    lines.push(
      `${plural(counts.expired, "household or guest has a link that", "households and guests have links that")} stopped working on ${counts.expired === 1 ? "its" : "their"} end date. ${counts.expired === 1 ? "It is" : "They are"} left alone: a new link here would drop the replies already made.`,
    );
  }
  if (counts.revokedBefore > 0) {
    lines.push(
      `${plural(counts.revokedBefore, "household or guest had", "households and guests had")} a link that was revoked. ${counts.revokedBefore === 1 ? "It is" : "They are"} left out on purpose. Use Invite guests on an event to invite them again.`,
    );
  }
  if (counts.tooLarge > 0) {
    lines.push(
      `${plural(counts.tooLarge, "household has", "households have")} more than 12 people to invite. A link covers 12 at most, so add their guests one by one with Invite guests.`,
    );
  }
  return lines;
}

/** The main button on the check: the count it will prepare, so pressing it is no surprise. */
export function bulkCreateLabel(households: number, people: number): string {
  return `Prepare invitations for ${plural(households, "household or guest", "households and guests")} (${plural(people, "person", "people")})`;
}

export const BULK_STATUS_LABEL: Record<BulkStatus, string> = {
  new: "Can be invited",
  has_link: "Already has a link",
  prepared: "Invitation not sent yet",
  expired: "Link expired",
  revoked_before: "Link was revoked",
  too_large: "More than 12 people",
};

/** The dates the form asks for, as the instants the database stores. Dates mean the end of that day. */
export function parseBulkDates(input: {
  deadline: string;
  expires: string;
  timeZone: string;
  now: Date;
}):
  | { ok: true; deadline: string | null; expires: string }
  | { ok: false; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const day = (raw: string) => {
    const v = raw.trim();
    if (v === "") return null;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return "invalid" as const;
    return endOfLocalDay(v, input.timeZone)?.toISOString() ?? ("invalid" as const);
  };
  const deadline = day(input.deadline);
  const expires = day(input.expires);
  const now = input.now.getTime();
  if (deadline === "invalid") errors.deadline = "Use a real date.";
  else if (deadline !== null && new Date(deadline).getTime() <= now) {
    errors.deadline = "Choose a date in the future.";
  }
  if (expires === "invalid") errors.expires = "Use a real date.";
  else if (expires === null) errors.expires = "Choose when the links stop working.";
  else if (new Date(expires).getTime() <= now) errors.expires = "Choose a date in the future.";
  else if (new Date(expires).getTime() > now + 2 * 365 * 86_400_000) {
    errors.expires = "Choose a date within two years.";
  }
  if (
    !errors.deadline &&
    !errors.expires &&
    typeof deadline === "string" &&
    typeof expires === "string" &&
    deadline > expires
  ) {
    errors.deadline = "The reply-by date should not be after the links stop working.";
  }
  if (Object.keys(errors).length > 0 || typeof expires !== "string") return { ok: false, errors };
  return { ok: true, deadline: typeof deadline === "string" ? deadline : null, expires };
}

/** One household's (or one guest's) new link, as shown once after the call. */
export type BulkLinkResult = {
  label: string;
  household: boolean;
  /** Who is on the link, with the events (by name) each is invited to. */
  guests: { name: string; events: string[] }[];
  /** All the events the link covers, by name. */
  events: string[];
  /** The one link to give them: for all events when several, else that event's. Null on a replay. */
  url: string | null;
};

/** One prepared invitation (ADR-078): who is on it and the events, by name. No link exists yet. */
export type PreparedInvitation = {
  label: string;
  household: boolean;
  guests: { name: string; events: string[] }[];
  events: string[];
};

export type PrepareState =
  | { status: "idle" }
  | { status: "error"; message: string; fieldErrors: Record<string, string> }
  | {
      status: "ok";
      message: string;
      prepared: PreparedInvitation[];
      /** Could still be invited but were not ticked. */
      leftOut: number;
    };

export type BulkLinksState =
  | { status: "idle" }
  | { status: "error"; message: string; fieldErrors: Record<string, string> }
  | {
      status: "ok";
      message: string;
      links: BulkLinkResult[];
      /** The mail-merge file, built from these same links. Null when no link can be shown. */
      csv: string | null;
      /** Could still get a link but were not ticked. */
      leftOut: number;
    };

/**
 * Who is on a new link, for the result list. When everyone is invited to every event the link
 * covers it is just the names; when a household is mixed, each person's own events follow their name.
 */
export function bulkResultPeople(link: Pick<BulkLinkResult, "guests" | "events">): string {
  const uniform = link.guests.every((g) => sameSet(g.events, link.events));
  return link.guests
    .map((g) => (uniform ? g.name : `${g.name} (${g.events.join(", ")})`))
    .join(", ");
}

export const BULK_CSV_HEADER = ["Guest", "Household", "Events", "Link"] as const;
export const BULK_CSV_FILENAME = "invitation-links.csv";

/**
 * The mail-merge file: one row per guest on a link, the link repeated for the household. Every cell
 * goes through `toCsv`, which neutralizes spreadsheet formulas (a guest named "=HYPERLINK(…)" stays
 * text). A link that cannot be shown (a replayed call) is left out.
 */
export function bulkLinksCsv(links: readonly BulkLinkResult[]): string | null {
  const rows: string[][] = [];
  for (const l of links) {
    if (l.url === null) continue;
    for (const guest of l.guests) {
      // Each person's own events, so a household's mixed invitations stay accurate in the file.
      rows.push([guest.name, l.household ? l.label : "", guest.events.join("; "), l.url]);
    }
  }
  if (rows.length === 0) return null;
  return toCsv([[...BULK_CSV_HEADER], ...rows]);
}
