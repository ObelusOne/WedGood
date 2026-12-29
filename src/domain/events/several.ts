/**
 * Adding several events at once (EVT-3, ADR-075): onboarding's "What are you hosting?" and the
 * Events page's "Add several events". Pure and framework-free. The screens, the server action and
 * the database share these limits; `create_events` re-checks every one of them in one transaction.
 */
import { isDateOnly } from "@/domain/dates/date-only";
import { EVENT_KINDS, EVENT_KIND_LABELS, type EventKind } from "./event";

/** The most events one wedding can have (`create_event` refuses the 13th with 54000). */
export const MAX_EVENTS = 12;
export const EVENT_NAME_MAX = 120;

export type EventSuggestion = { name: string; kind: EventKind };

/** Offered as chips. Anything else is typed in and saved as kind "other", such as "Golf outing". */
export const EVENT_SUGGESTIONS: readonly EventSuggestion[] = [
  { name: "Ceremony", kind: "ceremony" },
  { name: "Reception", kind: "reception" },
  { name: "Rehearsal dinner", kind: "rehearsal" },
  { name: "Welcome party", kind: "welcome" },
  { name: "Brunch", kind: "brunch" },
];

/** An event's name as it is saved: inner runs of spaces collapsed, ends trimmed (as `validateEvent`). */
export const cleanEventName = (raw: string): string => raw.replace(/\s+/g, " ").trim();

/** Two names are the same event when they match ignoring case, as the database's unique index does. */
export const eventNameKey = (raw: string): string => cleanEventName(raw).toLowerCase();

/** The kind a typed name implies: "ceremony" is a ceremony, "Golf outing" is Other. */
export function kindForEventName(raw: string): EventKind {
  const key = eventNameKey(raw);
  const suggested = EVENT_SUGGESTIONS.find((s) => s.name.toLowerCase() === key);
  if (suggested) return suggested.kind;
  const labelled = EVENT_KINDS.find(
    (k) => k !== "other" && EVENT_KIND_LABELS[k].toLowerCase() === key,
  );
  return labelled ?? "other";
}

/** One event as the create functions take it. A blank date stays unknown (null), never guessed. */
export type PlannedEvent = { name: string; kind: EventKind; localDate: string | null };

export type EventBatchInput = {
  name: string;
  kind?: string | undefined;
  localDate?: string | null;
};

export type EventBatchResult =
  | { ok: true; events: PlannedEvent[] }
  /** `date` names the event (by its key) whose date is wrong, so a screen can mark that field. */
  | { ok: false; error: string; date?: string };

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** How many more events fit beside the ones a wedding already has. */
export const eventRoom = (existing: number): number => Math.max(0, MAX_EVENTS - existing);

/** Said when a batch would pass the limit, counting the events the wedding already has. */
export function tooManyEventsMessage(existing: number, adding: number): string {
  if (existing === 0) {
    return `You can have up to ${MAX_EVENTS} events. Take ${plural(adding - MAX_EVENTS, "event")} off.`;
  }
  const room = eventRoom(existing);
  return room === 0
    ? `You already have ${MAX_EVENTS} events, the most a wedding can have.`
    : `You have ${plural(existing, "event")} already, so you can add ${room} more.`;
}

/**
 * Checks a batch of new events against each other and against the names a wedding already uses.
 * Kinds that are missing are read from the name; dates are optional. The first problem found is
 * the one reported, in the order a person would fix them: the count, then names, then dates.
 */
export function checkEventBatch(
  input: readonly EventBatchInput[],
  {
    existing = [],
    requireOne = false,
  }: { existing?: readonly string[]; requireOne?: boolean } = {},
): EventBatchResult {
  if (input.length === 0) {
    return requireOne
      ? { ok: false, error: "Choose at least one event." }
      : { ok: true, events: [] };
  }
  if (existing.length + input.length > MAX_EVENTS) {
    return { ok: false, error: tooManyEventsMessage(existing.length, input.length) };
  }

  const taken = new Map(existing.map((name) => [eventNameKey(name), cleanEventName(name)]));
  const seen = new Set<string>();
  const events: PlannedEvent[] = [];
  for (const item of input) {
    const name = cleanEventName(item.name);
    if (name === "") return { ok: false, error: "Give each event a name." };
    if (name.length > EVENT_NAME_MAX) {
      return { ok: false, error: `Event names use ${EVENT_NAME_MAX} characters or fewer.` };
    }
    const key = eventNameKey(name);
    const already = taken.get(key);
    if (already) return { ok: false, error: `You already have an event called ${already}.` };
    if (seen.has(key)) return { ok: false, error: `${name} is in the list twice.` };
    seen.add(key);

    const kindRaw = (item.kind ?? "").trim();
    const kind = kindRaw === "" ? kindForEventName(name) : kindRaw;
    if (!(EVENT_KINDS as readonly string[]).includes(kind)) {
      return { ok: false, error: "Please check the events and try again." };
    }

    const dateRaw = (item.localDate ?? "").trim();
    if (dateRaw !== "" && !isDateOnly(dateRaw)) {
      return { ok: false, error: `Use a real date for ${name}.`, date: key };
    }
    events.push({ name, kind: kind as EventKind, localDate: dateRaw === "" ? null : dateRaw });
  }
  return { ok: true, events };
}

/**
 * Reads the batch a form sent as one JSON field. Anything that is not a list of events is refused
 * as a whole rather than partly saved. More than a screen could send is refused before checking.
 */
export function readEventBatch(raw: unknown): EventBatchInput[] | null {
  if (typeof raw !== "string" || raw.trim() === "") return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!Array.isArray(parsed) || parsed.length > 50) return null;
  const out: EventBatchInput[] = [];
  for (const item of parsed) {
    if (item === null || typeof item !== "object") return null;
    const { name, kind, localDate } = item as Record<string, unknown>;
    if (typeof name !== "string") return null;
    if (kind !== undefined && typeof kind !== "string") return null;
    if (localDate !== undefined && localDate !== null && typeof localDate !== "string") return null;
    out.push({ name, kind, localDate: localDate ?? null });
  }
  return out;
}

/**
 * One chip on the picker: a suggestion, or a name the person typed. Typed names stay as chips when
 * they are turned off, so they can be turned back on. `date` is the date field's text ("" = none).
 */
export type EventPick = {
  key: string;
  name: string;
  kind: EventKind;
  on: boolean;
  date: string;
  suggested: boolean;
};

/** Said when the chips that are on already fill the room, and one more would pass the limit. */
export function eventLimitNote(existing: number): string {
  const room = eventRoom(existing);
  if (room === 0) return `You already have ${MAX_EVENTS} events, the most a wedding can have.`;
  return existing === 0
    ? `You can add up to ${MAX_EVENTS} events. Turn one off to add another.`
    : `You have ${plural(existing, "event")}, so you can add ${room} more. Turn one off to add another.`;
}

/** The suggestions, all off, leaving out any the wedding already has. */
export function startingPicks(existing: readonly string[] = []): EventPick[] {
  const taken = new Set(existing.map(eventNameKey));
  return EVENT_SUGGESTIONS.filter((s) => !taken.has(eventNameKey(s.name))).map((s) => ({
    key: eventNameKey(s.name),
    name: s.name,
    kind: s.kind,
    on: false,
    date: "",
    suggested: true,
  }));
}

type PickChange = { picks: EventPick[]; error?: string };

const onCount = (picks: readonly EventPick[]) => picks.filter((p) => p.on).length;

/** Turns a chip on or off. Turning one on past the limit is refused with the reason. */
export function togglePick(
  picks: EventPick[],
  key: string,
  existing: readonly string[] = [],
): PickChange {
  const pick = picks.find((p) => p.key === key);
  if (!pick) return { picks };
  if (!pick.on && existing.length + onCount(picks) >= MAX_EVENTS) {
    return { picks, error: eventLimitNote(existing.length) };
  }
  return { picks: picks.map((p) => (p.key === key ? { ...p, on: !p.on } : p)) };
}

/**
 * Adds a typed name, turned on. A name that is already a chip turns that chip on instead of adding
 * a second one ("ceremony" is the Ceremony suggestion); a name the wedding already uses is refused.
 */
export function addTypedPick(
  picks: EventPick[],
  raw: string,
  existing: readonly string[] = [],
): PickChange {
  const name = cleanEventName(raw);
  if (name === "") return { picks, error: "Type the event's name first." };
  if (name.length > EVENT_NAME_MAX) {
    return { picks, error: `Use ${EVENT_NAME_MAX} characters or fewer.` };
  }
  const key = eventNameKey(name);
  const taken = existing.find((n) => eventNameKey(n) === key);
  if (taken) return { picks, error: `You already have an event called ${cleanEventName(taken)}.` };
  const match = picks.find((p) => p.key === key);
  if (match?.on) return { picks, error: `${match.name} is already on your list.` };
  if (existing.length + onCount(picks) >= MAX_EVENTS) {
    return { picks, error: eventLimitNote(existing.length) };
  }
  if (match) return { picks: picks.map((p) => (p.key === key ? { ...p, on: true } : p)) };
  return {
    picks: [
      ...picks,
      { key, name, kind: kindForEventName(name), on: true, date: "", suggested: false },
    ],
  };
}

/** The chips that are on, as the create functions take them. */
export function pickedEvents(picks: readonly EventPick[]): EventBatchInput[] {
  return picks
    .filter((p) => p.on)
    .map((p) => ({ name: p.name, kind: p.kind, localDate: p.date === "" ? null : p.date }));
}
