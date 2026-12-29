/**
 * Bulk edits on the guest list (ADR-071). Pure: decides, for each ticked guest, whether an action
 * changes them, leaves them as they are, or must skip them and why. The database function
 * `bulk_update_guests` applies the same rules inside one transaction; an integration test keeps
 * the two in step.
 *
 * Guest fields (household, adult or child, tags, remove from wedding) apply to anyone on the list.
 * Reply and meal belong to one event, so they need the event chosen in "Show replies for": a guest
 * not invited to it is skipped, and a meal is only set for someone attending. Reply and meal
 * changes are the couple answering on a guest's behalf, so they carry a reason, like "Change an
 * answer" does for one guest. A decline clears the meal and keeps any seat (ADR-070).
 */
import type { RsvpStatus } from "./rsvp";
import { GUEST_LIMITS, type AgeGroup } from "./import";
import { PRIORITY_LABELS, isPriority, type Priority } from "./priority";

/** The most guests one bulk change may touch. */
export const GUEST_BULK_MAX = 500;
/** Reasons on a reply or meal change, as for one guest (override_rsvp_response). */
export const BULK_REASON_MAX = 200;

export type GuestBulkAction =
  /** A household by name (an unknown name creates it); null takes them out of their household. */
  | { type: "household"; name: string | null }
  | { type: "age"; age: AgeGroup | null }
  /** A priority tier (ADR-073); null clears it. */
  | { type: "priority"; priority: Priority | null }
  /** One of the wedding's sides (ADR-077); null clears it. */
  | { type: "side"; sideId: string | null }
  | { type: "wedding_party"; inParty: boolean }
  | { type: "tag_add"; tag: string }
  | { type: "tag_remove"; tag: string }
  | { type: "remove" }
  | { type: "reply"; status: RsvpStatus }
  /** A meal option of the chosen event; null clears the choice. */
  | { type: "meal"; mealOptionId: string | null };

export type GuestBulkActionType = GuestBulkAction["type"];

/** Reply and meal changes need an event and a reason; the others need neither. */
export const isEventAction = (type: GuestBulkActionType) => type === "reply" || type === "meal";

export type GuestBulkItem = {
  id: string;
  name: string;
  version: number;
  householdName: string | null;
  ageGroup: AgeGroup | null;
  tags: readonly string[];
  /** Priority tier (ADR-073). Omitted reads as not set. */
  priority?: Priority | null;
  /** The guest's side (ADR-077). Omitted reads as none. */
  sideId?: string | null;
  /** In the wedding party (ADR-077). Omitted reads as no. */
  weddingParty?: boolean;
  /** The events whose guest list they are on, by event id: true with a link (ADR-075). */
  onEvents?: Readonly<Record<string, boolean>> | undefined;
  /**
   * The guest's response to the chosen event: null when not invited to it, undefined when no event
   * is chosen. The status and meal also go to the database as what the person saw, so a reply that
   * moved since makes the whole change stop instead of overwriting it.
   */
  reply?: { status: RsvpStatus; mealOptionId: string | null } | null | undefined;
};

export type GuestBulkPlan = {
  change: GuestBulkItem[];
  /** Already as asked; nothing to write. */
  unchanged: GuestBulkItem[];
  skipped: { item: GuestBulkItem; reason: string }[];
};

const clean = (v: string) => v.replace(/\s+/g, " ").trim();
const same = (a: string | null, b: string | null) =>
  (a ?? "").toLowerCase() === (b ?? "").toLowerCase();

/** Reads an action from form values; null when malformed. */
export function parseGuestBulkAction(type: unknown, value: unknown): GuestBulkAction | null {
  const text = typeof value === "string" ? clean(value) : "";
  switch (type) {
    case "household":
      return text.length <= GUEST_LIMITS.household
        ? { type: "household", name: text === "" ? null : text }
        : null;
    case "age":
      return text === "adult" || text === "child" || text === ""
        ? { type: "age", age: text === "" ? null : text }
        : null;
    case "priority":
      return text === "" || isPriority(text)
        ? { type: "priority", priority: text === "" ? null : text }
        : null;
    case "side":
      return text === "" || /^[0-9a-f-]{36}$/i.test(text)
        ? { type: "side", sideId: text === "" ? null : text.toLowerCase() }
        : null;
    case "wedding_party":
      return text === "true" || text === "false"
        ? { type: "wedding_party", inParty: text === "true" }
        : null;
    case "tag_add":
    case "tag_remove":
      return text !== "" && text.length <= GUEST_LIMITS.tag && !/[;,|]/.test(text)
        ? { type, tag: text }
        : null;
    case "remove":
      return { type: "remove" };
    case "reply":
      return text === "accepted" || text === "declined" || text === "pending"
        ? { type: "reply", status: text }
        : null;
    case "meal":
      return text === "" || /^[0-9a-f-]{36}$/i.test(text)
        ? { type: "meal", mealOptionId: text === "" ? null : text.toLowerCase() }
        : null;
    default:
      return null;
  }
}

/** Reads the reason a reply or meal change needs; an error message when it is missing or long. */
export function checkBulkReason(
  raw: unknown,
): { ok: true; reason: string } | { ok: false; error: string } {
  const reason = typeof raw === "string" ? clean(raw) : "";
  if (reason === "") return { ok: false, error: "Say why you are changing these answers." };
  if (reason.length > BULK_REASON_MAX)
    return { ok: false, error: `Use ${BULK_REASON_MAX} characters or fewer.` };
  return { ok: true, reason };
}

export const NOT_INVITED = "Not invited to this event.";
const NO_MEAL_WAITING = "Waiting for a reply, so no meal yet.";
const NO_MEAL_DECLINED = "Not attending, so no meal.";
const TAGS_FULL = `Already has ${GUEST_LIMITS.tags} tags.`;

/**
 * What one action does to each guest. `activeMeals` are the chosen event's meal options that can
 * still be picked; a meal change to any other is skipped for everyone.
 */
export function planGuestBulk(
  items: readonly GuestBulkItem[],
  action: GuestBulkAction,
  activeMeals: ReadonlySet<string> = new Set(),
): GuestBulkPlan {
  const plan: GuestBulkPlan = { change: [], unchanged: [], skipped: [] };
  const skip = (item: GuestBulkItem, reason: string) => plan.skipped.push({ item, reason });
  for (const item of items) {
    switch (action.type) {
      case "household":
        if (same(item.householdName, action.name)) plan.unchanged.push(item);
        else plan.change.push(item);
        break;
      case "age":
        if (item.ageGroup === action.age) plan.unchanged.push(item);
        else plan.change.push(item);
        break;
      case "priority":
        if ((item.priority ?? null) === action.priority) plan.unchanged.push(item);
        else plan.change.push(item);
        break;
      case "side":
        if ((item.sideId ?? null) === action.sideId) plan.unchanged.push(item);
        else plan.change.push(item);
        break;
      case "wedding_party":
        if ((item.weddingParty ?? false) === action.inParty) plan.unchanged.push(item);
        else plan.change.push(item);
        break;
      case "tag_add": {
        const has = item.tags.some((t) => same(t, action.tag));
        if (has) plan.unchanged.push(item);
        else if (item.tags.length >= GUEST_LIMITS.tags) skip(item, TAGS_FULL);
        else plan.change.push(item);
        break;
      }
      case "tag_remove":
        if (item.tags.some((t) => same(t, action.tag))) plan.change.push(item);
        else plan.unchanged.push(item);
        break;
      case "remove":
        plan.change.push(item);
        break;
      case "reply":
        if (!item.reply) skip(item, NOT_INVITED);
        else if (item.reply.status === action.status) plan.unchanged.push(item);
        else plan.change.push(item);
        break;
      case "meal":
        if (!item.reply) skip(item, NOT_INVITED);
        else if (item.reply.status === "pending") skip(item, NO_MEAL_WAITING);
        else if (item.reply.status === "declined") skip(item, NO_MEAL_DECLINED);
        else if (item.reply.mealOptionId === action.mealOptionId) plan.unchanged.push(item);
        else if (action.mealOptionId !== null && !activeMeals.has(action.mealOptionId))
          skip(item, "That meal is no longer offered.");
        else plan.change.push(item);
        break;
    }
  }
  return plan;
}

const STATUS_WORDS: Record<RsvpStatus, string> = {
  accepted: "Attending",
  declined: "Not attending",
  pending: "Waiting",
};

/** "Move to The Parkers", "Mark as attending", for the confirm button. */
export function describeGuestBulkAction(
  action: GuestBulkAction,
  mealName: (id: string) => string = () => "the chosen meal",
  sideName: (id: string) => string = () => "the chosen side",
): string {
  switch (action.type) {
    case "household":
      return action.name ? `Move to ${action.name}` : "Take out of their household";
    case "age":
      return action.age === "adult"
        ? "Mark as adults"
        : action.age === "child"
          ? "Mark as children"
          : "Clear adult or child";
    case "priority":
      return action.priority ? `Set to ${PRIORITY_LABELS[action.priority]}` : "Clear the priority";
    case "side":
      return action.sideId ? `Set side to ${sideName(action.sideId)}` : "Clear the side";
    case "wedding_party":
      return action.inParty ? "Add to the wedding party" : "Take out of the wedding party";
    case "tag_add":
      return `Add the tag ${action.tag}`;
    case "tag_remove":
      return `Remove the tag ${action.tag}`;
    case "remove":
      return "Remove from the wedding";
    case "reply":
      return `Mark as ${STATUS_WORDS[action.status].toLowerCase()}`;
    case "meal":
      return action.mealOptionId
        ? `Set meal to ${mealName(action.mealOptionId)}`
        : "Clear the meal";
  }
}

const guests = (n: number) => `${n} ${n === 1 ? "guest" : "guests"}`;

function doneSentence(action: GuestBulkAction, n: string): string {
  switch (action.type) {
    case "household":
      return action.name ? `Moved ${n} to ${action.name}.` : `Took ${n} out of their household.`;
    case "age":
      return `Updated adult or child for ${n}.`;
    case "priority":
      return action.priority
        ? `Set ${n} to ${PRIORITY_LABELS[action.priority]}.`
        : `Cleared the priority for ${n}.`;
    case "side":
      return action.sideId ? `Set the side for ${n}.` : `Cleared the side for ${n}.`;
    case "wedding_party":
      return action.inParty
        ? `Added ${n} to the wedding party.`
        : `Took ${n} out of the wedding party.`;
    case "tag_add":
      return `Added the tag ${action.tag} to ${n}.`;
    case "tag_remove":
      return `Removed the tag ${action.tag} from ${n}.`;
    case "remove":
      return `Removed ${n} from the wedding.`;
    case "reply":
      return `Marked ${n} as ${STATUS_WORDS[action.status].toLowerCase()}.`;
    case "meal":
      return `Updated the meal for ${n}.`;
  }
}

/** Result sentence: "Moved 4 guests to The Parkers. 1 already matched." */
export function guestBulkResultMessage(
  action: GuestBulkAction,
  counts: { changed: number; unchanged: number; skipped: number },
): string {
  const done =
    counts.changed === 0
      ? "Nothing needed changing."
      : doneSentence(action, guests(counts.changed));
  const extras = [
    counts.unchanged > 0 ? `${counts.unchanged} already matched` : null,
    counts.skipped > 0 ? `${counts.skipped} skipped` : null,
  ].filter(Boolean);
  return extras.length ? `${done} ${extras.join(", ")}.` : done;
}

/** What the database is sent per guest: id, version, and for reply and meal what was seen. */
export function bulkPayload(items: readonly GuestBulkItem[], type: GuestBulkActionType) {
  return items.map((i) =>
    isEventAction(type)
      ? {
          id: i.id,
          version: i.version,
          status: i.reply?.status ?? null,
          meal: i.reply?.mealOptionId ?? null,
        }
      : { id: i.id, version: i.version },
  );
}
