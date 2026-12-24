/**
 * Small celebrations (RF-05D, D7). A flourish and a warm line when something real has happened:
 * a task is completed, a booking is recorded, the first reply arrives, everyone has replied. Pure
 * rules shared by the browser code: what each says, which milestones a wedding has reached, and
 * that each one fires once. Nothing here changes any data; a celebration only reports what the
 * couple already did, and "recorded" never means money has moved.
 */

export type CelebrationKind = "task-done" | "booking-recorded" | "first-reply" | "all-replied";

export const CELEBRATION_MESSAGES: Record<CelebrationKind, string> = {
  "task-done": "One more thing done.",
  "booking-recorded": "Booking recorded. A real step forward.",
  "first-reply": "Your first reply is in.",
  "all-replied": "Everyone invited has replied.",
};

/** localStorage key for the off switch, kept in the browser like the theme (ADR-041). */
export const CELEBRATIONS_STORAGE_KEY = "wg-celebrations";
/** localStorage key for the milestones already celebrated in this browser. */
export const CELEBRATED_STORAGE_KEY = "wg-celebrated";
/** The cookie a server action leaves for the page it redirects to (see `bookingCelebration`). */
export const CELEBRATE_COOKIE = "wg-celebrate";

/** On unless the person turned it off. Anything unreadable counts as on. */
export function parseCelebrationsEnabled(value: unknown): boolean {
  return value !== "off";
}

/** The milestones a wedding's reply counts have reached. Counts are people on the list. */
export function replyMilestones(counts: { invited: number; replied: number }): {
  kind: CelebrationKind;
  key: string;
}[] {
  const out: { kind: CelebrationKind; key: string }[] = [];
  if (counts.replied >= 1) out.push({ kind: "first-reply", key: "first-reply" });
  // Tied to the invited count, so inviting more people and hearing from all of them is a new moment.
  if (counts.invited > 0 && counts.replied >= counts.invited) {
    out.push({ kind: "all-replied", key: `all-replied:${counts.invited}` });
  }
  return out;
}

export type ReplyCounts = { invited: number; replied: number };

/** localStorage key for the reply counts this browser last saw on Home, per wedding. */
export const REPLY_COUNTS_STORAGE_KEY = "wg-reply-counts";

/**
 * The milestones reached since this browser last saw the wedding's counts (owner's decision,
 * 2026-12-24). With no earlier counts there is nothing to compare, so nothing fires and the counts
 * become the starting point: a wedding whose replies came in before celebrations shipped, or
 * before this browser first opened Home, never replays them.
 */
export function newReplyMilestones(
  before: ReplyCounts | null,
  now: ReplyCounts,
): { kind: CelebrationKind; key: string }[] {
  if (!before) return [];
  const reached = new Set(replyMilestones(before).map((m) => m.key));
  return replyMilestones(now).filter((m) => !reached.has(m.key));
}

const MAX_WEDDINGS_REMEMBERED = 50;

/** Reads the remembered counts from storage text; anything unexpected is left out. */
export function parseReplyCounts(raw: string | null): Record<string, ReplyCounts> {
  if (!raw) return {};
  try {
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== "object" || Array.isArray(value)) return {};
    const out: Record<string, ReplyCounts> = {};
    for (const [id, c] of Object.entries(value)) {
      if (!c || typeof c !== "object") continue;
      const { invited, replied } = c as Record<string, unknown>;
      if (Number.isInteger(invited) && Number.isInteger(replied)) {
        out[id] = { invited: invited as number, replied: replied as number };
      }
    }
    return out;
  } catch {
    return {};
  }
}

/** The remembered counts with this wedding's latest last, capped so the list never grows unbounded. */
export function rememberReplyCounts(
  all: Readonly<Record<string, ReplyCounts>>,
  weddingId: string,
  now: ReplyCounts,
): Record<string, ReplyCounts> {
  const entries = Object.entries(all).filter(([id]) => id !== weddingId);
  entries.push([weddingId, { invited: now.invited, replied: now.replied }]);
  return Object.fromEntries(entries.slice(-MAX_WEDDINGS_REMEMBERED));
}

const MAX_REMEMBERED = 200;

/**
 * Claims a celebration so it fires once: returns whether `key` is new and the list to remember.
 * The list is capped, dropping the oldest, so a long-lived browser never grows it without bound.
 */
export function claimCelebration(
  seen: readonly string[],
  key: string,
): { fire: boolean; seen: string[] } {
  if (seen.includes(key)) return { fire: false, seen: [...seen] };
  return { fire: true, seen: [...seen, key].slice(-MAX_REMEMBERED) };
}

/** Reads the remembered list from storage text; anything unexpected is an empty list. */
export function parseCelebrated(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const value: unknown = JSON.parse(raw);
    return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
  } catch {
    return [];
  }
}

/** The cookie value a successful booking leaves, named for the booking it is about. */
export function bookingCelebration(commitmentId: string): string {
  return `booking-recorded:${commitmentId}`;
}

/** True when the cookie text is the celebration for exactly this booking. */
export function isBookingCelebration(cookie: string | null | undefined, commitmentId: string) {
  return cookie === bookingCelebration(commitmentId);
}
