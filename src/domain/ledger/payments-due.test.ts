import { describe, expect, it } from "vitest";
import { parseDateOnly as d } from "@/domain/dates/date-only";
import { paymentsDue, type DueRow } from "./payments-due";

const row = (over: Partial<DueRow> & Pick<DueRow, "id" | "dueOn">): DueRow => ({
  commitmentId: "c1",
  bookingTitle: "Garden House",
  label: null,
  outstandingMinor: 100_000,
  overdue: false,
  ...over,
});

describe("paymentsDue", () => {
  it("is empty without uncovered rows", () => {
    expect(paymentsDue([row({ id: "a", dueOn: d("2027-01-01"), outstandingMinor: 0 })])).toEqual({
      next: null,
      following: [],
      count: 0,
      overdueCount: 0,
      overdueMinor: 0,
    });
  });

  it("leads with the earliest past-due payment, then upcoming ones by date", () => {
    const due = paymentsDue([
      row({ id: "up2", dueOn: d("2027-03-01") }),
      row({ id: "late", dueOn: d("2026-12-01"), overdue: true, outstandingMinor: 50_000 }),
      row({ id: "up1", dueOn: d("2027-01-15") }),
      row({ id: "later", dueOn: d("2026-12-10"), overdue: true, outstandingMinor: 25_000 }),
      row({ id: "up3", dueOn: d("2027-04-01") }),
    ]);
    expect(due.next?.id).toBe("late");
    expect(due.following.map((r) => r.id)).toEqual(["later", "up1"]);
    expect(due.count).toBe(5);
    expect(due.overdueCount).toBe(2);
    expect(due.overdueMinor).toBe(75_000);
  });

  it("breaks ties on the same date by booking name, then id", () => {
    const due = paymentsDue(
      [
        row({ id: "b", dueOn: d("2027-01-01"), bookingTitle: "Photographer" }),
        row({ id: "a", dueOn: d("2027-01-01"), bookingTitle: "Florist" }),
        row({ id: "c", dueOn: d("2027-01-01"), bookingTitle: "Florist" }),
      ],
      5,
    );
    expect([due.next?.id, ...due.following.map((r) => r.id)]).toEqual(["a", "c", "b"]);
  });

  it("returns only as many follow-ups as asked", () => {
    const rows = ["1", "2", "3", "4"].map((n) => row({ id: n, dueOn: d(`2027-0${n}-01`) }));
    expect(paymentsDue(rows, 0).following).toEqual([]);
    expect(paymentsDue(rows).following).toHaveLength(2);
  });
});
