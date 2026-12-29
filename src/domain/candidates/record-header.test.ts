import { describe, expect, it } from "vitest";
import { parseDateOnly } from "@/domain/dates/date-only";
import { holdAlert, recordAlerts, recordNextAction } from "./record-header";

const base = {
  kind: "venue" as const,
  stage: "considering" as const,
  today: parseDateOnly("2027-03-10"),
  heldUntil: null,
  targetGuestCount: 120,
  seatedCapacity: null,
  maxGuests: null,
  weddingDateFree: null,
  weddingDate: "2027-06-12",
  checkLocation: false,
};
const texts = (input: Partial<Parameters<typeof recordAlerts>[0]>) =>
  recordAlerts({ ...base, ...input }).map((a) => `${a.tone}: ${a.text}`);

describe("record alerts (RD-04A)", () => {
  it("says nothing without a conflict", () => {
    expect(texts({})).toEqual([]);
  });

  it("names a hold, one ending soon, ending today and one that has ended", () => {
    expect(texts({ heldUntil: "2027-04-30" })).toEqual(["pending: Held until Apr 30, 2027"]);
    expect(texts({ heldUntil: "2027-03-11" })).toEqual([
      "pending: Hold ends in 1 day, Mar 11, 2027",
    ]);
    expect(texts({ heldUntil: "2027-03-10" })).toEqual(["danger: Hold ends today"]);
    expect(texts({ heldUntil: "2027-03-01" })).toEqual(["danger: Hold ended Mar 1, 2027"]);
    // No hold is shown once it is booked or passed.
    expect(texts({ heldUntil: "2027-03-01", stage: "booked" })).toEqual([]);
    expect(texts({ heldUntil: "2027-03-01", stage: "declined" })).toEqual([]);
  });

  it("gives My team the same hold state on its own (RD-04B)", () => {
    const today = parseDateOnly("2027-03-10");
    expect(holdAlert({ stage: "chosen", today, heldUntil: "2027-03-01" })?.text).toBe(
      "Hold ended Mar 1, 2027",
    );
    expect(holdAlert({ stage: "chosen", today, heldUntil: "2027-04-30" })?.text).toBe(
      "Held until Apr 30, 2027",
    );
    expect(holdAlert({ stage: "chosen", today, heldUntil: null })).toBeNull();
    expect(holdAlert({ stage: "booked", today, heldUntil: "2027-04-30" })).toBeNull();
  });

  it("names the event's list when the headcount comes from it (ADR-076)", () => {
    const final = { eventListName: "Reception", targetGuestCount: 84 };
    expect(texts({ ...final, seatedCapacity: 80 })).toEqual([
      "danger: Seats 80, fewer than the 84 on the guest list for Reception",
    ]);
    expect(texts({ ...final, maxGuests: 70 })).toEqual([
      "danger: Holds up to 70, fewer than the 84 on the guest list for Reception",
    ]);
    expect(texts({ ...final, seatedCapacity: 130, maxGuests: 70 })).toEqual([
      "danger: Holds up to 70 (seats 130), fewer than the 84 on the guest list for Reception",
    ]);
    // Fitting, or not known, says nothing, whichever the source.
    expect(texts({ ...final, seatedCapacity: 84 })).toEqual([]);
    expect(texts({ ...final })).toEqual([]);
  });

  it("flags capacity under the guest target, exactly at it fits, unknown says nothing", () => {
    expect(texts({ seatedCapacity: 100 })).toEqual([
      "danger: Seats 100, fewer than your 120 guests",
    ]);
    expect(texts({ seatedCapacity: 120 })).toEqual([]);
    expect(texts({ maxGuests: 90 })).toEqual([
      "danger: Holds up to 90, fewer than your 120 guests",
    ]);
    // The lower of the two is the limit, and seats above the guest limit are a conflict to check.
    expect(texts({ seatedCapacity: 130, maxGuests: 90 })).toEqual([
      "danger: Holds up to 90 (seats 130), fewer than your 120 guests",
    ]);
    expect(texts({ seatedCapacity: 100, maxGuests: 500 })).toEqual([
      "danger: Seats 100, fewer than your 120 guests",
    ]);
    expect(texts({ seatedCapacity: 200, maxGuests: 150 })).toEqual([
      "pending: Seats 200 but allows up to 150 guests",
    ]);
    expect(texts({ seatedCapacity: 200, maxGuests: 150, stage: "declined" })).toEqual([]);
    expect(texts({ seatedCapacity: 100, targetGuestCount: null })).toEqual([]);
    expect(texts({ seatedCapacity: 100, kind: "vendor" })).toEqual([]);
    expect(texts({ seatedCapacity: 100, stage: "declined" })).toEqual([]);
  });

  it("flags the wedding date missing from their free dates, and a location to check", () => {
    expect(texts({ weddingDateFree: false })).toEqual([
      "pending: Jun 12, 2027 isn't one of their free dates",
    ]);
    expect(texts({ weddingDateFree: true })).toEqual([]);
    expect(texts({ weddingDateFree: false, stage: "booked" })).toEqual([]);
    expect(texts({ checkLocation: true, stage: "declined" })).toEqual(["pending: Check location"]);
  });

  it("orders hold, capacity, limits, date, location, urgent ones first", () => {
    expect(
      recordAlerts({
        ...base,
        heldUntil: "2027-03-01",
        seatedCapacity: 10,
        weddingDateFree: false,
        checkLocation: true,
      }).map((a) => a.key),
    ).toEqual(["hold", "capacity", "date", "location"]);
    // A hold that is fine for now (pending) waits behind a capacity shortfall (danger).
    expect(
      recordAlerts({
        ...base,
        heldUntil: "2099-03-01",
        seatedCapacity: 200,
        maxGuests: 100,
        targetGuestCount: 80,
      }).map((a) => `${a.tone}:${a.key}`),
    ).toEqual(["pending:hold", "pending:limits"]);
    expect(
      recordAlerts({ ...base, heldUntil: "2099-03-01", seatedCapacity: 10 }).map((a) => a.key),
    ).toEqual(["capacity", "hold"]);
  });
});

const next = (input: Partial<Parameters<typeof recordNextAction>[0]>) =>
  recordNextAction({
    stage: "saved",
    canManage: true,
    canBook: true,
    activeBookingId: null,
    cancelledBookingId: null,
    quoteCount: 0,
    ...input,
  });

describe("record next action (RD-04A)", () => {
  it("leads a booked record to its payments, for any member", () => {
    expect(
      next({ stage: "booked", activeBookingId: "b1", canManage: false, canBook: false }),
    ).toEqual({ kind: "booking", label: "See the booking and payments", bookingId: "b1" });
    expect(next({ stage: "cancelled", cancelledBookingId: "b2", canBook: false })).toMatchObject({
      kind: "cancelled-booking",
    });
  });

  it("asks for a quote, then a choice, then the booking", () => {
    expect(next({})?.kind).toBe("add-quote");
    expect(next({ quoteCount: 1 })?.kind).toBe("choose");
    expect(next({ quoteCount: 1, stage: "chosen" })?.kind).toBe("record-booking");
  });

  it("chosen without budget access has no next step, never a booking", () => {
    expect(next({ quoteCount: 1, stage: "chosen", canBook: false })).toBeNull();
  });

  it("offers nothing to a viewer or on a passed record", () => {
    expect(next({ canManage: false, canBook: false, quoteCount: 2 })).toBeNull();
    expect(next({ stage: "declined", quoteCount: 2 })).toBeNull();
  });
});
