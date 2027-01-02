/**
 * Derived checklist views: grouping, progress and "next steps". Unknown stays
 * unknown: a task without a date is "unscheduled", never "due today".
 */
import {
  daysBetween,
  formatDateOnly,
  parseDateOnly,
  type DateOnly,
} from "@/domain/dates/date-only";

export type SummaryTask = {
  id: string;
  title: string;
  status: "open" | "done";
  dueDate: string | null;
  /** Position in the suggested template, used to order undated tasks. */
  order: number;
  /**
   * "relative" is a suggested date that follows the wedding date; "fixed" is a deadline. Left out,
   * a task is treated as fixed, so a caller that doesn't say never hides an overdue deadline.
   */
  dateKind?: "relative" | "fixed";
  /** The day the task was added, in the wedding's time zone. Null when not known. */
  addedOn?: string | null;
};

/**
 * Where a task stands (RF-01D, D3). Only a fixed deadline is "overdue", and that is the only task
 * state shown in red. A suggested date that had already passed when the task was added is "catchUp";
 * one that went past later is "pastSuggested".
 */
export type TaskBucket =
  "overdue" | "pastSuggested" | "catchUp" | "upcoming" | "unscheduled" | "done";

export function bucketFor(task: SummaryTask, today: DateOnly): TaskBucket {
  if (task.status === "done") return "done";
  if (task.dueDate === null) return "unscheduled";
  const due = parseDateOnly(task.dueDate);
  if (daysBetween(today, due) >= 0) return "upcoming";
  if (task.dateKind !== "relative") return "overdue";
  // A suggested date: before the day it was added is "catch up", with nothing to be late for.
  return task.addedOn != null && daysBetween(parseDateOnly(task.addedOn), due) < 0
    ? "catchUp"
    : "pastSuggested";
}

function byDueThenOrder(a: SummaryTask, b: SummaryTask): number {
  if (a.dueDate !== null && b.dueDate !== null && a.dueDate !== b.dueDate) {
    return a.dueDate < b.dueDate ? -1 : 1;
  }
  if (a.order !== b.order) return a.order - b.order;
  return a.title.localeCompare(b.title);
}

export type GroupedTasks = Record<TaskBucket, SummaryTask[]>;

export function groupTasks(tasks: readonly SummaryTask[], today: DateOnly): GroupedTasks {
  const groups: GroupedTasks = {
    overdue: [],
    pastSuggested: [],
    catchUp: [],
    upcoming: [],
    unscheduled: [],
    done: [],
  };
  for (const t of tasks) groups[bucketFor(t, today)].push(t);
  for (const list of Object.values(groups)) list.sort(byDueThenOrder);
  return groups;
}

export type MonthGroup = { key: string; label: string; tasks: SummaryTask[] };

/**
 * Dated tasks grouped by the calendar month of their date, earliest month first (RF-07B). Input
 * order is kept inside a month, so pass tasks already sorted. Undated tasks are not here.
 */
export function groupByMonth(tasks: readonly SummaryTask[]): MonthGroup[] {
  const groups = new Map<string, MonthGroup>();
  for (const t of tasks) {
    if (t.dueDate === null) continue;
    const key = t.dueDate.slice(0, 7);
    let group = groups.get(key);
    if (!group) {
      group = {
        key,
        label: formatDateOnly(parseDateOnly(`${key}-01`), "en-US", {
          month: "long",
          year: "numeric",
        }),
        tasks: [],
      };
      groups.set(key, group);
    }
    group.tasks.push(t);
  }
  return [...groups.values()].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}

/**
 * How many open tasks are past their date and want a look: fixed deadlines and suggested dates
 * that slipped. Catch-up tasks never count, and neither does a task the caller says looks done
 * (the couple only has to confirm it).
 */
export function pastDateCount(
  tasks: readonly SummaryTask[],
  today: DateOnly,
  looksDone: ReadonlySet<string> = new Set(),
): { fixed: number; suggested: number } {
  let fixed = 0;
  let suggested = 0;
  for (const t of tasks) {
    if (looksDone.has(t.id)) continue;
    const bucket = bucketFor(t, today);
    if (bucket === "overdue") fixed += 1;
    else if (bucket === "pastSuggested") suggested += 1;
  }
  return { fixed, suggested };
}

/** Past dates first (fixed, then slipped), then soonest dated, then undated; catch-up waits. */
export function nextSteps(
  tasks: readonly SummaryTask[],
  today: DateOnly,
  limit = 3,
): SummaryTask[] {
  const g = groupTasks(tasks, today);
  return [...g.overdue, ...g.pastSuggested, ...g.upcoming, ...g.unscheduled, ...g.catchUp].slice(
    0,
    Math.max(0, limit),
  );
}

export type Progress = { done: number; total: number };

export function progress(tasks: readonly SummaryTask[]): Progress {
  return { total: tasks.length, done: tasks.filter((t) => t.status === "done").length };
}

/**
 * The Checklist's progress bar (ADR-080 amendment, 2026-12-30): done, then the open tasks the
 * wedding's data says look done (a suggestion, never counted as done), as shares of every task.
 * Null with no tasks. Presentational: the header prints the same counts in words.
 */
export function progressShares(
  done: number,
  looksDone: number,
  total: number,
): { donePercent: number; looksDonePercent: number } | null {
  if (total <= 0) return null;
  const d = Math.min(Math.max(done, 0), total);
  const l = Math.min(Math.max(looksDone, 0), total - d);
  return { donePercent: (d / total) * 100, looksDonePercent: (l / total) * 100 };
}
