import {
  daysBetween,
  formatDateOnly,
  parseDateOnly,
  type DateOnly,
} from "@/domain/dates/date-only";
import { canChoose, canHold, isActiveStage, type PipelineStage } from "@/domain/proposals/stages";
import { guestLimit } from "@/domain/venues/capacity";

/**
 * What the head of a venue or vendor record keeps in view on every section (RD-04A,
 * docs/04-UX-FLOWS.md "Action placement": name, stage, date or hold conflict and the relevant next
 * action). Pure, so the header and its tests read the same rules.
 */

/** How many days ahead a courtesy hold is called out as ending (the same as reminders). */
const HOLD_SOON_DAYS = 7;

export type RecordAlert = {
  key: "hold" | "capacity" | "limits" | "date" | "location";
  tone: "pending" | "danger";
  text: string;
};

const mediumDate = (d: string) =>
  formatDateOnly(parseDateOnly(d), "en-US", { month: "short", day: "numeric", year: "numeric" });

/**
 * Where a courtesy hold stands today: "Held until", "Hold ends in N days", "Hold ends today" or
 * "Hold ended". Null without a hold, or at a stage that can't hold a date. Shared by the record's
 * header and My team, so a passed hold never reads as current anywhere.
 */
export function holdAlert(input: {
  stage: PipelineStage;
  today: DateOnly;
  heldUntil: string | null;
}): RecordAlert | null {
  if (!input.heldUntil || !canHold(input.stage)) return null;
  const days = daysBetween(input.today, parseDateOnly(input.heldUntil));
  const on = mediumDate(input.heldUntil);
  if (days < 0) return { key: "hold", tone: "danger", text: `Hold ended ${on}` };
  if (days === 0) return { key: "hold", tone: "danger", text: "Hold ends today" };
  if (days <= HOLD_SOON_DAYS)
    return {
      key: "hold",
      tone: "pending",
      text: `Hold ends in ${days} ${days === 1 ? "day" : "days"}, ${on}`,
    };
  return { key: "hold", tone: "pending", text: `Held until ${on}` };
}

/**
 * Warnings about this record, most urgent first. A courtesy hold is a date they keep for you, never
 * a booking. Capacity uses the headcount (the guest target, or the guest list of the event held there, the same number the lists' Capacity check uses) against the lower of the seats and the most guests allowed, and says nothing when either
 * side is unknown. Seats above the guest limit are called out, inside the capacity warning when it
 * falls short, so one figure gets checked. Urgent (danger) warnings come first.
 * Passed and cancelled records raise nothing but a location to check.
 */
export function recordAlerts(input: {
  kind: "venue" | "vendor";
  stage: PipelineStage;
  today: DateOnly;
  heldUntil: string | null;
  /** The headcount: the guest target, or an event's guest list when `eventListName` is set. */
  targetGuestCount: number | null;
  /** Set when the headcount is an event's guest list (ADR-076), so the warning names it. */
  eventListName?: string | undefined;
  seatedCapacity: number | null;
  maxGuests: number | null;
  /** True or false only when free dates are saved and the wedding has a date. */
  weddingDateFree: boolean | null;
  weddingDate: string | null;
  /** The saved address needs checking. */
  checkLocation: boolean;
}): RecordAlert[] {
  const alerts: RecordAlert[] = [];
  const active = isActiveStage(input.stage);
  const hold = holdAlert(input);
  if (hold) alerts.push(hold);
  const target = input.targetGuestCount;
  // The lower of the seats and the most guests allowed is the limit (ADR-036 amendment).
  const { limit, source, conflict } = guestLimit(input);
  const short =
    active &&
    input.kind === "venue" &&
    target !== null &&
    target > 0 &&
    limit !== null &&
    limit < target;
  if (short) {
    // One warning for one problem: when the seats exceed the guest limit too, it says so here.
    // The headcount is named: your guests (the target) or the people on the event's list.
    const than =
      input.eventListName !== undefined
        ? `the ${target} on the guest list for ${input.eventListName}`
        : `your ${target} guests`;
    alerts.push({
      key: "capacity",
      tone: "danger",
      text:
        source === "max"
          ? conflict
            ? `Holds up to ${limit} (seats ${input.seatedCapacity}), fewer than ${than}`
            : `Holds up to ${limit}, fewer than ${than}`
          : `Seats ${limit}, fewer than ${than}`,
    });
  } else if (active && input.kind === "venue" && conflict) {
    alerts.push({
      key: "limits",
      tone: "pending",
      text: `Seats ${input.seatedCapacity} but allows up to ${input.maxGuests} guests`,
    });
  }
  if (
    active &&
    input.stage !== "booked" &&
    input.weddingDateFree === false &&
    input.weddingDate !== null
  ) {
    alerts.push({
      key: "date",
      tone: "pending",
      text: `${mediumDate(input.weddingDate)} isn't one of their free dates`,
    });
  }
  if (input.checkLocation)
    alerts.push({ key: "location", tone: "pending", text: "Check location" });
  // Most urgent first: anything in danger before the rest, each group in the order above.
  return [
    ...alerts.filter((a) => a.tone === "danger"),
    ...alerts.filter((a) => a.tone !== "danger"),
  ];
}

export type RecordNextAction =
  | { kind: "booking"; label: string; bookingId: string }
  | { kind: "cancelled-booking"; label: string; bookingId: string }
  | { kind: "record-booking"; label: string }
  | { kind: "add-quote"; label: string }
  | { kind: "choose"; label: string };

/**
 * The one next step the head of the record offers, or none (a viewer with nothing booked, or a
 * passed record). A recorded booking leads to its payments. Chosen leads to recording the booking
 * once signed. Otherwise a record with no quote asks for one, and one with quotes can be chosen.
 * Choosing is never booking, and nothing here books, pays or sends anything.
 */
export function recordNextAction(input: {
  stage: PipelineStage;
  canManage: boolean;
  /** May record a booking here (budget and vendor access, no active booking, an open stage). */
  canBook: boolean;
  activeBookingId: string | null;
  cancelledBookingId: string | null;
  quoteCount: number;
}): RecordNextAction | null {
  if (input.activeBookingId)
    return {
      kind: "booking",
      label: "See the booking and payments",
      bookingId: input.activeBookingId,
    };
  if (input.cancelledBookingId)
    return {
      kind: "cancelled-booking",
      label: "See the cancelled booking",
      bookingId: input.cancelledBookingId,
    };
  if (input.stage === "chosen" && input.canBook)
    return { kind: "record-booking", label: "Record the booking" };
  if (!input.canManage || input.stage === "declined" || !canChoose(input.stage)) return null;
  if (input.quoteCount === 0) return { kind: "add-quote", label: "Add a quote" };
  if (input.stage !== "chosen") return { kind: "choose", label: "Mark as chosen" };
  return null;
}
