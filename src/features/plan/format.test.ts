import { describe, expect, it } from "vitest";
import { parseDateOnly } from "@/domain/dates/date-only";
import { isOverdue, taskDateStanding } from "./format";

const today = parseDateOnly("2027-03-10");

describe("isOverdue", () => {
  it("is true only for an open task dated before today", () => {
    expect(isOverdue("2027-03-09", today)).toBe(true);
    expect(isOverdue("2020-01-01", today)).toBe(true);
  });

  it("is false for today, the future, and undated tasks (unknown is not overdue)", () => {
    expect(isOverdue("2027-03-10", today)).toBe(false);
    expect(isOverdue("2027-03-11", today)).toBe(false);
    expect(isOverdue(null, today)).toBe(false);
  });

  it("is false once the task is done", () => {
    expect(isOverdue("2027-03-09", today, true)).toBe(false);
  });
});

describe("taskDateStanding", () => {
  it("is red only for a fixed deadline that has passed", () => {
    expect(taskDateStanding("overdue", "2027-03-09", today)).toEqual({
      label: "Overdue since Mar 9, 2027",
      tone: "danger",
    });
  });

  it("is the pending tone for a suggested date that slipped", () => {
    expect(taskDateStanding("pastSuggested", "2027-03-09", today)).toEqual({
      label: "Past suggested date, Mar 9, 2027",
      tone: "pending",
    });
  });

  it("is calm for a late task that looks done", () => {
    expect(taskDateStanding("overdue", "2027-03-09", today, false, true)).toEqual({
      label: "Date was Mar 9, 2027",
      tone: "calm",
    });
    expect(taskDateStanding("pastSuggested", "2027-03-09", today, false, true).tone).toBe("calm");
  });

  it("is calm for Catch up, upcoming, undated and done tasks", () => {
    expect(taskDateStanding("catchUp", "2026-01-05", today)).toEqual({
      label: "Suggested for Jan 5, 2026",
      tone: "calm",
    });
    expect(taskDateStanding("upcoming", "2027-03-11", today).tone).toBe("calm");
    expect(taskDateStanding("unscheduled", null, today)).toEqual({
      label: "No date yet",
      tone: "calm",
    });
    expect(taskDateStanding("done", "2027-03-01", today, true).tone).toBe("calm");
  });
});
