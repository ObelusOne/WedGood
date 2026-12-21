/**
 * The guest's own "Add to calendar" file (UX-16, RF-03C). Pure, and safe to run in the browser: it
 * takes only what the RSVP page already shows the guest (event name, date, start time and place)
 * and includes only the events someone on the reply is attending. An event the couple has given a
 * start time becomes a timed entry, read in the event's own time zone; any other stays all-day. No
 * token, guest name, meal, note or private address ever reaches the file, so a calendar app that
 * syncs it to the cloud learns nothing the guest's own invitation didn't say.
 */
import { placeLine, type GuestPlace } from "@/domain/events/guest-event";
import { localToInstant } from "@/domain/timeline/zoned";
import { buildIcs, type IcsEntry } from "./ics";

export type GuestCalendarEvent = {
  name: string;
  /** Date-only (YYYY-MM-DD) in the event's own zone, or null while the couple hasn't set one. */
  localDate: string | null;
  attending: boolean;
  /** Wall-clock start ("18:00") in `timeZone`, when the couple has set one. */
  startTime?: string | null;
  /** The event's IANA zone, needed to read `startTime`. */
  timeZone?: string;
  place?: GuestPlace | null;
};

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

function slug(value: string): string {
  const s = value
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return s || "event";
}

/**
 * Entries for the events being attended that have a date, in date order. The UID is built from
 * the date and name so that downloading again after another reply updates the same entry in most
 * calendar apps; it carries nothing a guest couldn't read on the invitation.
 */
export function guestCalendarEntries(
  events: readonly GuestCalendarEvent[],
  /** The wedding's name. It keeps two weddings' same-named events on one day apart in a calendar. */
  scope?: string,
): IcsEntry[] {
  const seen = new Set<string>();
  const out: IcsEntry[] = [];
  const dated = events
    .filter((e): e is GuestCalendarEvent & { localDate: string } =>
      Boolean(e.attending && e.localDate && DATE_ONLY.test(e.localDate)),
    )
    .sort((a, b) => a.localDate.localeCompare(b.localDate) || a.name.localeCompare(b.name));
  for (const e of dated) {
    const uid = `guest-${scope ? `${slug(scope)}-` : ""}${e.localDate}-${slug(e.name)}@wedding-workspace`;
    if (seen.has(uid)) continue;
    seen.add(uid);
    const start =
      e.startTime && e.timeZone ? localToInstant(e.localDate, e.startTime, e.timeZone) : null;
    // A clock time that falls twice (clocks going back) uses the first; one that never happens
    // (clocks going forward) falls back to the all-day entry rather than guessing.
    const instant =
      start?.kind === "ok" ? start.instant : start?.kind === "ambiguous" ? start.earlier : null;
    if (instant) {
      out.push({
        kind: "timed",
        uid,
        title: e.name,
        startsAt: instant.toISOString(),
        endsAt: null,
        location: placeLine(e.place),
        description: "Details are in your invitation.",
        // Higher than the all-day entry (0) the same event had before the couple set a time, so a
        // calendar that already holds it treats the timed file as the newer version.
        sequence: 1,
      });
      continue;
    }
    out.push({
      kind: "allDay",
      uid,
      title: e.name,
      date: e.localDate,
      description: "Times and details are in your invitation.",
      sequence: 0,
    });
  }
  return out;
}

/** The whole file, or null when there is nothing to add (no attended event has a date). */
export function guestCalendarFile(
  weddingName: string,
  events: readonly GuestCalendarEvent[],
  now: Date,
): string | null {
  const entries = guestCalendarEntries(events, weddingName);
  if (entries.length === 0) return null;
  return buildIcs(entries, {
    calendarName: weddingName,
    productId: "-//Wedding Workspace//Guest calendar//EN",
    now,
  });
}
