import { parseTimelineInput, type TimelineInput } from "./timeline";

/**
 * One-line quick add for an agenda (RF-07D): "4:30 PM Ceremony" becomes an item called "Ceremony"
 * that starts at 16:30 on the agenda's day, read in the event's time zone. Pure.
 *
 * What counts as a time, so a title is never misread and a time is never guessed:
 * - 12-hour with AM or PM: "4:30 PM", "4pm", "4:30 p.m.", "12 AM" (midnight), "12:15 PM". A lone
 *   "a" or "p" is not enough ("4:30 a reception" is not a morning).
 * - 24-hour, when it cannot be a 12-hour time: "16:30", "00:15", "09:00" (a leading zero).
 * - "noon" and "midnight".
 * - "4:30" or "11:00" alone could be morning or evening, so it is refused with a way to say which.
 * - A bare number ("Table 4", "4 Ceremony") is never a time.
 *
 * The time may come first ("4:30 PM Ceremony", "4:30 PM – Ceremony") or last ("Ceremony at
 * 4:30 PM"). Anything else, such as an end time, a place or who is in charge, goes in the full form.
 */

export type QuickAddError =
  "empty" | "missing-time" | "missing-title" | "needs-meridiem" | "bad-time";

export type QuickAddParse =
  { ok: true; time: string; title: string } | { ok: false; error: QuickAddError; message: string };

export const QUICK_ADD_MESSAGES: Record<QuickAddError, string> = {
  empty: "Type a time and what happens, such as 4:30 PM Ceremony.",
  "missing-time": "Start with a time, such as 4:30 PM Ceremony.",
  "missing-title": "Add what happens after the time, such as 4:30 PM Ceremony.",
  "needs-meridiem": "Add AM or PM (4:30 PM), or use 24-hour time (16:30).",
  "bad-time": "That isn't a time of day. Try 4:30 PM or 16:30.",
};

const fail = (error: QuickAddError): QuickAddParse => ({
  ok: false,
  error,
  message: QUICK_ADD_MESSAGES[error],
});

// A time token: a word, or digits with optional minutes and an optional AM/PM.
const TOKEN = String.raw`(noon|midnight|(\d{1,2})(?::(\d{2}))?(?:\s*(a\.?\s?m\.?|p\.?\s?m\.?))?)`;
const LEADING = new RegExp(String.raw`^${TOKEN}(?=$|[\s,:;–—-])`, "i");
const TRAILING = new RegExp(String.raw`(?:^|\s)(?:at\s+|@\s*)?${TOKEN}$`, "i");
const PUNCTUATION = /^[\s,:;–—-]+|[\s,:;–—-]+$/g;

type TimeRead = { kind: "time"; value: string } | { kind: "not-time" } | QuickAddParse;

function readToken(
  word: string | undefined,
  hourText: string | undefined,
  minuteText: string | undefined,
  meridiem: string | undefined,
): TimeRead {
  const lowered = word?.toLowerCase();
  if (lowered === "noon") return { kind: "time", value: "12:00" };
  if (lowered === "midnight") return { kind: "time", value: "00:00" };
  if (hourText === undefined) return { kind: "not-time" };
  // A bare number with neither minutes nor AM/PM is part of the title, never a time.
  if (minuteText === undefined && !meridiem) return { kind: "not-time" };
  const hour = Number(hourText);
  const minute = minuteText === undefined ? 0 : Number(minuteText);
  if (minute > 59) return fail("bad-time");
  const pad = (n: number) => String(n).padStart(2, "0");
  if (meridiem) {
    if (hour < 1 || hour > 12) return fail("bad-time");
    const pm = meridiem.toLowerCase().startsWith("p");
    const h24 = (hour % 12) + (pm ? 12 : 0);
    return { kind: "time", value: `${pad(h24)}:${pad(minute)}` };
  }
  if (hour > 23) return fail("bad-time");
  // 13–23, or written with a leading zero (00–09), can only be 24-hour time.
  if (hour >= 13 || (hourText.length === 2 && hourText.startsWith("0"))) {
    return { kind: "time", value: `${pad(hour)}:${pad(minute)}` };
  }
  if (hour === 0) return { kind: "time", value: `00:${pad(minute)}` };
  return fail("needs-meridiem");
}

/** Splits a quick-add line into a 24-hour "HH:MM" time and a title. */
export function parseQuickAdd(line: string): QuickAddParse {
  const text = line.replace(/\s+/g, " ").trim();
  if (text.length === 0) return fail("empty");

  const lead = LEADING.exec(text);
  const trail = TRAILING.exec(text);
  const leadRead = lead ? readToken(lead[1], lead[2], lead[3], lead[4]) : null;
  const trailRead = trail ? readToken(trail[1], trail[2], trail[3], trail[4]) : null;
  // A title can begin with "Noon" or "Midnight"; a time at the end then says when it is.
  const leadIsWord = lead !== null && lead[2] === undefined;
  const preferTrail =
    leadIsWord && trailRead !== null && "kind" in trailRead && trailRead.kind === "time";

  if (lead && leadRead && !preferTrail) {
    if ("ok" in leadRead) return leadRead;
    if (leadRead.kind === "time") {
      const title = text.slice(lead[0].length).replace(PUNCTUATION, "");
      return title ? { ok: true, time: leadRead.value, title } : fail("missing-title");
    }
  }
  if (trail && trailRead) {
    if ("ok" in trailRead) return trailRead;
    if (trailRead.kind === "time") {
      const title = text.slice(0, trail.index).replace(PUNCTUATION, "");
      return title ? { ok: true, time: trailRead.value, title } : fail("missing-title");
    }
  }
  return fail("missing-time");
}

export type QuickAddInput =
  { ok: true; value: TimelineInput } | { ok: false; field: "line" | "date"; message: string };

/**
 * A quick-add line on a given local date, resolved in the event's zone through the same rules as the
 * full form: a time skipped or repeated by a clock change is refused with the form's own message.
 */
export function quickAddInput(line: string, date: string, timeZone: string): QuickAddInput {
  const parsed = parseQuickAdd(line);
  if (!parsed.ok) return { ok: false, field: "line", message: parsed.message };
  if (!date) return { ok: false, field: "date", message: "Choose a date." };
  const result = parseTimelineInput(
    { title: parsed.title, date, startTime: parsed.time, status: "scheduled" },
    timeZone,
  );
  if (result.ok) return result;
  const e = result.fieldErrors;
  if (e.date) return { ok: false, field: "date", message: e.date };
  const message = e.startTime ?? e.title ?? "Check the time and try again.";
  return { ok: false, field: "line", message };
}
