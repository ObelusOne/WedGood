import { describe, expect, it } from "vitest";
import { addDays, parseDateOnly } from "@/domain/dates/date-only";
import { parseTaskInput } from "./input";
import {
  previewReschedule,
  relativeDueDate,
  reviewIsCurrent,
  type ScheduledTask,
} from "./schedule";
import {
  bucketFor,
  groupByMonth,
  groupTasks,
  nextSteps,
  pastDateCount,
  progress,
  progressShares,
  type SummaryTask,
} from "./summary";
import { CHECKLIST_TEMPLATE, MAX_OFFSET_DAYS, PHASES } from "./templates";

describe("addDays", () => {
  it("crosses month, year and leap-day boundaries without host-zone drift", () => {
    expect(addDays(parseDateOnly("2027-03-01"), -1)).toBe("2027-02-28");
    expect(addDays(parseDateOnly("2028-03-01"), -1)).toBe("2028-02-29");
    expect(addDays(parseDateOnly("2027-12-31"), 1)).toBe("2028-01-01");
    expect(addDays(parseDateOnly("2027-06-15"), 0)).toBe("2027-06-15");
  });
  it("rejects fractional days", () => {
    expect(() => addDays(parseDateOnly("2027-06-15"), 1.5)).toThrow(RangeError);
  });
});

describe("checklist template", () => {
  it("has unique stable keys, bounded offsets and known phases", () => {
    const keys = CHECKLIST_TEMPLATE.map((t) => t.key);
    expect(new Set(keys).size).toBe(keys.length);
    const phases = new Set(PHASES.map((p) => p.key));
    for (const t of CHECKLIST_TEMPLATE) {
      expect(t.key).toMatch(/^[a-z0-9-]{1,64}$/);
      expect(phases.has(t.phase)).toBe(true);
      expect(Math.abs(t.offsetDays)).toBeLessThanOrEqual(MAX_OFFSET_DAYS);
      expect(t.title.length).toBeGreaterThan(0);
    }
  });
  it("is ordered from earliest to latest", () => {
    const offsets = CHECKLIST_TEMPLATE.map((t) => t.offsetDays);
    expect([...offsets].sort((a, b) => a - b)).toEqual(offsets);
  });
});

describe("relativeDueDate", () => {
  it("is unscheduled when the wedding date is unknown", () => {
    expect(relativeDueDate(null, -30)).toBeNull();
  });
  it("counts back from the wedding date", () => {
    expect(relativeDueDate("2027-06-12", -30)).toBe("2027-05-13");
  });
});

function task(over: Partial<ScheduledTask>): ScheduledTask {
  return {
    id: "t",
    title: "T",
    status: "open",
    dateKind: "relative",
    offsetDays: -30,
    dueDate: "2027-05-13",
    version: 1,
    ...over,
  };
}

describe("previewReschedule (T13)", () => {
  it("moves open relative tasks and leaves fixed and completed tasks alone", () => {
    const p = previewReschedule("2027-07-12", [
      task({ id: "a" }),
      task({ id: "fixed", dateKind: "fixed", offsetDays: null, dueDate: "2027-05-13" }),
      task({ id: "done", status: "done" }),
    ]);
    expect(p.moves.map((m) => [m.task.id, m.from, m.to])).toEqual([
      ["a", "2027-05-13", "2027-06-12"],
    ]);
    expect(p.unchanged).toEqual({ fixed: 1, completed: 1, alreadyCurrent: 0 });
  });
  it("reports tasks already on the right date as unchanged", () => {
    const p = previewReschedule("2027-06-12", [task({})]);
    expect(p.moves).toEqual([]);
    expect(p.unchanged.alreadyCurrent).toBe(1);
  });
  it("proposes dates for unscheduled tasks once a date is set, and unschedules when cleared", () => {
    const set = previewReschedule("2027-06-12", [task({ dueDate: null })]);
    expect(set.moves[0]?.to).toBe("2027-05-13");
    const cleared = previewReschedule(null, [task({})]);
    expect(cleared.moves[0]?.to).toBeNull();
  });
  it("lists open fixed deadlines that stay put, by date, apart from the moves (RD-03C)", () => {
    const fixed = (id: string, dueDate: string | null, status: "open" | "done" = "open") =>
      task({ id, dateKind: "fixed", offsetDays: null, dueDate, status });
    const p = previewReschedule("2027-07-12", [
      fixed("late", "2027-03-01"),
      task({ id: "a" }),
      fixed("early", "2027-02-01"),
      fixed("undated", null),
      fixed("closed", "2027-01-01", "done"),
    ]);
    expect(p.kept.map((t) => t.id)).toEqual(["early", "late"]);
    expect(p.moves.map((m) => m.task.id)).toEqual(["a"]);
    expect(p.unchanged.fixed).toBe(4);
  });
});

function s(over: Partial<SummaryTask>): SummaryTask {
  return { id: "x", title: "X", status: "open", dueDate: null, order: 0, ...over };
}
const today = parseDateOnly("2027-01-10");

describe("task summary", () => {
  it("buckets by status and date; undated is never overdue", () => {
    expect(bucketFor(s({ dueDate: "2027-01-09" }), today)).toBe("overdue");
    expect(bucketFor(s({ dueDate: "2027-01-10" }), today)).toBe("upcoming");
    expect(bucketFor(s({ dueDate: null }), today)).toBe("unscheduled");
    expect(bucketFor(s({ status: "done", dueDate: "2020-01-01" }), today)).toBe("done");
  });
  it("orders next steps: overdue, then soonest, then undated in template order", () => {
    const tasks = [
      s({ id: "u2", order: 2 }),
      s({ id: "later", dueDate: "2027-03-01" }),
      s({ id: "late", dueDate: "2026-12-01" }),
      s({ id: "u1", order: 1 }),
      s({ id: "soon", dueDate: "2027-01-20" }),
      s({ id: "d", status: "done" }),
    ];
    expect(nextSteps(tasks, today, 10).map((t) => t.id)).toEqual([
      "late",
      "soon",
      "later",
      "u1",
      "u2",
    ]);
    expect(nextSteps(tasks, today, 3)).toHaveLength(3);
    expect(nextSteps(tasks, today, 0)).toEqual([]);
  });
  it("counts progress", () => {
    expect(progress([s({ status: "done" }), s({}), s({})])).toEqual({ done: 1, total: 3 });
    expect(progress([])).toEqual({ done: 0, total: 0 });
  });
  it("groups every task exactly once", () => {
    const g = groupTasks(
      [s({ id: "a" }), s({ id: "b", status: "done" }), s({ id: "c", dueDate: "2027-02-01" })],
      today,
    );
    expect(Object.values(g).flat()).toHaveLength(3);
  });
});

describe("parseTaskInput", () => {
  it("trims, nulls blanks and accepts a valid date", () => {
    expect(parseTaskInput({ title: "  Call florist ", notes: " ", dueDate: "" })).toEqual({
      ok: true,
      value: { title: "Call florist", notes: null, dueDate: null },
    });
    expect(parseTaskInput({ title: "A", dueDate: "2027-02-28" })).toMatchObject({ ok: true });
  });
  it("reports field errors", () => {
    const r = parseTaskInput({ title: " ", dueDate: "2027-02-30", notes: "x".repeat(2001) });
    expect(r).toEqual({
      ok: false,
      errors: expect.objectContaining({
        title: expect.any(String),
        dueDate: expect.any(String),
        notes: expect.any(String),
      }),
    });
    expect(parseTaskInput({ title: "x".repeat(161) }).ok).toBe(false);
  });
});

describe("reviewIsCurrent (RD-03C stale previews)", () => {
  const current = previewReschedule("2027-07-12", [task({ id: "a" }), task({ id: "b" })]);
  const reviewed = {
    weddingDate: "2027-07-12",
    moves: [
      { id: "b", version: 1, to: "2027-06-12" },
      { id: "a", version: 1, to: "2027-06-12" },
    ],
  };
  it("accepts the same date, tasks, versions and targets in any order", () => {
    expect(reviewIsCurrent(reviewed, "2027-07-12", current)).toBe(true);
  });
  it("refuses a changed wedding date, version, target or set of tasks", () => {
    expect(reviewIsCurrent(reviewed, "2027-08-01", current)).toBe(false);
    expect(
      reviewIsCurrent(
        { ...reviewed, moves: [reviewed.moves[0]!, { id: "a", version: 2, to: "2027-06-12" }] },
        "2027-07-12",
        current,
      ),
    ).toBe(false);
    expect(
      reviewIsCurrent(
        { ...reviewed, moves: [reviewed.moves[0]!, { id: "a", version: 1, to: null }] },
        "2027-07-12",
        current,
      ),
    ).toBe(false);
    expect(
      reviewIsCurrent({ ...reviewed, moves: [reviewed.moves[0]!] }, "2027-07-12", current),
    ).toBe(false);
  });
});

describe("Catch up and past suggested dates (RF-01D, D3)", () => {
  const today = parseDateOnly("2027-01-10");
  const t = (over: Partial<SummaryTask>): SummaryTask => ({
    id: "t",
    title: "T",
    status: "open",
    dueDate: "2026-06-01",
    order: 1,
    ...over,
  });

  it("puts a suggested date that had passed when the task was added under Catch up", () => {
    const task = t({ dateKind: "relative", addedOn: "2027-01-10" });
    expect(bucketFor(task, today)).toBe("catchUp");
  });

  it("calls a suggested date that slipped after the task was added 'past suggested'", () => {
    expect(bucketFor(t({ dateKind: "relative", addedOn: "2026-05-01" }), today)).toBe(
      "pastSuggested",
    );
  });

  it("treats a task added the day it is due as past suggested once the day has gone, not catch up", () => {
    const task = t({ dateKind: "relative", dueDate: "2027-01-09", addedOn: "2027-01-09" });
    expect(bucketFor(task, today)).toBe("pastSuggested");
  });

  it("keeps a task due today upcoming even if it was added today", () => {
    const task = t({ dateKind: "relative", dueDate: "2027-01-10", addedOn: "2027-01-10" });
    expect(bucketFor(task, today)).toBe("upcoming");
  });

  it("keeps a fixed date past its day overdue, whenever it was added", () => {
    expect(bucketFor(t({ dateKind: "fixed", addedOn: "2027-01-10" }), today)).toBe("overdue");
    expect(bucketFor(t({ addedOn: "2027-01-10" }), today)).toBe("overdue");
  });

  it("is never Catch up without a known added day, so nothing is hidden by guessing", () => {
    expect(bucketFor(t({ dateKind: "relative" }), today)).toBe("pastSuggested");
    expect(bucketFor(t({ dateKind: "relative", addedOn: null }), today)).toBe("pastSuggested");
  });

  it("leaves completed and undated tasks where they were", () => {
    expect(
      bucketFor(t({ status: "done", dateKind: "relative", addedOn: "2027-01-10" }), today),
    ).toBe("done");
    expect(
      bucketFor(t({ dueDate: null, dateKind: "relative", addedOn: "2027-01-10" }), today),
    ).toBe("unscheduled");
  });

  it("groups a new couple's whole template as Catch up with nothing overdue", () => {
    const tasks = [
      t({ id: "a", dueDate: "2026-02-01", dateKind: "relative", addedOn: "2027-01-10" }),
      t({ id: "b", dueDate: "2026-03-01", dateKind: "relative", addedOn: "2027-01-10" }),
      t({ id: "c", dueDate: "2027-05-01", dateKind: "relative", addedOn: "2027-01-10" }),
    ];
    const g = groupTasks(tasks, today);
    expect(g.catchUp.map((x) => x.id)).toEqual(["a", "b"]);
    expect(g.overdue).toEqual([]);
    expect(g.pastSuggested).toEqual([]);
    expect(g.upcoming.map((x) => x.id)).toEqual(["c"]);
  });

  it("counts only fixed and slipped tasks as past their date, minus ones that look done", () => {
    const tasks = [
      t({ id: "fixed" }),
      t({ id: "slipped", dateKind: "relative", addedOn: "2026-05-01" }),
      t({ id: "catch", dateKind: "relative", addedOn: "2027-01-10" }),
      t({ id: "looks-done", dateKind: "relative", addedOn: "2026-05-01" }),
      t({ id: "done", status: "done" }),
    ];
    expect(pastDateCount(tasks, today, new Set(["looks-done"]))).toEqual({
      fixed: 1,
      suggested: 1,
    });
    expect(pastDateCount([], today)).toEqual({ fixed: 0, suggested: 0 });
  });

  it("offers a slipped task before an upcoming one and Catch up last", () => {
    const tasks = [
      t({ id: "catch", dueDate: "2026-02-01", dateKind: "relative", addedOn: "2027-01-10" }),
      t({ id: "soon", dueDate: "2027-01-20", order: 3 }),
      t({ id: "slipped", dueDate: "2026-12-01", dateKind: "relative", addedOn: "2026-05-01" }),
      t({ id: "none", dueDate: null, order: 4 }),
    ];
    expect(nextSteps(tasks, today, 10).map((x) => x.id)).toEqual([
      "slipped",
      "soon",
      "none",
      "catch",
    ]);
  });
});

describe("groupByMonth (RF-07B)", () => {
  const t = (id: string, dueDate: string | null): SummaryTask => ({
    id,
    title: id,
    status: "open",
    dueDate,
    order: 0,
  });

  it("groups by calendar month, earliest first, and skips undated tasks", () => {
    const groups = groupByMonth([
      t("c", "2027-03-02"),
      t("a", "2027-01-31"),
      t("b", "2027-01-05"),
      t("u", null),
      t("d", "2028-01-01"),
    ]);
    expect(groups.map((g) => [g.key, g.label, g.tasks.map((x) => x.id)])).toEqual([
      ["2027-01", "January 2027", ["a", "b"]],
      ["2027-03", "March 2027", ["c"]],
      ["2028-01", "January 2028", ["d"]],
    ]);
  });

  it("is empty with no dated tasks", () => {
    expect(groupByMonth([])).toEqual([]);
    expect(groupByMonth([t("u", null)])).toEqual([]);
  });
});

describe("progressShares", () => {
  it("is null with no tasks", () => {
    expect(progressShares(0, 0, 0)).toBeNull();
  });

  it("gives done and looks-done as shares of every task", () => {
    expect(progressShares(1, 1, 4)).toEqual({ donePercent: 25, looksDonePercent: 25 });
    expect(progressShares(29, 0, 29)).toEqual({ donePercent: 100, looksDonePercent: 0 });
  });

  it("never draws past the whole or below nothing", () => {
    expect(progressShares(3, 5, 4)).toEqual({ donePercent: 75, looksDonePercent: 25 });
    expect(progressShares(-1, -1, 4)).toEqual({ donePercent: 0, looksDonePercent: 0 });
  });
});
