/**
 * Links for the people the couple ticks from everyone not yet invited (RF-03D, ADR-058). Pure.
 *
 * The database decides who may get a link (`bulk_link_plan`); this file only counts, words and
 * formats what it says, and picks the ticks the page starts with. The couple can only narrow what
 * the database offers; the create call checks every tick again.
 */
import { toCsv } from "@/domain/guests/csv";
import { endOfLocalDay } from "@/domain/timeline/zoned";

/** Households (or guests on their own) one call can cover. Tick the rest and run it again. */
export const BULK_LINK_LIMIT = 200;

export type BulkStatus = "new" | "has_link" | "expired" | "revoked_before" | "too_large";

export type BulkPreviewRow = {
  key: string;
  label: string;
  status: BulkStatus;
  /** Guests who would be on the link. Zero unless the status is "new". */
  guests: number;
  /** Someone on the link was named by a guest as their plus-one; the couple has not chosen them. */
  plusOne: boolean;
};

export type BulkCounts = {
  /** Households and single guests who may get a link. */
  eligible: number;
  /** People on those links. */
  people: number;
  /** Eligible rows with a person a guest named as their plus-one. */
  withPlusOne: number;
  hasLink: number;
  /** Their link passed its end date. Left alone: replacing it here would drop their replies. */
  expired: number;
  revokedBefore: number;
  tooLarge: number;
};

export function bulkCounts(rows: readonly BulkPreviewRow[]): BulkCounts {
  const fresh = rows.filter((r) => r.status === "new");
  return {
    eligible: fresh.length,
    people: fresh.reduce((n, r) => n + r.guests, 0),
    withPlusOne: fresh.filter((r) => r.plusOne).length,
    hasLink: rows.filter((r) => r.status === "has_link").length,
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
  new: "Can get a link",
  has_link: "Already has a link",
  blocked: "Can't be included",
};

export function bulkFilterOf(status: BulkStatus): BulkFilter {
  return status === "new" ? "new" : status === "has_link" ? "has_link" : "blocked";
}

/** Hashes the call needs: one per event invitation, plus one link for all events when several. */
export function bulkTokensNeeded(groups: number, events: number): number {
  return groups * (events + (events >= 2 ? 1 : 0));
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** What the check says above the list, in order of importance. Empty lines are left out. */
export function bulkPreviewLines(counts: BulkCounts, events: number): string[] {
  const lines: string[] = [];
  if (counts.eligible === 0) {
    lines.push("Nobody is left to give a link to for these events.");
  } else {
    const who = plural(counts.eligible, "household or guest", "households and guests");
    lines.push(
      events >= 2
        ? `${who} can get one link that covers all ${events} events (${plural(counts.people, "person", "people")}). Untick anyone you are not ready to invite.`
        : `${who} can get a link (${plural(counts.people, "person", "people")}). Untick anyone you are not ready to invite.`,
    );
  }
  if (counts.withPlusOne > 0) {
    lines.push(
      `${plural(counts.withPlusOne, "of them includes", "of them include")} someone a guest named as their plus-one. ${counts.withPlusOne === 1 ? "It starts" : "They start"} unticked, so nobody is invited by accident.`,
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

/** The main button on the check: the count it will create, so pressing it is no surprise. */
export function bulkCreateLabel(households: number, people: number): string {
  return `Create links for ${plural(households, "household or guest", "households and guests")} (${plural(people, "person", "people")})`;
}

export const BULK_STATUS_LABEL: Record<BulkStatus, string> = {
  new: "Can get a link",
  has_link: "Already has a link",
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
  guests: string[];
  events: string[];
  /** The one link to give them: for all events when several, else that event's. Null on a replay. */
  url: string | null;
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
      rows.push([guest, l.household ? l.label : "", l.events.join("; "), l.url]);
    }
  }
  if (rows.length === 0) return null;
  return toCsv([[...BULK_CSV_HEADER], ...rows]);
}
